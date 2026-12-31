'use strict';

const { compareVersions } = require('./semver');

/**
 * Org sharing applies only to private packages. Public listings are visible to
 * everyone; passing --share-with on a public manifest is what made the private
 * pipeline stage fail after a successful upload (OPS-2291).
 *
 * @param {boolean} isPublic
 * @param {string|null|undefined} shareWith
 * @returns {string|null}
 */
function effectiveShareWith(isPublic, shareWith) {
  if (isPublic) {
    return null;
  }
  if (!shareWith || !String(shareWith).trim()) {
    return null;
  }
  return String(shareWith).trim();
}

/**
 * Decide whether to skip, share-only, publish, or fail before calling tfx.
 *
 * @param {{
 *   localVersion: string,
 *   isPublic: boolean,
 *   publishedVersions: string[],
 *   shareWith?: string|null,
 * }} input
 * @returns {{
 *   action: 'skip'|'share-only'|'publish'|'fail',
 *   shareWith: string|null,
 *   message: string,
 * }}
 */
function planPublish(input) {
  const {
    localVersion,
    isPublic,
    publishedVersions,
    shareWith = null,
  } = input;

  if (!localVersion) {
    return {
      action: 'fail',
      shareWith: null,
      message: 'Local extension version is missing',
    };
  }

  const published = Array.isArray(publishedVersions) ? publishedVersions : [];
  const shareTarget = effectiveShareWith(isPublic, shareWith);

  if (published.includes(localVersion)) {
    // Version is already uploaded. Still share when the package is private and
    // a share target was requested — a prior run may have uploaded successfully
    // and then failed on --share-with (the Oct 4 private-stage pattern).
    if (shareTarget) {
      return {
        action: 'share-only',
        shareWith: shareTarget,
        message:
          `Version ${localVersion} is already on the Marketplace. ` +
          `Skipping upload; sharing with ${shareTarget}.`,
      };
    }
    return {
      action: 'skip',
      shareWith: null,
      message:
        `Version ${localVersion} is already on the Marketplace. ` +
        `Skipping publish (no upload).`,
    };
  }

  if (published.length > 0) {
    const latest = published.reduce((max, v) =>
      compareVersions(v, max) > 0 ? v : max
    );
    if (compareVersions(localVersion, latest) < 0) {
      return {
        action: 'fail',
        shareWith: null,
        message:
          `Local version ${localVersion} is lower than the live Marketplace ` +
          `version ${latest}. Refusing to publish.`,
      };
    }
  }

  let message = `Publishing version ${localVersion}`;
  if (shareTarget) {
    message += ` and sharing with ${shareTarget}`;
  } else if (isPublic && shareWith) {
    message +=
      ` (manifest is public; not sharing with ${String(shareWith).trim()})`;
  }

  return {
    action: 'publish',
    shareWith: shareTarget,
    message,
  };
}

module.exports = {
  planPublish,
  effectiveShareWith,
};
