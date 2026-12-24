'use strict';

const { lookupPublishedVersions } = require('../marketplace');

describe('lookupPublishedVersions', () => {
  it('returns versions from a successful gallery response', async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        versions: [{ version: '2.1.8' }, { version: '2.1.6' }],
      }),
      text: async () => '',
    }));

    const result = await lookupPublishedVersions({
      publisher: 'toggly',
      extensionId: 'toggly-feature-flags',
      token: 'pat',
      fetchImpl,
    });

    expect(result).toEqual({
      versions: ['2.1.8', '2.1.6'],
      latestVersion: '2.1.8',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain('/publishers/toggly/extensions/toggly-feature-flags');
    expect(init.headers.Authorization).toMatch(/^Basic /);
  });

  it('treats HTTP 404 as never published', async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
      text: async () => 'not found',
    }));

    await expect(
      lookupPublishedVersions({
        publisher: 'toggly',
        extensionId: 'missing',
        token: 'pat',
        fetchImpl,
      })
    ).resolves.toEqual({ versions: [], latestVersion: null });
  });

  it('throws on auth/server failures instead of inventing an empty listing', async () => {
    const fetchImpl = jest.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({}),
      text: async () => 'unauthorized',
    }));

    await expect(
      lookupPublishedVersions({
        publisher: 'toggly',
        extensionId: 'toggly-feature-flags',
        token: 'bad',
        fetchImpl,
      })
    ).rejects.toThrow(/HTTP 401/);
  });

  it('throws on network errors', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new Error('ECONNRESET');
    });

    await expect(
      lookupPublishedVersions({
        publisher: 'toggly',
        extensionId: 'toggly-feature-flags',
        token: 'pat',
        fetchImpl,
      })
    ).rejects.toThrow(/network error/);
  });

  it('requires a PAT', async () => {
    await expect(
      lookupPublishedVersions({
        publisher: 'toggly',
        extensionId: 'toggly-feature-flags',
        token: '',
        fetchImpl: jest.fn(),
      })
    ).rejects.toThrow(/PAT is required/);
  });
});
