'use strict';

const { planPublish } = require('../plan');
const { publishOrSkip } = require('../publish');
const { compareVersions } = require('../semver');
const { parseVsixManifestXml } = require('../vsix-meta');
const { isVersionMustIncreaseError } = require('../tfx');

describe('compareVersions', () => {
  it('orders patch/minor/major', () => {
    expect(compareVersions('2.1.7', '2.1.8')).toBeLessThan(0);
    expect(compareVersions('2.1.8', '2.1.8')).toBe(0);
    expect(compareVersions('2.2.0', '2.1.8')).toBeGreaterThan(0);
  });
});

describe('planPublish', () => {
  it('skips when the local version is already published (public)', () => {
    const plan = planPublish({
      localVersion: '2.1.8',
      isPublic: true,
      publishedVersions: ['2.1.8', '2.1.6'],
      shareWith: 'opsai',
    });
    expect(plan.action).toBe('skip');
    expect(plan.shareWith).toBeNull();
    expect(plan.message).toMatch(/already on the Marketplace/i);
  });

  it('share-only when a private version is already published', () => {
    const plan = planPublish({
      localVersion: '2.1.8',
      isPublic: false,
      publishedVersions: ['2.1.8', '2.1.6'],
      shareWith: 'opsai',
    });
    expect(plan.action).toBe('share-only');
    expect(plan.shareWith).toBe('opsai');
    expect(plan.message).toMatch(/Skipping upload; sharing with opsai/);
  });

  it('publishes a new higher version', () => {
    const plan = planPublish({
      localVersion: '2.1.9',
      isPublic: true,
      publishedVersions: ['2.1.8'],
      shareWith: null,
    });
    expect(plan.action).toBe('publish');
    expect(plan.shareWith).toBeNull();
  });

  it('fails when local version is lower than the live latest', () => {
    const plan = planPublish({
      localVersion: '2.1.7',
      isPublic: true,
      publishedVersions: ['2.1.8', '2.1.6'],
      shareWith: null,
    });
    expect(plan.action).toBe('fail');
    expect(plan.message).toMatch(/lower than the live Marketplace version 2\.1\.8/);
  });

  it('does not share a public manifest even when shareWith is set', () => {
    const plan = planPublish({
      localVersion: '2.1.9',
      isPublic: true,
      publishedVersions: ['2.1.8'],
      shareWith: 'opsai',
    });
    expect(plan.action).toBe('publish');
    expect(plan.shareWith).toBeNull();
    expect(plan.message).toMatch(/not sharing/i);
  });

  it('shares a private manifest when shareWith is set', () => {
    const plan = planPublish({
      localVersion: '2.1.9',
      isPublic: false,
      publishedVersions: ['2.1.8'],
      shareWith: 'opsai',
    });
    expect(plan.action).toBe('publish');
    expect(plan.shareWith).toBe('opsai');
    expect(plan.message).toMatch(/sharing with opsai/);
  });

  it('publishes a never-seen extension with empty marketplace history', () => {
    const plan = planPublish({
      localVersion: '1.0.0',
      isPublic: false,
      publishedVersions: [],
      shareWith: 'opsai',
    });
    expect(plan.action).toBe('publish');
    expect(plan.shareWith).toBe('opsai');
  });
});

describe('parseVsixManifestXml', () => {
  it('reads Identity and Public gallery flag', () => {
    const xml = `
      <PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
        <Metadata>
          <Identity Language="en-US" Id="toggly-feature-flags" Version="2.1.8" Publisher="toggly"/>
          <GalleryFlags>Public</GalleryFlags>
        </Metadata>
      </PackageManifest>`;
    expect(parseVsixManifestXml(xml, 'test')).toEqual({
      publisher: 'toggly',
      extensionId: 'toggly-feature-flags',
      version: '2.1.8',
      isPublic: true,
    });
  });

  it('does not confuse PackageManifest schema Version with extension Version', () => {
    const xml = `
      <PackageManifest Version="2.0.0">
        <Metadata>
          <Identity Id="ext" Version="9.9.9" Publisher="pub" />
        </Metadata>
      </PackageManifest>`;
    expect(parseVsixManifestXml(xml, 'test').version).toBe('9.9.9');
  });

  it('treats missing Public flag as private', () => {
    const xml = `
      <PackageManifest Version="2.0.0">
        <Metadata>
          <Identity Id="ext" Version="1.0.0" Publisher="pub" />
          <GalleryFlags>Preview</GalleryFlags>
        </Metadata>
      </PackageManifest>`;
    expect(parseVsixManifestXml(xml, 'test').isPublic).toBe(false);
  });
});

