'use strict';

const { planPublish } = require('./plan');
const { isVersionMustIncreaseError } = require('./tfx');

/**
 * Publish a VSIX to the Marketplace, or skip when the version is already live.
 *
 * Inject marketplaceLookup / tfxPublish / readMetadata in tests. Never point
 * the real tfxPublish at the live Marketplace from automated tests.
 *
 * @param {{
 *   vsixPath: string,
 *   token: string,
 *   shareWith?: string|null,
 *   readMetadata: (opts: { vsixPath: string }) =>
 *     { publisher: string, extensionId: string, version: string, isPublic: boolean },
 *   marketplaceLookup: (opts: {
 *     publisher: string,
 *     extensionId: string,
 *     token: string,
 *   }) => Promise<{ versions: string[], latestVersion: string|null }>,
 *   tfxPublish: (opts: {
 *     vsixPath: string,
 *     token: string,
 *     shareWith: string|null,
 *   }) => Promise<unknown>,
 *   log?: (msg: string) => void,
 * }} deps
 * @returns {Promise<{ status: 'skipped'|'published', reason: string }>}
 */
async function publishOrSkip(deps) {
  const log = deps.log || ((msg) => console.log(msg));
  const meta = deps.readMetadata({ vsixPath: deps.vsixPath });

  let live;
  try {
    live = await deps.marketplaceLookup({
      publisher: meta.publisher,
      extensionId: meta.extensionId,
      token: deps.token,
    });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    throw new Error(
      `Marketplace lookup failed; refusing to publish or skip: ${message}`
    );
  }

  const plan = planPublish({
    localVersion: meta.version,
    isPublic: meta.isPublic,
    publishedVersions: live.versions,
    shareWith: deps.shareWith,
  });

  log(plan.message);

  if (plan.action === 'skip') {
    return { status: 'skipped', reason: 'already-published' };
  }
  if (plan.action === 'fail') {
    throw new Error(plan.message);
  }

  try {
    await deps.tfxPublish({
      vsixPath: deps.vsixPath,
      token: deps.token,
      shareWith: plan.shareWith,
    });
  } catch (err) {
    if (!isVersionMustIncreaseError(err)) {
      throw err;
    }

    // Race: another build published the same version between our lookup and
    // upload. Confirm the version is now live before treating this as success.
    let liveAfter;
    try {
      liveAfter = await deps.marketplaceLookup({
        publisher: meta.publisher,
        extensionId: meta.extensionId,
        token: deps.token,
      });
    } catch (lookupErr) {
      const message =
        lookupErr && lookupErr.message ? lookupErr.message : String(lookupErr);
      throw new Error(
        `Publish failed with "version must increase", and the follow-up ` +
          `Marketplace lookup also failed: ${message}`
      );
    }

    if (liveAfter.versions.includes(meta.version)) {
      log(
        `Version ${meta.version} appeared on the Marketplace during publish ` +
          `(likely a concurrent pipeline). Treating as skipped; no further upload.`
      );
      return { status: 'skipped', reason: 'race-already-published' };
    }

    throw new Error(
      `Publish failed with "version must increase", but version ` +
        `${meta.version} is still not listed on the Marketplace. ` +
        `Original error: ${err && err.message ? err.message : String(err)}`
    );
  }

  log(
    `Published ${meta.publisher}.${meta.extensionId}@${meta.version}` +
      (plan.shareWith ? ` (shared with ${plan.shareWith})` : '') +
      `. Validation continues asynchronously on the Marketplace.`
  );
  return { status: 'published', reason: 'uploaded' };
}

module.exports = {
  publishOrSkip,
};
