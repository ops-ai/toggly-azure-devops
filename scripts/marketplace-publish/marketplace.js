'use strict';

const DEFAULT_GALLERY_URL = 'https://marketplace.visualstudio.com';

/**
 * Look up published versions for an extension on the Visual Studio Marketplace.
 *
 * Uses the authenticated Gallery REST API when a token is provided. A missing
 * extension (HTTP 404) means "never published" and returns an empty version
 * list. Any other failure (auth, network, 5xx, malformed body) throws — callers
 * must not treat lookup failure as "already published".
 *
 * @param {{
 *   publisher: string,
 *   extensionId: string,
 *   token: string,
 *   galleryUrl?: string,
 *   fetchImpl?: typeof fetch,
 * }} options
 * @returns {Promise<{ versions: string[], latestVersion: string|null }>}
 */
async function lookupPublishedVersions(options) {
  const {
    publisher,
    extensionId,
    token,
    galleryUrl = DEFAULT_GALLERY_URL,
    fetchImpl = globalThis.fetch,
  } = options;

  if (!token) {
    throw new Error('Marketplace PAT is required for version lookup');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl is required (Node 18+ global fetch, or inject one)');
  }

  const base = galleryUrl.replace(/\/$/, '');
  const url =
    `${base}/_apis/gallery/publishers/${encodeURIComponent(publisher)}` +
    `/extensions/${encodeURIComponent(extensionId)}` +
    `?api-version=7.1-preview.1&flags=1`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: basicPatHeader(token),
      },
    });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    throw new Error(`Marketplace lookup network error: ${message}`);
  }

  if (response.status === 404) {
    return { versions: [], latestVersion: null };
  }

  if (!response.ok) {
    const body = await safeText(response);
    throw new Error(
      `Marketplace lookup failed with HTTP ${response.status}: ${body}`
    );
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new Error(
      `Marketplace lookup returned non-JSON body: ${
        err && err.message ? err.message : String(err)
      }`
    );
  }

  const versions = extractVersions(data);
  const latestVersion = versions.length ? versions[0] : null;
  return { versions, latestVersion };
}

function basicPatHeader(token) {
  const encoded = Buffer.from(`:${token}`, 'utf8').toString('base64');
  return `Basic ${encoded}`;
}

function extractVersions(data) {
  const list = Array.isArray(data && data.versions) ? data.versions : [];
  const versions = [];
  for (const entry of list) {
    if (entry && typeof entry.version === 'string' && entry.version.trim()) {
      versions.push(entry.version.trim());
    }
  }
  return versions;
}

async function safeText(response) {
  try {
    const text = await response.text();
    return text.slice(0, 500);
  } catch {
    return '(unreadable body)';
  }
}

module.exports = {
  DEFAULT_GALLERY_URL,
  lookupPublishedVersions,
  basicPatHeader,
  extractVersions,
};