describe('publishOrSkip', () => {
  const baseMeta = {
    publisher: 'toggly',
    extensionId: 'toggly-feature-flags',
    version: '2.1.8',
    isPublic: true,
  };

  function makeDeps(overrides = {}) {
    const logs = [];
    return {
      vsixPath: '/tmp/fake.vsix',
      token: 'fake-pat',
      shareWith: 'opsai',
      readMetadata: jest.fn(() => ({ ...baseMeta })),
      marketplaceLookup: jest.fn(async () => ({
        versions: [],
        latestVersion: null,
      })),
      tfxPublish: jest.fn(async () => ({})),
      tfxShare: jest.fn(async () => ({})),
      log: (msg) => logs.push(msg),
      logs,
      ...overrides,
    };
  }

  it('publishes a new version without sharing when the manifest is public', async () => {
    const deps = makeDeps({
      readMetadata: jest.fn(() => ({ ...baseMeta, version: '2.1.9', isPublic: true })),
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
    });

    const result = await publishOrSkip(deps);
    expect(result).toEqual({ status: 'published', reason: 'uploaded' });
    expect(deps.tfxPublish).toHaveBeenCalledWith({
      vsixPath: '/tmp/fake.vsix',
      token: 'fake-pat',
      shareWith: null,
    });
  });

  it('skips without uploading when a public version is already published', async () => {
    const deps = makeDeps({
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
    });

    const result = await publishOrSkip(deps);
    expect(result).toEqual({ status: 'skipped', reason: 'already-published' });
    expect(deps.tfxPublish).not.toHaveBeenCalled();
    expect(deps.tfxShare).not.toHaveBeenCalled();
    expect(deps.logs.join('\n')).toMatch(/Skipping publish/);
  });

  it('shares without uploading when a private version is already published', async () => {
    const deps = makeDeps({
      shareWith: 'opsai',
      readMetadata: jest.fn(() => ({ ...baseMeta, isPublic: false })),
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
    });

    const result = await publishOrSkip(deps);
    expect(result).toEqual({
      status: 'shared',
      reason: 'already-published-shared',
    });
    expect(deps.tfxPublish).not.toHaveBeenCalled();
    expect(deps.tfxShare).toHaveBeenCalledWith({
      publisher: 'toggly',
      extensionId: 'toggly-feature-flags',
      shareWith: 'opsai',
      token: 'fake-pat',
    });
  });

  it('fails when share-only retry of a private extension fails', async () => {
    const deps = makeDeps({
      shareWith: 'opsai',
      readMetadata: jest.fn(() => ({ ...baseMeta, isPublic: false })),
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
      tfxShare: jest.fn(async () => {
        throw new Error('tfx extension share exited with code 255: share denied');
      }),
    });

    await expect(publishOrSkip(deps)).rejects.toThrow(/share denied/);
    expect(deps.tfxPublish).not.toHaveBeenCalled();
  });

  it('treats a version-must-increase race as skipped after confirming the version is live', async () => {
    let lookups = 0;
    const deps = makeDeps({
      readMetadata: jest.fn(() => ({ ...baseMeta, version: '2.1.9', isPublic: true })),
      marketplaceLookup: jest.fn(async () => {
        lookups += 1;
        if (lookups === 1) {
          return { versions: ['2.1.8'], latestVersion: '2.1.8' };
        }
        return { versions: ['2.1.9', '2.1.8'], latestVersion: '2.1.9' };
      }),
      tfxPublish: jest.fn(async () => {
        const err = new Error(
          'Failed Request: Internal Server Error(500) - Version number must increase each time an extension is published. Extension: toggly.toggly-feature-flags  Current version: 2.1.9  Updated version: 2.1.9'
        );
        err.isVersionMustIncrease = true;
        throw err;
      }),
    });

    const result = await publishOrSkip(deps);
    expect(result).toEqual({
      status: 'skipped',
      reason: 'race-already-published',
    });
    expect(deps.marketplaceLookup).toHaveBeenCalledTimes(2);
    expect(deps.tfxShare).not.toHaveBeenCalled();
    expect(deps.logs.join('\n')).toMatch(/concurrent pipeline/i);
  });

  it('after a publish race on a private extension, still attempts share', async () => {
    let lookups = 0;
    const deps = makeDeps({
      shareWith: 'opsai',
      readMetadata: jest.fn(() => ({
        ...baseMeta,
        version: '2.1.9',
        isPublic: false,
      })),
      marketplaceLookup: jest.fn(async () => {
        lookups += 1;
        if (lookups === 1) {
          return { versions: ['2.1.8'], latestVersion: '2.1.8' };
        }
        return { versions: ['2.1.9', '2.1.8'], latestVersion: '2.1.9' };
      }),
      tfxPublish: jest.fn(async () => {
        const err = new Error(
          'Version number must increase each time an extension is published'
        );
        err.isVersionMustIncrease = true;
        throw err;
      }),
    });

    const result = await publishOrSkip(deps);
    expect(result).toEqual({
      status: 'shared',
      reason: 'race-already-published-shared',
    });
    expect(deps.tfxShare).toHaveBeenCalledWith({
      publisher: 'toggly',
      extensionId: 'toggly-feature-flags',
      shareWith: 'opsai',
      token: 'fake-pat',
    });
  });

  it('fails when Marketplace lookup fails (does not treat as already published)', async () => {
    const deps = makeDeps({
      marketplaceLookup: jest.fn(async () => {
        throw new Error('Marketplace lookup failed with HTTP 401: unauthorized');
      }),
    });

    await expect(publishOrSkip(deps)).rejects.toThrow(
      /Marketplace lookup failed; refusing to publish or skip/
    );
    expect(deps.tfxPublish).not.toHaveBeenCalled();
  });

  it('fails on upload errors that are not version-must-increase', async () => {
    const deps = makeDeps({
      readMetadata: jest.fn(() => ({ ...baseMeta, version: '2.1.9' })),
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
      tfxPublish: jest.fn(async () => {
        throw new Error('tfx extension publish exited with code 255: network boom');
      }),
    });

    await expect(publishOrSkip(deps)).rejects.toThrow(/network boom/);
  });

  it('shares a private extension when share succeeds', async () => {
    const deps = makeDeps({
      shareWith: 'opsai',
      readMetadata: jest.fn(() => ({
        ...baseMeta,
        version: '2.1.9',
        isPublic: false,
      })),
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
    });

    const result = await publishOrSkip(deps);
    expect(result.status).toBe('published');
    expect(deps.tfxPublish).toHaveBeenCalledWith({
      vsixPath: '/tmp/fake.vsix',
      token: 'fake-pat',
      shareWith: 'opsai',
    });
  });

  it('fails when sharing a private extension fails', async () => {
    const deps = makeDeps({
      shareWith: 'opsai',
      readMetadata: jest.fn(() => ({
        ...baseMeta,
        version: '2.1.9',
        isPublic: false,
      })),
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
      tfxPublish: jest.fn(async () => {
        throw new Error(
          'tfx extension publish exited with code 255: Sharing extension with opsai failed'
        );
      }),
    });

    await expect(publishOrSkip(deps)).rejects.toThrow(/Sharing extension with opsai failed/);
  });

  it('fails a version-must-increase error when the version is still missing after re-lookup', async () => {
    const deps = makeDeps({
      readMetadata: jest.fn(() => ({ ...baseMeta, version: '2.1.9' })),
      marketplaceLookup: jest.fn(async () => ({
        versions: ['2.1.8'],
        latestVersion: '2.1.8',
      })),
      tfxPublish: jest.fn(async () => {
        const err = new Error(
          'Version number must increase each time an extension is published'
        );
        err.isVersionMustIncrease = true;
        throw err;
      }),
    });

    await expect(publishOrSkip(deps)).rejects.toThrow(
      /still not listed on the Marketplace/
    );
  });
});

describe('isVersionMustIncreaseError', () => {
  it('detects the Marketplace duplicate-version message', () => {
    expect(
      isVersionMustIncreaseError(
        new Error('Version number must increase each time an extension is published')
      )
    ).toBe(true);
    expect(isVersionMustIncreaseError(new Error('Sharing failed'))).toBe(false);
  });
});
