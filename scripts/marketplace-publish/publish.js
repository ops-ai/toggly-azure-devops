'use strict';

const { planPublish } = require('./plan');
const { isVersionMustIncreaseError } = require('./tfx');

/**
 * Publish a VSIX to the Marketplace, or skip when the version is already live.
 *
 * Inject marketplaceLookup / tfxPublish / tfxShare / readMetadata in tests.
 * Never point the real tfx helpers at the live Marketplace from automated tests.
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
 *   tfxShare: (opts: {
 *     publisher: string,
 *     extensionId: string,
 *     shareWith: string,
 *     token: string,
 *   }) => Promise<unknown>,
 *   log?: (msg: string) => void,
 * }} deps
 * @returns {Promise<{ status: 'skipped'|'published'|'shared', reason: string }>}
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

  if (plan.action === 'fail') {
    throw new Error(plan.message);
  }

  if (plan.action === 'skip') {
    return { status: 'skipped', reason: 'already-published' };
  }

  if (plan.action === 'share-only') {
    return shareAlreadyPublished(deps, meta, plan.shareWith, log);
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

    if (!liveAfter.versions.includes(meta.version)) {
      throw new Error(
        `Publish failed with "version must increase", but version ` +
          `${meta.version} is still not listed on the Marketplace. ` +
          `Original error: ${err && err.message ? err.message : String(err)}`
      );
    }

    log(
      `Version ${meta.version} appeared on the Marketplace during publish ` +
        `(likely a concurrent pipeline). Skipping further upload.`
    );

    // Our tfx publish failed before share. If a private share was requested,
    // still attempt it — the winning build may not have shared with this org.
    if (plan.shareWith) {
      return shareAlreadyPublished(
        deps,
        meta,
        plan.shareWith,
        log,
        'race-already-published-shared'
      );
    }

    return { status: 'skipped', reason: 'race-already-published' };
  }

  log(
    `Published ${meta.publisher}.${meta.extensionId}@${meta.version}` +
      (plan.shareWith ? ` (shared with ${plan.shareWith})` : '') +
      `. Validation continues asynchronously on the Marketplace.`
  );
  return { status: 'published', reason: 'uploaded' };
}

async function shareAlreadyPublished(
  deps,
  meta,
  shareWith,
  log,
  reason = 'already-published-shared'
) {
  if (typeof deps.tfxShare !== 'function') {
    throw new Error('tfxShare dependency is required for private share-only runs');
  }
  await deps.tfxShare({
    publisher: meta.publisher,
    extensionId: meta.extensionId,
    shareWith,
    token: deps.token,
  });
  log(
    `Shared ${meta.publisher}.${meta.extensionId} with ${shareWith} ` +
      `(upload skipped; version already on the Marketplace).`
  );
  return { status: 'shared', reason };
}

module.exports = {
  publishOrSkip,
};
