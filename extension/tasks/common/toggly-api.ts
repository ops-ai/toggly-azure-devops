import axios, { AxiosInstance } from 'axios';
import { randomUUID } from 'node:crypto';
import {
  EnvironmentWriteResult, invalidResponse, isFilterArray, pendingMessage, readEnvironmentResult, readPending
} from './environment-write';
import * as tl from 'azure-pipelines-task-lib/task';
import {
  TogglyConfig,
  OAuth2TokenResponse,
  CreateReleaseRequest,
  ReleaseResponse,
  AssociateBuildRequest,
  AssociateBuildResponse,
  FeatureDefinitionCreateModel,
  FeatureDefinition,
  FeatureFilter,
  GateStatusResponse,
  ReleaseDetails
} from './types';

/**
 * Ensure request paths are under /v2 without double-prefixing.
 */
export function withV2Prefix(path: string): string {
  if (path.startsWith('/v2/') || path === '/v2') {
    return path;
  }
  return path.startsWith('/') ? `/v2${path}` : `/v2/${path}`;
}

export function requireEnvironment(environment: string | undefined | null): string {
  const trimmed = (environment ?? '').trim();
  if (!trimmed) {
    throw new Error('Environment is required');
  }
  return trimmed;
}

function normalizeEndpoint(value: string): string {
  // Validate the original prefix before URL parsing can collapse dot segments.
  const invalid = new Error('Invalid service connection URL.');
  if (!/^https?:\/\/[^/]/i.test(value) || /[?#\\\p{Cc}]/u.test(value) ||
      /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(value)) throw invalid;
  try {
    const url = new URL(value);
    if (url.username || url.password) throw invalid;
  } catch {
    throw invalid;
  }
  return value.replace(/\/+$/, '');
}

function pathSegment(value: string): string {
  if (!value.trim() || value.startsWith('/') || /[\\\p{Cc}]/u.test(value) ||
      value.split('/').some(part => part === '.' || part === '..')) {
    throw new Error('Invalid management request target.');
  }
  return encodeURIComponent(value);
}

export class TogglyApiClient {
  private httpClient: AxiosInstance;
  private config: TogglyConfig;
  private accessToken?: string;
  private tokenExpiry?: number;

  constructor(config: TogglyConfig) {
    this.config = {
      ...config, baseUrl: normalizeEndpoint(config.baseUrl), authority: normalizeEndpoint(config.authority)
    };
    this.httpClient = axios.create({
      baseURL: this.config.baseUrl,
      timeout: 30000,
      maxRedirects: 0,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Toggly-AzureDevOps-Extension/2.2.0'
      }
    });
  }

  /**
   * Acquire OAuth2 access token
   */
  private async acquireToken(): Promise<string> {
    // Check if we have a valid token
    if (this.accessToken && this.tokenExpiry && Date.now() < this.tokenExpiry) {
      return this.accessToken;
    }

    tl.debug('Acquiring OAuth2 access token...');

    try {
      const tokenUrl = `${this.config.authority}/connect/token`;
      const params = new URLSearchParams();
      params.append('grant_type', 'client_credentials');
      params.append('client_id', this.config.clientId);
      params.append('client_secret', this.config.clientSecret);
      params.append('scope', 'apiAccess');

      const response = await axios.post<OAuth2TokenResponse>(tokenUrl, params, {
        maxRedirects: 0,
        timeout: 30000,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        }
      });

      if (response.status !== 200 || typeof response.data?.access_token !== 'string' || !response.data.access_token.trim()) {
        throw new Error('Invalid token response');
      }
      this.accessToken = response.data.access_token;
      // Set expiry to 90% of the actual expiry time to ensure we refresh before it expires
      this.tokenExpiry = Date.now() + (response.data.expires_in * 1000 * 0.9);

      tl.debug('Access token acquired successfully');
      return this.accessToken;
    } catch {
      throw new Error('Failed to acquire access token. Check the service connection.');
    }
  }

  private async send(method: string, path: string, data?: unknown, key?: string) {
    const token = await this.acquireToken();
    const url = /\/v\d+\/?$/i.test(this.config.baseUrl) ? path : withV2Prefix(path);
    const headers = { Authorization: `Bearer ${token}`, ...(key && { 'Idempotency-Key': key }) };

    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        // Keep the wire body so JSON "" cannot be confused with an empty HTTP response.
        response = await this.httpClient.request<unknown>({ method, url, data, headers, responseType: 'text' });
      } catch (error) {
        const status = axios.isAxiosError(error) ? error.response?.status : undefined;
        if (status === 409) throw new Error('HTTP 409. Reconcile the previous request before submitting another.');
        if (status) throw new Error(`Management request failed (HTTP ${status}).`);
        // Never replay an unkeyed mutation, or retry a denial or conflict.
        if (attempt >= 3 || (!key && method !== 'GET') || !axios.isAxiosError(error) ||
            !['ECONNABORTED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN'].includes(error.code ?? '')) {
          throw new Error('Management request interrupted. Check the result before retrying.');
        }
        await new Promise(resolve => setTimeout(resolve, 2000 * 2 ** attempt));
        continue;
      }
      const { status, data: raw } = response;
      let body: unknown = raw;
      if (typeof raw === 'string') {
        try {
          body = raw === '' ? undefined : JSON.parse(raw);
        } catch {
          throw invalidResponse(status);
        }
      }
      return { status, body, secrets: [this.config.clientSecret, token] };
    }
  }

  private async makeRequest<T>(
    method: string, url: string, expected: 'id' | 'releaseId' | 'featureKey' | 'overallStatus', data?: unknown
  ): Promise<T> {
    const { status, body, secrets } = await this.send(method, url, data);
    const pending = readPending(status, body, secrets);
    if (pending) throw new Error(pendingMessage(pending));
    // Definition writes can succeed without permission to read back the result.
    if (status === 200 && expected === 'featureKey' && body === undefined) return body as T;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalidResponse(status);
    const field = (body as Record<string, unknown>)[expected];
    if (typeof field !== 'string' || !field.trim() || /##|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(field) ||
        (expected === 'overallStatus' && !['pending', 'passed', 'failed'].includes(field))) {
      throw invalidResponse(status);
    }
    return body as T;
  }

  /**
   * Create a new release
   */
  async createRelease(request: CreateReleaseRequest): Promise<ReleaseResponse> {
    return await this.makeRequest<ReleaseResponse>('POST', '/releases', 'id', request);
  }

  /**
   * Associate build with release
   */
  async associateBuild(request: AssociateBuildRequest): Promise<AssociateBuildResponse> {
    return await this.makeRequest<AssociateBuildResponse>('POST', '/releases/associate-build', 'releaseId', request);
  }

  /**
   * Get release details
   */
  async getReleaseDetails(releaseId: string): Promise<ReleaseDetails> {
    return await this.makeRequest<ReleaseDetails>('GET', `/releases/${pathSegment(releaseId)}`, 'id');
  }

  /**
   * Create a new feature
   */
  async createFeature(applicationId: string, feature: FeatureDefinitionCreateModel): Promise<FeatureDefinition | undefined> {
    return await this.makeRequest<FeatureDefinition | undefined>(
      'POST',
      `/applications/${pathSegment(applicationId)}/features`,
      'featureKey', feature
    );
  }

  /**
   * Update an existing feature
   */
  async updateFeature(
    applicationId: string,
    featureKey: string,
    feature: Partial<FeatureDefinition>
  ): Promise<FeatureDefinition | undefined> {
    return await this.makeRequest<FeatureDefinition | undefined>(
      'PUT',
      `/applications/${pathSegment(applicationId)}/features/${pathSegment(featureKey)}`,
      'featureKey', feature
    );
  }

  /**
   * Update feature environment configuration
   */
  async updateFeatureEnvironment(
    applicationId: string,
    environment: string,
    featureKey: string,
    filters: FeatureFilter[],
    idempotencyKey: string = randomUUID()
  ): Promise<EnvironmentWriteResult> {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(idempotencyKey) ||
        idempotencyKey === '00000000-0000-0000-0000-000000000000') {
      throw new Error('idempotencyKey must be a nonempty hyphenated UUID.');
    }
    if (!isFilterArray(filters)) throw new Error('Expected a JSON array of feature filters.');
    const [app, env, feature] = [applicationId, environment, featureKey].map(pathSegment);
    const { status, body, secrets } = await this.send(
      'PUT', `/applications/${app}/environments/${env}/features/${feature}`, filters, idempotencyKey
    );
    return readEnvironmentResult(status, body, secrets);
  }

  /**
   * Get gate status for a release
   */
  async getGateStatus(releaseId: string): Promise<GateStatusResponse> {
    return await this.makeRequest<GateStatusResponse>('GET', `/releases/${pathSegment(releaseId)}/gates/status`, 'overallStatus');
  }

  /**
   * Activate a release
   */
  async activateRelease(releaseId: string, environment: string): Promise<ReleaseDetails> {
    const env = requireEnvironment(environment);
    return await this.makeRequest<ReleaseDetails>(
      'POST',
      `/releases/${pathSegment(releaseId)}/activate?environment=${encodeURIComponent(env)}`, 'id'
    );
  }

  /**
   * Rollback a release
   */
  async rollbackRelease(releaseId: string, environment: string): Promise<ReleaseDetails> {
    const env = requireEnvironment(environment);
    return await this.makeRequest<ReleaseDetails>(
      'POST',
      `/releases/${pathSegment(releaseId)}/rollback?environment=${encodeURIComponent(env)}`, 'id'
    );
  }

  /**
   * Notify deployment event
   */
  async notifyDeploymentEvent(
    releaseId: string,
    eventType: 'deployment_started' | 'deployment_completed' | 'deployment_failed',
    provider: string,
    environment: string,
    metadata?: Record<string, any>
  ): Promise<GateStatusResponse> {
    return await this.makeRequest<GateStatusResponse>(
      'POST',
      `/releases/${pathSegment(releaseId)}/events`, 'overallStatus',
      {
        eventType,
        provider,
        environment,
        metadata
      }
    );
  }
}
