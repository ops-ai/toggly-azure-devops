'use strict';

const { compareVersions } = require('./semver');

/**
 * Decide whether to skip, publish, or fail before calling tfx.
 *
 * @param {{
 *   localVersion: string,
 *   isPublic: boolean,
 *   publishedVersions: string[],
 *   shareWith?: string|null,
 * }} input
 * @returns {{
 *   action: 'skip'|'publish'|'fail',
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
  if (published.includes(localVersion)) {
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

  // Public extensions are listed for everyone; org sharing is for private
  // packages only. Passing --share-with on a public manifest is what made the
  // private pipeline stage fail after a successful upload (OPS-2291).
  const effectiveShare =
    !isPublic && shareWith && String(shareWith).trim()
      ? String(shareWith).trim()
      : null;

  let message = `Publishing version ${localVersion}`;
  if (effectiveShare) {
    message += ` and sharing with ${effectiveShare}`;
  } else if (isPublic && shareWith) {
    message +=
      ` (manifest is public; not sharing with ${String(shareWith).trim()})`;
  }

  return {
    action: 'publish',
    shareWith: effectiveShare,
    message,
  };
}

module.exports = {
  planPublish,
};
