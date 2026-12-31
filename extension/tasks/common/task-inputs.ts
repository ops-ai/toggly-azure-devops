// Importing task initializes the agent's input vault. Its public input and
// individual authorization getters also print the values in debug mode.
// Use the same vault and key format without those debug writes, and fail
// closed if the bundled task library no longer exposes the non-logging read.
import 'azure-pipelines-task-lib/task';
import { _getVariableKey, _vault } from 'azure-pipelines-task-lib/internal';

function readValue(key: string): string | undefined {
  try {
    return _vault.retrieveSecret(key);
  } catch {
    throw new Error('Could not read the Azure task input safely.');
  }
}

export function getInput(name: string, required: true): string;
export function getInput(name: string, required: false): string | undefined;
export function getInput(name: string, required: boolean): string | undefined {
  const value = readValue('INPUT_' + _getVariableKey(name));
  if (required && !value) throw new Error(`Missing required input ${name}.`);
  return value;
}

export function getAuthParameter(endpoint: string, name: string): string | undefined {
  return readValue(`ENDPOINT_AUTH_PARAMETER_${endpoint}_${name.toUpperCase()}`);
}

// These two task-lib accessors print URLs before we can validate them.
// Read the same agent-provided endpoint fields without emitting their values.
export function endpointUrl(endpoint: string): string | undefined {
  return process.env['ENDPOINT_URL_' + endpoint];
}

export function endpointAuthority(endpoint: string): string | undefined {
  return process.env['ENDPOINT_DATA_' + endpoint + '_AUTHORITY'];
}
