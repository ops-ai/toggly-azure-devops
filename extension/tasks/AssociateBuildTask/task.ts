import * as tl from 'azure-pipelines-task-lib/task';
import { getInput } from '../common/task-inputs';
import { getTogglyConfig, validateServiceConnection } from '../common/service-connection';
import { TogglyApiClient } from '../common/toggly-api';
import { AssociateBuildRequest } from '../common/types';
import {
  logSection,
  formatError,
  setPipelineVariable,
  getAzureDevOpsBuildInfo,
  replaceVariables,
  getTogglyReleaseUrl
} from '../common/utils';

async function run(): Promise<void> {
  try {
    logSection('Toggly - Associate Build');

    // Get inputs
    const connectedService = getInput('connectedService', true);
    const projectKey = getInput('projectKey', true);
    const environment = getInput('environment', true);
    const mode = getInput('mode', true);
    const releaseTemplateKey = getInput('releaseTemplateKey', false);
    const namePattern = getInput('namePattern', false);

    // Get Toggly configuration from service connection
    const config = getTogglyConfig(connectedService);
    validateServiceConnection(config);

    // Get Azure DevOps build information
    const buildInfo = getAzureDevOpsBuildInfo();

    console.log('');
    console.log('Build Information:');
    console.log(`  Pipeline: ${buildInfo.pipelineName}`);
    console.log(`  Build ID: ${buildInfo.runId}`);
    if (buildInfo.branch) {
      console.log(`  Branch: ${buildInfo.branch}`);
    }
    if (buildInfo.commitSha) {
      console.log(`  Commit: ${buildInfo.commitSha.substring(0, 8)}`);
    }
    if (buildInfo.buildNumber) {
      console.log(`  Build Number: ${buildInfo.buildNumber}`);
    }

    // Create API client
    const apiClient = new TogglyApiClient(config);

    // Build request
    const request: AssociateBuildRequest = {
      projectKey,
      environment,
      ciProvider: 'azure-devops',
      build: buildInfo,
      mode,
      releaseTemplateKey: releaseTemplateKey || undefined,
      matchCriteria: {
        byBranch: true
      }
    };

    // Add name pattern if provided
    if (namePattern) {
      const processedPattern = replaceVariables(namePattern, {
        branch: buildInfo.branch || '',
        buildNumber: buildInfo.buildNumber || '',
        commitSha: buildInfo.commitSha || ''
      });

      request.createOptions = {
        namePattern: processedPattern
      };
    }

    // Associate build
    console.log('');
    console.log('Associating build with release...');
    const response = await apiClient.associateBuild(request);

    console.log('');
    console.log('✓ Build associated successfully!');

    // Set output variables
    setPipelineVariable('Toggly.ReleaseId', response.releaseId);

    const releaseUrl = response.releaseUrl || getTogglyReleaseUrl(response.releaseId, config.baseUrl);
    setPipelineVariable('Toggly.ReleaseUrl', releaseUrl);

    tl.setResult(tl.TaskResult.Succeeded, 'Build associated successfully');
  } catch (error) {
    const errorMessage = formatError(error);
    console.error('Failed to associate build:', errorMessage);
    tl.setResult(tl.TaskResult.Failed, errorMessage);
  }
}

run();

