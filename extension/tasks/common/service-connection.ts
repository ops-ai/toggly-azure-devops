import * as tl from 'azure-pipelines-task-lib/task';
import { endpointAuthority, endpointUrl, getAuthParameter } from './task-inputs';
import { TogglyConfig } from './types';

/**
 * Gets Toggly configuration from an Azure DevOps service connection.
 *
 * The endpoint type uses Basic auth with labels Client ID / Client Secret
 * (parameters username / password). Optional Authority is an endpoint data field.
 */
export function getTogglyConfig(serviceConnectionName: string): TogglyConfig {
  if (!serviceConnectionName.trim() || /##|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(serviceConnectionName)) {
    throw new Error('Invalid service connection identifier.');
  }

  // The task library logs individual auth parameter values at debug level.
  // Read the complete endpoint first and retain support for older, parameter-only agents.
  let parameters: Record<string, string> | undefined;
  try {
    parameters = tl.getEndpointAuthorization(serviceConnectionName, true)?.parameters;
  } catch {
    throw new Error('Invalid service connection authorization.');
  }
  const auth = (name: string) => parameters
    ? parameters[name] || parameters[name.toLowerCase()]
    : getAuthParameter(serviceConnectionName, name);
  const clientId = auth('username') || auth('clientId') || '';
  const clientSecret = auth('password') || auth('clientSecret') || '';

  const authority = endpointAuthority(serviceConnectionName) || auth('authority') || 'https://auth.toggly.io';
  const baseUrl = endpointUrl(serviceConnectionName) || 'https://app.toggly.io/api';

  if (!clientId || !clientSecret) {
    throw new Error(
      'Service connection is missing required OAuth2 credentials (Client ID and Client Secret)'
    );
  }

  return {
    baseUrl,
    clientId,
    clientSecret,
    authority
  };
}

/**
 * Validates that the service connection is properly configured
 */
export function validateServiceConnection(config: TogglyConfig): void {
  if (!config.baseUrl) {
    throw new Error('Base URL is not configured');
  }
  if (!config.clientId) {
    throw new Error('Client ID is not configured');
  }
  if (!config.clientSecret) {
    throw new Error('Client Secret is not configured');
  }
  if (!config.authority) {
    throw new Error('Authority URL is not configured');
  }
}
