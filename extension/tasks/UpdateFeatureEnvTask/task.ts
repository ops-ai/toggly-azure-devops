import { createHash } from 'node:crypto';
import * as tl from 'azure-pipelines-task-lib/task';
import { getInput } from '../common/task-inputs';
import { isFilterArray, pendingMessage } from '../common/environment-write';
import { getTogglyConfig, validateServiceConnection } from '../common/service-connection';
import { TogglyApiClient } from '../common/toggly-api';
import { FeatureFilter } from '../common/types';
import { logSection, formatError } from '../common/utils';

function getFilters(): FeatureFilter[] {
  switch (getInput('action', true)) {
    case 'enable':
      return [{ name: 'AlwaysOn' }];
    case 'disable':
      return [];
    case 'custom': {
      const input = getInput('filters', true);
      try {
        const parsed: unknown = JSON.parse(input);
        if (isFilterArray(parsed)) return parsed;
      } catch {
        // JSON parser errors can contain input text.
      }
      throw new Error('Custom filters must be a JSON array of named filters.');
    }
    default:
      throw new Error('Unknown feature environment action.');
  }
}

function getWriteKey(target: string[]): string {
  const explicit = getInput('idempotencyKey', false);
  if (explicit) return explicit;

  // Job IDs, task instance IDs and attempt numbers can change on retries.
  const identity = [
    'System.TeamProjectId', 'Build.BuildId', 'System.StageName', 'System.JobName', 'System.TaskInstanceName'
  ].map(name => tl.getVariable(name)?.trim());
  if (tl.getVariable('Release.ReleaseId') || identity.some(value => !value)) {
    throw new Error('Provide idempotencyKey for classic releases or when the pipeline step identity is incomplete.');
  }

  // UUIDv8. Omit filters so a changed proposal under the same step conflicts on the server.
  const identityBytes = JSON.stringify(['TogglyUpdateFeatureEnv', identity, target]);
  const digest = createHash('sha256').update(identityBytes).digest();
  digest[6] = (digest[6] & 0x0f) | 0x80;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function run(): Promise<void> {
  try {
    logSection('Toggly - Update Feature Environment');
    const connectedService = getInput('connectedService', true);
    const applicationId = getInput('applicationId', true);
    const environment = getInput('environment', true);
    const featureKey = getInput('featureKey', true);
    const config = getTogglyConfig(connectedService);
    validateServiceConnection(config);
    const filters = getFilters();
    const key = getWriteKey([connectedService, config.baseUrl, applicationId, environment, featureKey]);
    const result = await new TogglyApiClient(config).updateFeatureEnvironment(
      applicationId, environment, featureKey, filters, key
    );
    if (result.status === 'pending') {
      tl.setResult(tl.TaskResult.Failed, pendingMessage(result));
      return;
    }

    if (result.filters) console.log(`Returned filters: ${result.filters.length}`);
    tl.setResult(tl.TaskResult.Succeeded, 'Feature environment update accepted (HTTP 200)');
  } catch (error) {
    tl.setResult(tl.TaskResult.Failed, formatError(error));
  }
}

if (require.main === module) {
  void run();
}
