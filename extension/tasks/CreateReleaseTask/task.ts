import * as tl from 'azure-pipelines-task-lib/task';
import { getInput } from '../common/task-inputs';
import { getTogglyConfig, validateServiceConnection } from '../common/service-connection';
import { TogglyApiClient } from '../common/toggly-api';
import { CreateReleaseRequest, FeatureChangeRequest } from '../common/types';
import { logSection, formatError, setPipelineVariable, parseJsonSafe, getTogglyReleaseUrl } from '../common/utils';

async function run(): Promise<void> {
  try {
    logSection('Toggly - Create Release');

    // Get inputs
    const connectedService = getInput('connectedService', true);
    const applicationId = getInput('applicationId', true);
    const releaseName = getInput('releaseName', true);
    const releaseNotes = getInput('releaseNotes', false);
    const featureChangesJson = getInput('featureChanges', false);

    // Get Toggly configuration from service connection
    const config = getTogglyConfig(connectedService);
    validateServiceConnection(config);

    // Create API client
    const apiClient = new TogglyApiClient(config);

    // Build request
    const request: CreateReleaseRequest = {
      applicationId,
      name: releaseName,
      releaseNotes: releaseNotes || undefined
    };

    // Parse feature changes if provided
    if (featureChangesJson) {
      console.log('Parsing feature changes...');
      request.featureChanges = parseJsonSafe<FeatureChangeRequest[]>(
        featureChangesJson,
        'feature changes'
      );
      console.log(`Feature changes: ${request.featureChanges.length} changes`);
    }

    // Create release
    console.log('Creating release...');
    const release = await apiClient.createRelease(request);

    console.log('');
    console.log('✓ Release created successfully!');

    // Set output variables
    setPipelineVariable('Toggly.ReleaseId', release.id);

    const releaseUrl = getTogglyReleaseUrl(release.id, config.baseUrl);
    setPipelineVariable('Toggly.ReleaseUrl', releaseUrl);

    tl.setResult(tl.TaskResult.Succeeded, 'Release created successfully');
  } catch (error) {
    const errorMessage = formatError(error);
    console.error('Failed to create release:', errorMessage);
    tl.setResult(tl.TaskResult.Failed, errorMessage);
  }
}

run();

