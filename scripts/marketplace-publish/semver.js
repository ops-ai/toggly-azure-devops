'use strict';

/**
 * Parse a dotted numeric version (e.g. Marketplace extension versions).
 * @param {string} version
 * @returns {number[]}
 */
function parseVersion(version) {
  if (typeof version !== 'string' || !version.trim()) {
    throw new Error(`Invalid version: ${JSON.stringify(version)}`);
  }
  const parts = version.trim().split('.');
  if (parts.length < 1 || parts.some((p) => !/^\d+$/.test(p))) {
    throw new Error(`Invalid version: ${JSON.stringify(version)}`);
  }
  return parts.map((p) => Number(p));
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} negative if a<b, 0 if equal, positive if a>b
 */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) {
      return da - db;
    }
  }
  return 0;
}

module.exports = {
  parseVersion,
  compareVersions,
};
