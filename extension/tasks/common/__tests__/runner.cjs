// Run one task with the installed Azure library. Capture raw streams before any agent masking.
const fs = require('node:fs');
const ts = require('typescript');
const write = process.stdout.write.bind(process.stdout);
let stream = '';
process.stdout.write = process.stderr.write = chunk => { stream += chunk; return true; };
require.extensions['.ts'] = (module, file) => {
  const options = { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true };
  module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: options }).outputText, file);
};

const task = process.argv[2];
const marker = 'fixture-private';
const password = 'fixture-credential';
Object.assign(process.env, {
  SYSTEM_DEBUG: 'true', INPUT_CONNECTEDSERVICE: 'ORG', INPUT_APPLICATIONID: 'shop',
  INPUT_FEATUREKEY: 'demo#1', INPUT_FEATURENAME: marker, INPUT_DESCRIPTION: marker, INPUT_TAGS: marker,
  INPUT_ENVIRONMENT: 'Prod', INPUT_ACTION: 'custom', INPUT_IDEMPOTENCYKEY: '39ae880e-eb2b-4b5c-a612-de4d98a95add',
  INPUT_FILTERS: JSON.stringify([{ name: 'Targeting', parameters: { audience: marker } }]),
  INPUT_RELEASEID: 'release', INPUT_RELEASENAME: marker, INPUT_RELEASENOTES: marker,
  INPUT_FEATURECHANGES: JSON.stringify([{ flagKey: marker, toState: [] }]),
  INPUT_REASON: marker, INPUT_NAMEPATTERN: marker, INPUT_PROJECTKEY: 'shop', INPUT_MODE: 'create',
  INPUT_VERSION: 'invalid', INPUT_CLIENTSECRET: password, INPUT_CLIENTID: marker, INPUT_ARGS: marker,
  ENDPOINT_AUTH_PARAMETER_ORG_USERNAME: marker, ENDPOINT_AUTH_PARAMETER_ORG_PASSWORD: password,
  ENDPOINT_DATA_ORG_AUTHORITY: 'https://identity.example.test/fixture-private/',
  ENDPOINT_URL_ORG: 'https://management.example.test/fixture-private/api/v2/'
});
const axios = require('axios');
let authorized = false;
axios.defaults.adapter = async config => {
  const token = config.url.endsWith('/connect/token');
  if (token) authorized = config.data.includes(password);
  const data = token ? { access_token: 'fixture-bearer', expires_in: 600 }
    : config.method === 'get' ? { id: 'release', status: 'Live' }
    : task === 'CreateFeatureTask' ? '' : { status: 'pending', changeId: 'pending-42' };
  return { data, status: token || data === '' || config.method === 'get' ? 200 : 202, headers: {}, config };
};

// CLI version validation stops before installation. Never spawn a real installer in this probe.
require('node:child_process').spawnSync = () => { throw new Error('Unexpected subprocess'); };
const entry = require('../../' + task + '/task.ts');
if (entry.run) void entry.run();
setImmediate(() => {
  const registration = '##vso[task.setsecret]' + password;
  const output = stream.replace(registration, '');
  write(JSON.stringify({
    registered: stream.includes(registration),
    disclosed: [marker, password, 'fixture-bearer'].some(value => output.includes(value)),
    authorized,
    failed: stream.includes('task.complete result=Failed'),
    created: stream.includes('task.complete result=Succeeded'),
    pending: stream.includes('pending-42'),
    invalidVersion: stream.includes('MAJOR.MINOR.PATCH'),
    inventedDetails: /Feature Key: undefined|Name: undefined/.test(stream)
  }));
});
