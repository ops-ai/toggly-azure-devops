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
        `tfx extension publish exited with code ${code}: ${combined.trim()}`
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
  isVersionMustIncreaseError,
};
