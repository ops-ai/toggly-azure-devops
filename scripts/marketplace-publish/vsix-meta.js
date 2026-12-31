'use strict';

const fs = require('fs');
const { spawnSync } = require('child_process');

/**
 * Read publisher/id/version/public from a VSIX (preferred) or a vss-extension.json.
 * @param {{ vsixPath?: string, manifestPath?: string }} options
 * @returns {{ publisher: string, extensionId: string, version: string, isPublic: boolean }}
 */
function readExtensionMetadata(options) {
  if (options.manifestPath) {
    return readManifestFile(options.manifestPath);
  }
  if (options.vsixPath) {
    return readVsixMetadata(options.vsixPath);
  }
  throw new Error('Either vsixPath or manifestPath is required');
}

function readManifestFile(manifestPath) {
  const raw = fs.readFileSync(manifestPath, 'utf8');
  return normalizeManifest(JSON.parse(raw), manifestPath);
}

function normalizeManifest(manifest, source) {
  const publisher = manifest.publisher;
  const extensionId = manifest.id;
  const version = manifest.version;
  if (!publisher || !extensionId || !version) {
    throw new Error(
      `Manifest at ${source} is missing publisher, id, or version`
    );
  }
  return {
    publisher: String(publisher),
    extensionId: String(extensionId),
    version: String(version),
    isPublic: manifest.public === true,
  };
}

/**
 * Extract Identity + GalleryFlags from extension.vsixmanifest inside a VSIX.
 * @param {string} vsixPath
 */
function readVsixMetadata(vsixPath) {
  if (!fs.existsSync(vsixPath)) {
    throw new Error(`VSIX not found: ${vsixPath}`);
  }

  const xmlResult = spawnSync(
    'unzip',
    ['-p', vsixPath, 'extension.vsixmanifest'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );
  if (xmlResult.status !== 0 || !xmlResult.stdout) {
    throw new Error(
      `Could not read extension.vsixmanifest from ${vsixPath}: ${
        xmlResult.stderr || `unzip exited ${xmlResult.status}`
      }`
    );
  }
  return parseVsixManifestXml(xmlResult.stdout, vsixPath);
}

function parseVsixManifestXml(xml, source) {
  // Match the <Identity .../> element specifically. A naive Version="..." search
  // would hit PackageManifest Version="2.0.0" (the VSIX schema version) first.
  const identityMatch = xml.match(/<Identity\b([^>]*)\/?>/i);
  if (!identityMatch) {
    throw new Error(`Could not find Identity element in vsixmanifest in ${source}`);
  }
  const attrs = identityMatch[1];
  const idMatch = attrs.match(/\bId="([^"]+)"/i);
  const publisherMatch = attrs.match(/\bPublisher="([^"]+)"/i);
  const versionMatch = attrs.match(/\bVersion="([^"]+)"/i);
  if (!idMatch || !publisherMatch || !versionMatch) {
    throw new Error(`Could not parse Identity from vsixmanifest in ${source}`);
  }
  const isPublic = /<GalleryFlags>[\s\S]*\bPublic\b[\s\S]*<\/GalleryFlags>/i.test(
    xml
  );
  return {
    publisher: publisherMatch[1],
    extensionId: idMatch[1],
    version: versionMatch[1],
    isPublic,
  };
}

module.exports = {
  readExtensionMetadata,
  readManifestFile,
  readVsixMetadata,
  parseVsixManifestXml,
};
