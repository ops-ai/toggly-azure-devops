import * as tl from 'azure-pipelines-task-lib/task';
import { getInput } from '../common/task-inputs';
import { getTogglyConfig, validateServiceConnection } from '../common/service-connection';
import { TogglyApiClient } from '../common/toggly-api';
import { FeatureDefinition } from '../common/types';
import { logSection, formatError } from '../common/utils';

async function run(): Promise<void> {
  try {
    logSection('Toggly - Update Feature');

    // Get inputs
    const connectedService = getInput('connectedService', true);
    const applicationId = getInput('applicationId', true);
    const featureKey = getInput('featureKey', true);
    const featureName = getInput('featureName', false);
    const description = getInput('description', false);
    const category = getInput('category', false);
    const tagsInput = getInput('tags', false);

    // Get Toggly configuration from service connection
    const config = getTogglyConfig(connectedService);
    validateServiceConnection(config);

    // Create API client
    const apiClient = new TogglyApiClient(config);

    // Build update model (only include fields that are provided)
    const feature: Partial<FeatureDefinition> = {
      featureKey: featureKey
    };

    if (featureName) {
      feature.name = featureName;
    }

    if (description) {
      feature.description = description;
    }

    if (category) {
      feature.category = category;
    }

    // Parse tags if provided
    if (tagsInput) {
      feature.tags = tagsInput.split(',').map(t => t.trim()).filter(t => t.length > 0);
    }

    // Update feature
    console.log('');
    console.log('Updating feature...');
    await apiClient.updateFeature(applicationId, featureKey, feature);

    console.log('');
    console.log('✓ Feature updated successfully!');
    tl.setResult(tl.TaskResult.Succeeded, 'Feature updated successfully');
  } catch (error) {
    const errorMessage = formatError(error);
    console.error('Failed to update feature:', errorMessage);
    tl.setResult(tl.TaskResult.Failed, errorMessage);
  }
}

run();

