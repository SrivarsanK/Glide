import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchGuildMemberCount,
  fetchRepoStats,
  formatChannelNames,
  isHumanDiscordMember,
  main,
  syncChannelNames,
} from '../../scripts/update-discord-stats.mjs';

function makeResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

async function withExtraContributors(run: (filename: string) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-discord-test-'));
  const filename = path.join(dir, 'contributors.json');
  try {
    fs.writeFileSync(filename, '[]', 'utf8');
    await run(filename);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function mockedGithubStats(url: string): Response {
  const pathname = new URL(url).pathname;
  if (pathname === '/repos/test-owner/test-repo') return makeResponse({ stargazers_count: 21 });
  if (pathname === '/search/issues') return makeResponse({ total_count: 3 });
  if (pathname === '/repos/test-owner/test-repo/contributors') {
    return makeResponse([{ login: 'contributor', type: 'User' }]);
  }
  if (pathname === '/repos/test-owner/test-repo/commits') return makeResponse([]);
  throw new Error(`Unexpected GitHub URL: ${url}`);
}

describe('update-discord-stats', () => {
  it('fetches stars, true open issues excluding PRs, and human contributors including extra logins', async () => {
    const fetchStub = async (url: string) => {
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide') {
        return makeResponse({ stargazers_count: 235, open_issues_count: 9 });
      }
      if (url === 'https://api.github.com/search/issues?q=repo%3ASrivarsanK%2FGlide%20type%3Aissue%20state%3Aopen&per_page=1') {
        return makeResponse({ total_count: 5 });
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100') {
        return makeResponse([
          { login: 'SrivarsanK', type: 'User', contributions: 927 },
          { login: 'dependabot[bot]', type: 'Bot', contributions: 5 },
          { login: 'flaviomartil', type: 'User', contributions: 6 },
        ]);
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/commits?per_page=30') {
        return makeResponse([]);
      }
      if (url === 'https://api.github.com/users/ts-76') {
        return makeResponse({ login: 'ts-76', type: 'User' });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const stats = await fetchRepoStats({
      repo: 'SrivarsanK/Glide',
      extraLogins: ['ts-76'],
      fetchImpl: fetchStub as typeof fetch,
    });

    expect(stats).toEqual({ stars: 235, contributors: 3, openIssues: 5 });
    expect(formatChannelNames({ ...stats, members: 42 })).toEqual({
      members: '👥・Members: 42',
      stars: '⭐・Stars: 235',
      contributors: '🧩・Contributors: 3',
      openIssues: '🐛・Open Issues: 5',
    });
  });

  it('counts only real human guild members and validates guild ID and token', async () => {
    const fetchStub = async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://discord.com/api/v10/guilds/1581705970785189921/members?limit=1000');
      const headers = init?.headers as Record<string, string> | undefined;
      expect(headers?.Authorization).toBe('Bot bot-token');
      return makeResponse([
        { user: { id: '100000000000000001' } },
        { user: { id: '100000000000000002', bot: false } },
        { user: { id: '100000000000000003', bot: true } },
        { user: { id: '100000000000000004', system: true } },
      ]);
    };

    const count = await fetchGuildMemberCount({
      guildId: '1581705970785189921',
      token: 'bot-token',
      fetchImpl: fetchStub as typeof fetch,
    });
    expect(count).toBe(2);

    await expect(
      fetchGuildMemberCount({ guildId: 'bad-id', token: 'bot-token', fetchImpl: fetchStub as typeof fetch }),
    ).rejects.toThrow('Invalid Discord guild ID');

    await expect(
      fetchGuildMemberCount({ guildId: '1581705970785189921', token: '', fetchImpl: fetchStub as typeof fetch }),
    ).rejects.toThrow('Missing DISCORD_BOT_TOKEN');
  });

  it('classifies human, bot, system, and malformed Discord member records', () => {
    expect(isHumanDiscordMember({ user: { id: '100000000000000001' } })).toBe(true);
    expect(isHumanDiscordMember({ user: { id: '100000000000000002', bot: false, system: false } })).toBe(true);
    expect(isHumanDiscordMember({ user: { id: '100000000000000003', bot: true } })).toBe(false);
    expect(isHumanDiscordMember({ user: { id: '100000000000000004', system: true } })).toBe(false);
    expect(isHumanDiscordMember({})).toBe(false);
    expect(isHumanDiscordMember({ user: { id: 'not-a-snowflake' } })).toBe(false);
  });

  it('paginates Discord guild members via after cursor even when the page ends on a bot and deduplicates IDs', async () => {
    const urls: string[] = [];
    const firstPage = Array.from({ length: 1000 }, (_, index) => {
      const id = `100000000000000${String(index).padStart(4, '0')}`;
      return { user: index === 999 ? { id, bot: true } : { id, bot: false } };
    });
    const botCursorId = firstPage[999].user.id;

    const fetchStub = async (url: string) => {
      urls.push(url);
      if (url === 'https://discord.com/api/v10/guilds/1581705970785189921/members?limit=1000') {
        return makeResponse(firstPage);
      }
      if (url === `https://discord.com/api/v10/guilds/1581705970785189921/members?limit=1000&after=${botCursorId}`) {
        return makeResponse([
          { user: { id: firstPage[1].user.id, bot: false } },
          { user: { id: '1000000000000001000', bot: true } },
          { user: { id: '1000000000000001001', bot: false } },
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const count = await fetchGuildMemberCount({
      guildId: '1581705970785189921',
      token: 'bot-token',
      fetchImpl: fetchStub as typeof fetch,
    });

    expect(urls).toEqual([
      'https://discord.com/api/v10/guilds/1581705970785189921/members?limit=1000',
      `https://discord.com/api/v10/guilds/1581705970785189921/members?limit=1000&after=${botCursorId}`,
    ]);
    expect(count).toBe(1000);
  });

  it('rejects missing Server Members Intent (403) without leaking token and guards bad member payloads', async () => {
    const secret = 'super-secret-bot-token';

    const forbiddenFetch = async () => makeResponse({ message: 'Missing Access' }, 403);
    let err403 = '';
    try {
      await fetchGuildMemberCount({
        guildId: '1581705970785189921',
        token: secret,
        fetchImpl: forbiddenFetch as typeof fetch,
      });
    } catch (err) {
      err403 = err instanceof Error ? err.message : String(err);
    }
    expect(err403).toContain('HTTP 403');
    expect(err403).toContain('Server Members Intent');
    expect(err403).not.toContain(secret);

    const objectPayloadFetch = async () => makeResponse({ unexpected: true });
    await expect(
      fetchGuildMemberCount({
        guildId: '1581705970785189921',
        token: secret,
        fetchImpl: objectPayloadFetch as typeof fetch,
      }),
    ).rejects.toThrow('Invalid members payload');

    const badCursorPage = Array.from({ length: 1000 }, (_, index) => ({
      user: { id: index === 999 ? 'bad-cursor' : `100000000000000${String(index).padStart(4, '0')}` },
    }));
    const badCursorFetch = async () => makeResponse(badCursorPage);
    await expect(
      fetchGuildMemberCount({
        guildId: '1581705970785189921',
        token: secret,
        fetchImpl: badCursorFetch as typeof fetch,
      }),
    ).rejects.toThrow('Invalid pagination cursor');

    const staticFullPage = Array.from({ length: 1000 }, (_, index) => ({
      user: { id: `100000000000000${String(index).padStart(4, '0')}` },
    }));
    const nonAdvancingFetch = async () => makeResponse(staticFullPage);
    await expect(
      fetchGuildMemberCount({
        guildId: '1581705970785189921',
        token: secret,
        fetchImpl: nonAdvancingFetch as typeof fetch,
      }),
    ).rejects.toThrow('Non-advancing pagination cursor');
  });

  it('rejects after 100 full pages and succeeds on a short final page at the 100-page boundary', async () => {
    const sharedBot = { user: { id: '1000000000000000000', bot: true } };
    const sharedBots = Array.from({ length: 999 }, () => sharedBot);
    const fullPageFor = (pageNum: number) => [
      ...sharedBots,
      { user: { id: String(1000000000000000000n + BigInt(pageNum)), bot: false } },
    ];

    let exhaustedRequests = 0;
    const exhaustedFetch = async (url: string) => {
      exhaustedRequests += 1;
      const expectedAfter =
        exhaustedRequests === 1 ? '' : String(1000000000000000000n + BigInt(exhaustedRequests - 1));
      const expectedQuery = expectedAfter ? `limit=1000&after=${expectedAfter}` : 'limit=1000';
      expect(url).toBe(`https://discord.com/api/v10/guilds/1581705970785189921/members?${expectedQuery}`);
      return makeResponse(fullPageFor(exhaustedRequests));
    };

    await expect(
      fetchGuildMemberCount({
        guildId: '1581705970785189921',
        token: 'bot-token',
        fetchImpl: exhaustedFetch as typeof fetch,
      }),
    ).rejects.toThrow('Exceeded maximum Discord member pagination limit (100 pages)');
    expect(exhaustedRequests).toBe(100);

    let boundaryRequests = 0;
    const boundaryFetch = async (url: string) => {
      boundaryRequests += 1;
      const expectedAfter =
        boundaryRequests === 1 ? '' : String(1000000000000000000n + BigInt(boundaryRequests - 1));
      const expectedQuery = expectedAfter ? `limit=1000&after=${expectedAfter}` : 'limit=1000';
      expect(url).toBe(`https://discord.com/api/v10/guilds/1581705970785189921/members?${expectedQuery}`);
      if (boundaryRequests < 100) {
        return makeResponse(fullPageFor(boundaryRequests));
      }
      return makeResponse([
        { user: { id: '1000000000000000100', bot: false } },
        { user: { id: '1000000000000000101', bot: true } },
      ]);
    };

    const count = await fetchGuildMemberCount({
      guildId: '1581705970785189921',
      token: 'bot-token',
      fetchImpl: boundaryFetch as typeof fetch,
    });
    expect(boundaryRequests).toBe(100);
    expect(count).toBe(100);
  });

  it('publishes GitHub counters even if Discord member listing fails, then throws the member error', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-discord-test-'));
    const extraPath = path.join(tempDir, 'contributors.json');
    fs.writeFileSync(extraPath, '[]', 'utf8');

    const patched: Record<string, string> = {};
    const touchedChannels: string[] = [];

    const fetchStub = async (url: string, init?: RequestInit) => {
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide') {
        return makeResponse({ stargazers_count: 245 });
      }
      if (url === 'https://api.github.com/search/issues?q=repo%3ASrivarsanK%2FGlide%20type%3Aissue%20state%3Aopen&per_page=1') {
        return makeResponse({ total_count: 10 });
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100') {
        return makeResponse([{ login: 'SrivarsanK', type: 'User', contributions: 950 }]);
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/commits?per_page=30') {
        return makeResponse([]);
      }
      if (url === 'https://discord.com/api/v10/guilds/1581705970785189921/members?limit=1000') {
        return makeResponse({ message: 'Missing Access' }, 403);
      }
      const match = /^https:\/\/discord\.com\/api\/v10\/channels\/(\d+)$/.exec(url);
      if (match) {
        const channelId = match[1];
        touchedChannels.push(channelId);
        if (init?.method === 'GET') {
          return makeResponse({ id: channelId, name: 'old-name' });
        }
        if (init?.method === 'PATCH') {
          const parsed = JSON.parse(String(init.body));
          patched[channelId] = parsed.name;
          return makeResponse({ id: channelId, name: parsed.name });
        }
      }
      throw new Error(`Unexpected call: ${init?.method ?? 'GET'} ${url}`);
    };

    try {
      await expect(
        main({
          env: {
            GITHUB_REPOSITORY: 'SrivarsanK/Glide',
            DISCORD_BOT_TOKEN: 'bot-token',
            DISCORD_GUILD_ID: '1581705970785189921',
            EXTRA_CONTRIBUTORS_PATH: extraPath,
            DISCORD_MEMBERS_CHANNEL_ID: '1581882928080748564',
            DISCORD_STARS_CHANNEL_ID: '1581876817206181972',
            DISCORD_CONTRIBUTORS_CHANNEL_ID: '1581876819211059360',
            DISCORD_ISSUES_CHANNEL_ID: '1581876820968476694',
          },
          fetchImpl: fetchStub as typeof fetch,
        }),
      ).rejects.toThrow('Server Members Intent');

      expect(touchedChannels).not.toContain('1581882928080748564');
      expect(patched).toEqual({
        '1581876817206181972': '⭐・Stars: 245',
        '1581876819211059360': '🧩・Contributors: 1',
        '1581876820968476694': '🐛・Open Issues: 10',
      });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects invalid repo slugs and API errors', async () => {
    await expect(fetchRepoStats({ repo: 'bad slug!' })).rejects.toThrow('Invalid repository slug');

    const failFetch = async () => makeResponse({ message: 'rate limit' }, 403);
    await expect(
      fetchRepoStats({ repo: 'SrivarsanK/Glide', fetchImpl: failFetch as typeof fetch }),
    ).rejects.toThrow('HTTP 403');
  });

  it('only PATCHes Discord channels whose name changed and hides the bot token on failure', async () => {
    const calls: Array<{ method: string; url: string; body?: string; auth?: string }> = [];
    const fetchStub = async (url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      calls.push({
        method: init?.method ?? 'GET',
        url,
        body: typeof init?.body === 'string' ? init.body : undefined,
        auth: headers?.Authorization,
      });

      if (init?.method === 'GET' && url.endsWith('/1581876817206181972')) {
        return makeResponse({ id: '1581876817206181972', name: '⭐・Stars: 235' });
      }
      if (init?.method === 'GET' && url.endsWith('/1581876819211059360')) {
        return makeResponse({ id: '1581876819211059360', name: '🧩・Contributors: 5' });
      }
      if (init?.method === 'PATCH' && url.endsWith('/1581876819211059360')) {
        return makeResponse({ id: '1581876819211059360', name: '🧩・Contributors: 6' });
      }
      throw new Error(`Unexpected call: ${init?.method} ${url}`);
    };

    const results = await syncChannelNames({
      token: 'super-secret-bot-token',
      targets: [
        { channelId: '1581876817206181972', name: '⭐・Stars: 235' },
        { channelId: '1581876819211059360', name: '🧩・Contributors: 6' },
      ],
      fetchImpl: fetchStub as typeof fetch,
    });

    expect(results).toEqual([
      { channelId: '1581876817206181972', name: '⭐・Stars: 235', status: 'unchanged' },
      { channelId: '1581876819211059360', name: '🧩・Contributors: 6', status: 'updated' },
    ]);
    expect(calls).toHaveLength(3);
    expect(calls[2]).toEqual({
      method: 'PATCH',
      url: 'https://discord.com/api/v10/channels/1581876819211059360',
      body: JSON.stringify({ name: '🧩・Contributors: 6' }),
      auth: 'Bot super-secret-bot-token',
    });

    await expect(
      syncChannelNames({
        token: '',
        targets: [{ channelId: '1581876817206181972', name: '⭐・Stars: 235' }],
        fetchImpl: fetchStub as typeof fetch,
      }),
    ).rejects.toThrow('Missing DISCORD_BOT_TOKEN');

    await expect(
      syncChannelNames({
        token: 'super-secret-bot-token',
        targets: [{ channelId: 'not-a-snowflake', name: '⭐・Stars: 235' }],
        fetchImpl: fetchStub as typeof fetch,
      }),
    ).rejects.toThrow('Invalid Discord channel ID');

    const rateLimited = async () => makeResponse({ message: 'rate limited' }, 429);
    let errMessage = '';
    try {
      await syncChannelNames({
        token: 'super-secret-bot-token',
        targets: [{ channelId: '1581876817206181972', name: '⭐・Stars: 235' }],
        fetchImpl: rateLimited as typeof fetch,
      });
    } catch (err) {
      errMessage = err instanceof Error ? err.message : String(err);
    }
    expect(errMessage).toContain('HTTP 429');
    expect(errMessage).not.toContain('super-secret-bot-token');
  });

  it.each([false, true])('dry-run only reads GitHub stats with Discord configured: %s', async configured => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      expect(new URL(String(url)).hostname).toBe('api.github.com');
      expect(init?.method ?? 'GET').toBe('GET');
      return mockedGithubStats(String(url));
    });

    try {
      await withExtraContributors(async extraPath => {
        await expect(main({
          argv: ['--dry-run'],
          env: {
            GITHUB_REPOSITORY: 'test-owner/test-repo',
            EXTRA_CONTRIBUTORS_PATH: extraPath,
            ...(configured ? {
              DISCORD_GUILD_ID: '100000000000000001',
              DISCORD_MEMBERS_CHANNEL_ID: '100000000000000002',
              DISCORD_STARS_CHANNEL_ID: '100000000000000003',
            } : {}),
          },
          fetchImpl,
        })).resolves.toBeUndefined();
      });

      expect(fetchImpl).toHaveBeenCalledTimes(4);
      expect(log).toHaveBeenCalledWith(`dry-run: ${configured ? '100000000000000003' : 'stars'} -> ⭐・Stars: 21`);
      expect(log).toHaveBeenCalledWith('dry-run: contributors -> 🧩・Contributors: 1');
      expect(log).toHaveBeenCalledWith('dry-run: openIssues -> 🐛・Open Issues: 3');
      expect(log).toHaveBeenCalledWith('dry-run: Discord member count not fetched; no Discord requests made.');
    } finally {
      log.mockRestore();
    }
  });

  it('rejects an empty configuration before any network requests', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(main({
      env: { DISCORD_STARS_CHANNEL_ID: ' ' },
      fetchImpl,
    })).rejects.toThrow('No Discord channel IDs configured.');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('skips missing IDs and updates the one configured channel', async () => {
    const patches: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.github.com') return mockedGithubStats(String(url));
      expect(parsed.pathname).toBe('/api/v10/channels/100000000000000003');
      if (init?.method === 'PATCH') patches.push(String(init.body));
      return makeResponse({ name: 'old name' });
    });

    await withExtraContributors(async extraPath => {
      await main({
        env: {
          GITHUB_REPOSITORY: 'test-owner/test-repo',
          EXTRA_CONTRIBUTORS_PATH: extraPath,
          DISCORD_BOT_TOKEN: 'mock-only-token',
          DISCORD_STARS_CHANNEL_ID: '100000000000000003',
          DISCORD_CONTRIBUTORS_CHANNEL_ID: '',
          DISCORD_ISSUES_CHANNEL_ID: ' ',
        },
        fetchImpl,
      });
    });
    expect(patches).toEqual([JSON.stringify({ name: '⭐・Stars: 21' })]);
  });

  it('does not PATCH channels after a rate-limited member listing', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async url => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.github.com') return mockedGithubStats(String(url));
      expect(parsed.pathname).toBe('/api/v10/guilds/100000000000000001/members');
      return makeResponse({ retry_after: 600, global: true }, 429);
    });

    await withExtraContributors(async extraPath => {
      await expect(main({
        env: {
          GITHUB_REPOSITORY: 'test-owner/test-repo',
          EXTRA_CONTRIBUTORS_PATH: extraPath,
          DISCORD_BOT_TOKEN: 'mock-only-token',
          DISCORD_GUILD_ID: '100000000000000001',
          DISCORD_MEMBERS_CHANNEL_ID: '100000000000000002',
          DISCORD_STARS_CHANNEL_ID: '100000000000000003',
        },
        fetchImpl,
      })).rejects.toThrow('members failed with HTTP 429');
    });
    expect(fetchImpl.mock.calls.filter(([url]) => new URL(String(url)).hostname === 'discord.com')).toHaveLength(1);
  });

  it.each([
    [{ retry_after: 0.2501 }, {}, 251],
    [{ retry_after: 0.25 }, { 'Retry-After': '0.5' }, 500],
    [null, { 'Retry-After': '5' }, 5000],
  ] satisfies [unknown, Record<string, string>, number][])(
    'honors the short Discord delay and retries exactly once (%j, %j)',
    async (body, headers, expectedWait) => {
      const sequence: string[] = [];
      let patchCount = 0;
      const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
        sequence.push(String(init?.method));
        if (init?.method === 'GET') return makeResponse({ name: 'old' });
        return ++patchCount === 1 ? makeResponse(body, 429, headers) : makeResponse({ name: 'new' });
      });
      const sleep = vi.fn(async (milliseconds: number) => { sequence.push(`sleep:${milliseconds}`); });
      const target = { channelId: '100000000000000003', name: 'new' };

      await expect(syncChannelNames({
        token: 'mock-only-token', targets: [target], fetchImpl, sleep,
      })).resolves.toEqual([{ ...target, status: 'updated' }]);
      expect(sequence).toEqual(['GET', 'PATCH', `sleep:${expectedWait}`, 'PATCH']);
    },
  );

  it('defers a long local limit, skips a repeated ID and syncs another channel', async () => {
    const first = { channelId: '100000000000000003', name: 'first' };
    const second = { channelId: '100000000000000004', name: 'second' };
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === 'GET') return makeResponse({ name: 'old' });
      return String(url).endsWith(first.channelId)
        ? makeResponse({ retry_after: 3, message: 'mock-only-token' }, 429, { 'Retry-After': '600' })
        : makeResponse({ name: 'second' });
    });

    const results = await syncChannelNames({
      token: 'mock-only-token', targets: [first, first, second], fetchImpl, sleep,
    });
    expect(results).toEqual([
      { ...first, status: 'rate-limited', retryAfter: 600 },
      { ...first, status: 'rate-limited', retryAfter: 600 },
      { ...second, status: 'updated' },
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(sleep).not.toHaveBeenCalled();
    expect(JSON.stringify(results)).not.toContain('mock-only-token');
  });

  it('does not retry twice and defers the entire batch on a global 429', async () => {
    let patchCount = 0;
    const first = { channelId: '100000000000000003', name: 'first' };
    const second = { channelId: '100000000000000004', name: 'second' };
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method === 'GET') return makeResponse({ name: 'old' });
      return ++patchCount === 1
        ? makeResponse({ retry_after: 1 }, 429)
        : makeResponse({ retry_after: 2 }, 429, { 'X-RateLimit-Scope': 'global' });
    });

    await expect(syncChannelNames({
      token: 'mock-only-token', targets: [first, second], fetchImpl, sleep,
    })).resolves.toEqual([
      { ...first, status: 'rate-limited', retryAfter: 2 },
      { ...second, status: 'rate-limited', retryAfter: 2 },
    ]);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not retry if the delay is missing or malformed', async () => {
    const target = { channelId: '100000000000000003', name: 'new' };
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn<typeof fetch>(async (_url, init) => init?.method === 'GET'
      ? makeResponse({ name: 'old' })
      : new Response('mock-only-token, not JSON', { status: 429, headers: { 'Retry-After': '-3' } }));

    await expect(syncChannelNames({
      token: 'mock-only-token', targets: [target], fetchImpl, sleep,
    })).resolves.toEqual([{ ...target, status: 'rate-limited', retryAfter: null }]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).not.toHaveBeenCalled();
  });
});
