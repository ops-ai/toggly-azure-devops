import { randomUUID } from 'node:crypto';
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import * as tl from 'azure-pipelines-task-lib/task';
import { endpointAuthority, endpointUrl, getInput, getAuthParameter } from '../task-inputs';
import { getTogglyReleaseUrl } from '../utils';
import { TogglyApiClient } from '../toggly-api';
import { run } from '../../UpdateFeatureEnvTask/task';
import fixture from './PendingChange.json';

jest.mock('../task-inputs', () => ({
  getInput: jest.fn(), getAuthParameter: jest.fn(), endpointUrl: jest.fn(), endpointAuthority: jest.fn()
}));

jest.mock('azure-pipelines-task-lib/task', () => ({
  debug: jest.fn(), getVariable: jest.fn(),
  getEndpointAuthorization: jest.fn(),
  setResult: jest.fn(),
  TaskResult: { Succeeded: 0, Failed: 1 }
}));

const config = {
  baseUrl: 'https://app.toggly.io/api',
  authority: 'https://identity.example.test',
  clientId: 'example-client', clientSecret: 'example-secret'
};
const key = fixture.request.headers['Idempotency-Key'];
const requests: InternalAxiosRequestConfig[] = [];
const replies: { status: number, body: unknown }[] = [];
const original = axios.defaults.adapter;
const inputs: Record<string, string> = {};
const variables: Record<string, string> = {};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  requests.length = replies.length = 0;
  axios.defaults.adapter = async request => {
    requests.push(request);
    if (request.url === config.authority + '/connect/token') {
      return { status: 200, data: { access_token: 'example-token', expires_in: 300 },
        statusText: 'OK', headers: {}, config: request };
    }
    const reply = replies.shift();
    if (!reply) throw new Error('Unexpected request');
    if (reply.status === 0) throw new AxiosError('example-secret', 'ECONNRESET', request);
    const response = { status: reply.status, data: reply.body, headers: {}, config: request, statusText: '' };
    if (!request.validateStatus?.(reply.status)) {
      throw new AxiosError('example-secret', 'ERR_BAD_RESPONSE', request, undefined, response);
    }
    return response;
  };
  for (const map of [inputs, variables]) Object.keys(map).forEach(name => delete map[name]);
  Object.assign(inputs, { connectedService: 'service', applicationId: 'shop', featureKey: 'checkout',
    environment: 'Production', action: 'enable', idempotencyKey: key });
  jest.mocked(endpointUrl).mockReturnValue(undefined);
  jest.mocked(getInput).mockImplementation(name => inputs[name]);
  jest.mocked(tl.getVariable).mockImplementation(name => variables[name]);
  jest.mocked(tl.getEndpointAuthorization).mockReturnValue(undefined);
  jest.mocked(endpointAuthority).mockReturnValue(config.authority);
  jest.mocked(getAuthParameter).mockImplementation((_endpoint, name) =>
    name === 'username' ? config.clientId : config.clientSecret);
});

