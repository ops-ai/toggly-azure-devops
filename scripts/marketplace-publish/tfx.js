'use strict';

const { spawn } = require('child_process');

const VERSION_MUST_INCREASE_RE =
  /Version number must increase each time an extension is published/i;

/**
 * Run `tfx extension publish` against a local VSIX. Never call this with a real
 * Marketplace token from tests — inject a fake runner instead.
 *
 * @param {{
 *   vsixPath: string,
 *   token: string,
 *   shareWith?: string|null,
 *   tfxBin?: string,
 *   spawnImpl?: typeof spawn,
 * }} options
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
function tfxPublish(options) {
  const {
    vsixPath,
    token,
    shareWith = null,
    tfxBin = 'tfx',
    spawnImpl = spawn,
  } = options;

  const args = [
    'extension',
    'publish',
    '--vsix',
    vsixPath,
    '--no-wait-validation',
    '--token',
    token,
  ];
  if (shareWith) {
    args.push('--share-with', shareWith);
  }

  return runTfx(tfxBin, args, spawnImpl, 'tfx extension publish');
}

/**
 * Run `tfx extension share` for an already-published private extension.
 * Never call this with a real Marketplace token from tests.
 *
 * @param {{
 *   publisher: string,
 *   extensionId: string,
 *   shareWith: string,
 *   token: string,
 *   tfxBin?: string,
 *   spawnImpl?: typeof spawn,
 * }} options
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
function tfxShare(options) {
  const {
    publisher,
    extensionId,
    shareWith,
    token,
    tfxBin = 'tfx',
    spawnImpl = spawn,
  } = options;

  if (!shareWith) {
    return Promise.reject(new Error('tfxShare requires shareWith'));
  }

  const args = [
    'extension',
    'share',
    '--publisher',
    publisher,
    '--extension-id',
    extensionId,
    '--share-with',
    shareWith,
    '--token',
    token,
  ];

  return runTfx(tfxBin, args, spawnImpl, 'tfx extension share');
}

function runTfx(tfxBin, args, spawnImpl, label) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(tfxBin, args, {
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        process.stdout.write(chunk);
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
        process.stderr.write(chunk);
      });
    }

    child.on('error', (err) => {
      reject(err);
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const combined = `${stdout}\n${stderr}`;
      const err = new Error(
        `${label} exited with code ${code}: ${combined.trim()}`
      );
      err.exitCode = code;
      err.stdout = stdout;
      err.stderr = stderr;
      err.isVersionMustIncrease = VERSION_MUST_INCREASE_RE.test(combined);
      reject(err);
    });
  });
}

function isVersionMustIncreaseError(err) {
  if (!err) {
    return false;
  }
  if (err.isVersionMustIncrease) {
    return true;
  }
  const text = `${err.message || ''}\n${err.stdout || ''}\n${err.stderr || ''}`;
  return VERSION_MUST_INCREASE_RE.test(text);
}

module.exports = {
  VERSION_MUST_INCREASE_RE,
  tfxPublish,
  tfxShare,
  isVersionMustIncreaseError,
};
