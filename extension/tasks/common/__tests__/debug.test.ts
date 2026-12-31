import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it.each(['UpdateFeatureEnvTask', 'CreateReleaseTask', 'AssociateBuildTask', 'UpdateFeatureTask',
  'ActivateReleaseTask', 'RollbackReleaseTask', 'CreateFeatureTask', 'TogglyCLI'])(
  'keeps credentials and private inputs out of the real %s debug stream', task => {
    const directory = mkdtempSync(join(tmpdir(), 'toggly-azure-debug-'));
    try {
      const result = spawnSync(process.execPath, [join(__dirname, 'runner.cjs'), task], {
        env: { AGENT_TEMPDIRECTORY: directory, PATH: process.env.PATH }, encoding: 'utf8', timeout: 8000
      });
      expect(result.status).toBe(0);
      const report = JSON.parse(result.stdout);
      expect(report.disclosed).toBe(false);
      if (task === 'TogglyCLI') {
        expect(report).toMatchObject({ registered: true, invalidVersion: true, failed: true });
      } else if (task === 'CreateFeatureTask') {
        expect(report).toMatchObject({ authorized: true, created: true, inventedDetails: false });
      } else {
        expect(report).toMatchObject({ authorized: true, pending: true, failed: true, created: false });
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
);