afterEach(() => {
  axios.defaults.adapter = original;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const write = (client = new TogglyApiClient(config)) =>
  client.updateFeatureEnvironment('shop', 'Production', 'checkout', [{ name: 'AlwaysOn', parameters: {} }]);

it.each([fixture.pending, { ...fixture.pending, status: 200 }])(
  'keeps HTTP $status and the pending change ID', async response => {
    replies.push(response);
    await expect(write()).resolves.toEqual({ httpStatus: response.status, ...response.body });
  }
);

it.each([fixture.applied, { status: 200, body: '' }])(
  'accepts applied HTTP 200 with $body', async response => {
    replies.push(response);
    await expect(write()).resolves.toMatchObject({ status: 'applied', httpStatus: 200 });
  }
);

it.each([
  fixture.malformed, { status: 202, body: [] }, { status: 204, body: '' },
  { status: 201, body: [] }, { status: 200, body: {} }, { status: 200, body: null },
  { status: 200, body: '" "' }, { status: 200, body: '""' }, { status: 200, body: [null] },
  { status: 200, body: [{ name: ' ' }] }, { status: 200, body: [{ name: 'flag', parameters: [] }] },
  { status: 200, body: { status: 'approved', changeId: '123' } },
  ...['', ' ', 5, 'bad\nid', '##vso[task.complete]', 'bad\u2028id', 'bad\u001bid', 'example-secret',
    'example-token'].map(changeId => ({ status: 202, body: { status: 'pending', changeId } }))
])('fails closed on malformed HTTP $status %#', async response => {
  replies.push(response);
  await expect(write()).rejects.toThrow(/invalid|unexpected/i);
});

it.each([301, 302, 307, 308, 400, 401, fixture.denied.status, 404, fixture.conflict.status])(
  'stops on HTTP %i without retry or error body disclosure', async status => {
    jest.useFakeTimers();
    replies.push({ status, body: '##vso[example-secret]' });
    const result = write().catch((error: Error) => error);
    await jest.runAllTimersAsync();
    expect(await result).toMatchObject({ message: expect.stringContaining('HTTP ' + status) });
    expect(String(await result)).not.toMatch(/example-secret|##vso/);
    if (status === 409) expect(String(await result)).toMatch(/reconcile/i);
    expect(requests).toHaveLength(2);
  }
);

it('sends the same body, UUID and authorization on transport retry, without re-versioning custom URLs', async () => {
  jest.useFakeTimers();
  replies.push({ status: 0, body: null }, fixture.retried);
  const client = new TogglyApiClient({ ...config, baseUrl: 'https://example.test/prefix/api/v2/' });
  const result = client.updateFeatureEnvironment('shop', 'Prod ?#', 'x/y', []);
  await jest.runAllTimersAsync();
  await expect(result).resolves.toMatchObject(fixture.retried.body);
  expect(requests).toHaveLength(3);
  const firstKey = requests[1].headers.get('Idempotency-Key');
  expect(firstKey).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
  for (const request of requests.slice(1)) {
    expect(axios.getUri(request)).toBe('https://example.test/prefix/api/v2/applications/shop/environments/Prod%20%3F%23/features/x%2Fy');
    expect(request.headers.get('Idempotency-Key')).toBe(firstKey);
    expect(request.headers.get('Authorization')).toBe('Bearer example-token');
    expect(request.data).toBe('[]');
    expect(request.maxRedirects).toBe(0);
  }
  expect(requests[0].maxRedirects).toBe(0);
});

it.each([200, 202])('blocks sibling writes on pending HTTP %i, including release actions', async status => {
  const client = new TogglyApiClient(config);
  const operations = [
    () => client.activateRelease('rel', 'Prod'),
    () => client.rollbackRelease('rel', 'Prod'),
    () => client.createRelease({ applicationId: 'shop', name: 'Release' }),
    () => client.associateBuild({ projectKey: 'shop', environment: 'Prod', ciProvider: 'Azure', build: { runId: '7', pipelineName: 'Release' } }),
    () => client.updateFeature('shop', 'flag', {}),
    () => client.createFeature('shop', { featureKey: 'flag', name: 'Flag' }),
    () => client.notifyDeploymentEvent('rel', 'deployment_started', 'Azure', 'Prod')
  ];
  for (const operation of operations) {
    replies.push({ status, body: fixture.pending.body });
    await expect(operation()).rejects.toThrow(fixture.pending.body.changeId);
  }
});

it('does not retry an unkeyed release mutation on a connection reset', async () => {
  jest.useFakeTimers();
  replies.push({ status: 0, body: null }, { status: 200, body: { id: 'rel' } });
  const result = new TogglyApiClient(config).activateRelease('rel', 'Prod').catch(error => error);
  await jest.runAllTimersAsync();
  expect(await result).toBeInstanceOf(Error);
  expect(requests).toHaveLength(2);
});


function logs(): string {
  return [console.log, console.error, tl.debug, tl.setResult]
    .flatMap(fn => (fn as jest.Mock).mock.calls.map(args => args.join(' '))).join('\n');
}

it.each([202, 200])('fails the task on HTTP %i pending, showing the ID without a deployment claim', async status => {
  replies.push({ status, body: JSON.stringify(fixture.pending.body) });
  await run();
  expect(tl.setResult).toHaveBeenCalledTimes(1);
  expect(tl.setResult).toHaveBeenCalledWith(tl.TaskResult.Failed, expect.stringContaining(fixture.pending.body.changeId));
  expect(logs()).toContain('pending approval');
  expect(logs()).not.toMatch(/updated successfully|applied filters|example-secret|example-token/i);
  const request = requests[1];
  expect(axios.getUri(request)).toBe('https://app.toggly.io' + fixture.request.path);
  expect(request.method).toBe('put');
  expect(request.headers.get('Idempotency-Key')).toBe(key);
  expect(JSON.parse(request.data)).toEqual(fixture.request.body);
  expect(requests[0].data).toContain('scope=apiAccess');
});

it.each([fixture.applied, { status: 200, body: '' }])('succeeds for a confirmed response %#', async reply => {
  replies.push(reply);
  await run();
  expect(tl.setResult).toHaveBeenCalledWith(tl.TaskResult.Succeeded, expect.any(String));
  expect(logs()).not.toMatch(/undefined|pending|example-secret/i);
});

it.each([fixture.denied, fixture.conflict, fixture.malformed,
  { status: 200, body: '<html>secret</html>' },
  { status: 202, body: { status: 'pending', changeId: '##vso[task.complete]example-secret' } }])(
  'stops on denied, conflicting or malformed task response %#', async reply => {
    replies.push(reply);
    await run();
    expect(tl.setResult).toHaveBeenCalledWith(tl.TaskResult.Failed, expect.any(String));
    expect(logs()).not.toMatch(/updated successfully|applied filters|##vso|example-secret|<html>/i);
  }
);

it.each(['not-a-uuid', '00000000-0000-0000-0000-000000000000', '##vso[example-secret]'])(
  'rejects an invalid key before contacting the server %#', async invalid => {
    inputs.idempotencyKey = invalid;
    await run();
    expect(requests).toHaveLength(0);
    expect(tl.setResult).toHaveBeenCalledWith(tl.TaskResult.Failed, expect.stringContaining('idempotencyKey'));
    expect(logs()).not.toMatch(/##vso|example-secret/);
  }
);

it.each(['{}', 'null', '[{}]', '["##vso[example-secret]"', '[{"name":" "}]'])(
  'rejects malformed custom filters without echoing their contents %#', async filters => {
    Object.assign(inputs, { action: 'custom', filters });
    await run();
    expect(requests).toHaveLength(0);
    expect(logs()).not.toMatch(/##vso|example-secret/);
  }
);

const pipeline = {
  'System.TeamProjectId': 'project', 'Build.BuildId': '543', 'System.StageName': 'stage',
  'System.JobName': 'job', 'System.TaskInstanceName': 'enableCheckout'
};

it.each([{}, { 'Build.BuildId': '1' }, { ...pipeline, 'System.TaskInstanceName': ' ' }, { ...pipeline, 'Release.ReleaseId': '13' }])(
  'requires an explicit key when a stable Azure identity is missing %#', async context => {
    delete inputs.idempotencyKey;
    Object.assign(variables, context);
    await run();
    expect(requests).toHaveLength(0);
    expect(tl.setResult).toHaveBeenCalledWith(tl.TaskResult.Failed, expect.stringContaining('idempotencyKey'));
  }
);

it('reuses one UUID across task, job and stage retries but separates new writes', async () => {
  delete inputs.idempotencyKey;
  jest.mocked(endpointUrl).mockReturnValue(config.baseUrl);
  Object.assign(variables, pipeline);
  const submit = async () => {
    replies.push(fixture.retried);
    await run();
    const request = requests[requests.length - 1];
    const value = request.headers.get('Idempotency-Key');
    expect(value).toMatch(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
    expect(tl.setResult).toHaveBeenLastCalledWith(tl.TaskResult.Failed, expect.stringContaining(fixture.retried.body.changeId));
    return value;
  };
  const first = await submit();
  Object.assign(variables, {
    'System.JobId': 'new-id', 'System.JobAttempt': '2', 'System.StageAttempt': '2',
    'System.TaskInstanceId': 'new-attempt', 'System.StageId': 'new-stage-id'
  });
  expect(await submit()).toBe(first);
  variables['System.TaskInstanceName'] = 'anotherStep';
  expect(await submit()).not.toBe(first);
  Object.assign(variables, pipeline);
  inputs.action = 'disable';
  replies.push(fixture.conflict);
  await run();
  const retry = requests[requests.length - 1];
  expect(retry.headers.get('Idempotency-Key')).toBe(first);
  expect(retry.data).toBe('[]');
  expect(tl.setResult).toHaveBeenLastCalledWith(tl.TaskResult.Failed, expect.stringContaining('409'));
  inputs.action = 'enable';
  inputs.featureKey = 'other';
  expect(await submit()).not.toBe(first);
  inputs.featureKey = 'checkout';
  variables['Build.BuildId'] = '544';
  expect(await submit()).not.toBe(first);
});

it('honors explicit keys and versioned service connections across invocations', async () => {
  jest.mocked(endpointUrl).mockReturnValue('https://private.example.test/gateway/api/v1/');
  Object.assign(inputs, { action: 'custom', filters: '[{"name":"Beta","parameters":{"limit":20}}]' });
  replies.push(fixture.pending, fixture.retried);
  await run();
  await run();
  expect(requests).toHaveLength(4);
  for (const request of [requests[1], requests[3]]) {
    expect(request.headers.get('Idempotency-Key')).toBe(key);
    expect(axios.getUri(request)).toBe('https://private.example.test/gateway/api/v1/applications/shop/environments/Production/features/checkout');
    expect(request.data).toBe(inputs.filters);
  }
});

it.each([{}, { changeId: 'only-id' }, { status: 'pending' }, { error: 'example-secret' }])(
  'rejects malformed release responses %#', async body => {
    const client = new TogglyApiClient(config);
    replies.push({ status: 200, body });
    await expect(client.activateRelease('rel', 'Production')).rejects.toThrow(/invalid/i);
  }
);

it('preserves gate polling and prevents invalid status from being treated as passed', async () => {
  const client = new TogglyApiClient(config);
  const body = { releaseId: 'rel', gates: [], overallStatus: 'pending' };
  replies.push({ status: 200, body }, { status: 200, body: { ...body, overallStatus: 'unknown' } });
  await expect(client.getGateStatus('rel')).resolves.toEqual(body);
  await expect(client.getGateStatus('rel')).rejects.toThrow(/invalid/i);
});

it('preserves a successful definition update when the caller cannot read back the feature', async () => {
  replies.push({ status: 200, body: '' });
  await expect(new TogglyApiClient(config).updateFeature('shop', 'flag', {})).resolves.toBeUndefined();
});

it.each([
  ['username', 'password'],
  ['clientId', 'clientSecret']
])('uses the whole service connection to avoid debug output of credentials %#', async (idField, secretField) => {
  const clientId = randomUUID();
  const clientSecret = randomUUID();
  const parameters = { [idField]: clientId, [secretField]: clientSecret };
  jest.mocked(tl.getEndpointAuthorization).mockReturnValue({ scheme: 'Basic', parameters });
  jest.mocked(getAuthParameter).mockImplementation(() => {
    throw new Error('Would print credential to task debug stream');
  });
  replies.push(fixture.applied);
  await run();
  expect(tl.setResult).toHaveBeenCalledWith(tl.TaskResult.Succeeded, expect.any(String));
  const form = new URLSearchParams(requests[0].data);
  expect(form.get('client_id') === clientId).toBe(true);
  expect(form.get('client_secret') === clientSecret).toBe(true);
});

it('does not reveal malformed credential data from task library exceptions', async () => {
  jest.mocked(tl.getEndpointAuthorization).mockImplementationOnce(() => {
    throw new Error('Invalid authorization example-secret');
  });
  replies.push(fixture.applied);
  await run();
  expect(tl.setResult).toHaveBeenCalledWith(tl.TaskResult.Failed, expect.any(String));
  expect(logs()).not.toContain('example-secret');
  expect(requests).toHaveLength(0);
});

it('accepts empty HTTP 200 for a newly created definition without read access', async () => {
  replies.push({ status: 200, body: '' });
  await expect(new TogglyApiClient(config).createFeature('shop', { name: 'Demo', featureKey: 'demo' }))
    .resolves.toBeUndefined();
});

it.each([{ status: 200, body: '{}' }, { status: 200, body: '""' }, { status: 200, body: 'null' },
  { status: 202, body: '' }, { status: 204, body: '' }])('refuses invalid creation response %#', async reply => {
  replies.push(reply);
  await expect(new TogglyApiClient(config).createFeature('shop', { name: 'Demo', featureKey: 'demo' }))
    .rejects.toThrow(/invalid/i);
});

it('preserves the configured authority prefix without double slashes', async () => {
  const client = new TogglyApiClient({ ...config, authority: config.authority + '/tenant/' });
  replies.push({ status: 200, body: { access_token: 'example-token', expires_in: 300 } }, fixture.pending);
  await expect(write(client)).resolves.toMatchObject(fixture.pending.body);
  expect(requests[0].url).toBe(config.authority + '/tenant/connect/token');
  expect(requests[0].maxRedirects).toBe(0);
});

it('keeps reserved characters inside each path segment and query value', async () => {
  const client = new TogglyApiClient(config);
  const operations = [
    () => client.createFeature('shop#1', { featureKey: 'demo', name: 'Demo' }),
    () => client.updateFeature('shop#1', 'demo#1', {}),
    () => client.updateFeatureEnvironment('shop#1', 'Prod?', 'demo#1', []),
    () => client.getReleaseDetails('r#1'),
    () => client.getGateStatus('r#1'),
    () => client.activateRelease('r#1', 'Prod?#'),
    () => client.rollbackRelease('r#1', 'Prod?#'),
    () => client.notifyDeploymentEvent('r#1', 'deployment_started', 'Azure', 'Prod')
  ];
  for (const operation of operations) {
    replies.push(fixture.denied);
    await expect(operation()).rejects.toThrow(/HTTP 403/);
  }
  expect(requests.slice(1).map(request => request.url)).toEqual([
    '/v2/applications/shop%231/features', '/v2/applications/shop%231/features/demo%231',
    '/v2/applications/shop%231/environments/Prod%3F/features/demo%231', '/v2/releases/r%231',
    '/v2/releases/r%231/gates/status', '/v2/releases/r%231/activate?environment=Prod%3F%23',
    '/v2/releases/r%231/rollback?environment=Prod%3F%23', '/v2/releases/r%231/events'
  ]);
});

it.each(['.', '..', '', ' ', '../other', 'a/../b', '..\\other', '/other', 'a\nb'])(
  'rejects ambiguous resource segments before HTTP %#', async segment => {
    const client = new TogglyApiClient(config);
    await expect(client.createFeature(segment, { featureKey: 'x', name: 'X' })).rejects.toThrow(/target/i);
    await expect(client.updateFeature('shop', segment, {})).rejects.toThrow(/target/i);
    await expect(client.updateFeatureEnvironment('shop', segment, 'demo', [])).rejects.toThrow(/target/i);
    await expect(client.activateRelease(segment, 'Prod')).rejects.toThrow(/target/i);
    expect(requests).toHaveLength(0);
  }
);

it.each(['relative/path', 'file:///tmp/path', 'https://example.test/api?foo=x', 'https://example.test/api#v2',
  'https://example.test/api/../v2', 'https://example.test/api/%2e%2e/v2', 'https://a:b@example.test'])(
  'refuses an invalid API base or authority before authentication %#', value => {
    expect(() => new TogglyApiClient({ ...config, baseUrl: value })).toThrow(/URL/);
    expect(() => new TogglyApiClient({ ...config, authority: value })).toThrow(/URL/);
    expect(requests).toHaveLength(0);
  }
);

it('uses an explicit API root without silently changing the host or prefix', async () => {
  const client = new TogglyApiClient({ ...config, baseUrl: 'https://example.test:8443/' });
  replies.push(fixture.pending);
  await expect(write(client)).resolves.toMatchObject(fixture.pending.body);
  expect(axios.getUri(requests[1])).toBe('https://example.test:8443/v2/applications/shop/environments/Production/features/checkout');
});

it('preserves the release link host and gateway prefix and escapes the resource', () => {
  expect(getTogglyReleaseUrl('test#1', 'https://api.example.test/gateway/api/v2/'))
    .toBe('https://api.example.test/gateway/releases/test%231');
  expect(getTogglyReleaseUrl('test#1', 'https://app.toggly.io/api'))
    .toBe('https://app.toggly.io/releases/test%231');
});
