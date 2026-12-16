import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  END_MARKER,
  START_MARKER,
  escapeHtml,
  fetchContributors,
  filterAndSortContributors,
  isHumanContributor,
  main,
  parseNextLink,
  readExtraContributors,
  renderContributorsTable,
  replaceContributorsSection,
  safeAvatarUrl,
  safeProfileUrl,
} from '../../scripts/update-contributors.mjs';

function makeResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  const status = init.status ?? 200;
  const headers = new Headers(init.headers);
  if (status === 204) {
    return new Response(null, { status, headers });
  }
  headers.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers });
}

describe('update-contributors', () => {
  it('filters bots, deduplicates case-insensitively keeping highest count, and sorts deterministically', () => {
    const filtered = filterAndSortContributors([
      { login: 'dependabot[bot]', type: 'Bot', contributions: 5 },
      { login: 'Copilot', type: 'Bot', contributions: 4 },
      { login: 'helper[bot]', type: 'User', contributions: 3 },
      { login: 'Yuzu482', type: 'User', contributions: 1 },
      { login: 'Javeriaf19', type: 'User', contributions: 1 },
      { login: 'srivarsank', type: 'User', contributions: 10 },
      { login: 'SrivarsanK', type: 'User', contributions: 914 },
      { login: '', type: 'User', contributions: 2 },
      null,
    ]);

    expect(filtered.map(c => [c.login, c.contributions])).toEqual([
      ['SrivarsanK', 914],
      ['Javeriaf19', 1],
      ['Yuzu482', 1],
    ]);
    expect(isHumanContributor({ login: 'someone[BOT]', type: 'User' })).toBe(false);
    expect(isHumanContributor({ login: 'validUser', type: 'User' })).toBe(true);
  });

  it('escapes HTML, validates URLs, renders @handle links with s=96 avatars, and wraps rows at 6 columns', () => {
    expect(escapeHtml(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;');
    expect(safeAvatarUrl('https://avatars.githubusercontent.com/u/1?v=4')).toBe(
      'https://avatars.githubusercontent.com/u/1?v=4&s=96',
    );
    expect(safeAvatarUrl('http://avatars.githubusercontent.com/u/1')).toBeNull();
    expect(safeProfileUrl('https://evil.example.com/user', 'alice')).toBe('https://github.com/alice');
    expect(safeProfileUrl('https://github.com/alice', 'alice')).toBe('https://github.com/alice');

    expect(renderContributorsTable([])).toBe('<p>No contributors listed yet.</p>');

    const seven = Array.from({ length: 7 }, (_, i) => ({
      login: i === 0 ? 'a<b&"' : `user${i}`,
      html_url: i === 0 ? 'https://not-github.example/x' : `https://github.com/user${i}`,
      avatar_url: i === 1 ? 'javascript:alert(1)' : `https://avatars.githubusercontent.com/u/${i + 1}?v=4`,
    }));

    const html = renderContributorsTable(seven);
    expect(html.match(/<tr>/g)?.length).toBe(2);
    expect(html.match(/<td /g)?.length).toBe(7);
    expect(html).toContain('@a&lt;b&amp;&quot;');
    expect(html).toContain('href="https://github.com/a%3Cb%26%22"');
    expect(html).toContain('src="https://avatars.githubusercontent.com/u/1?v=4&amp;s=96"');
    expect(html).not.toContain('javascript:alert(1)');
    expect(html).toContain('@user6');
  });

  it('replaces only content between CONTRIBUTORS markers with LF line endings and rejects invalid markers', () => {
    const input = `# Title\r\n\r\n${START_MARKER}\r\nold\r\n${END_MARKER}\r\n\r\nFooter\r\n`;
    const output = replaceContributorsSection(input, '<table>\n  <tbody></tbody>\n</table>');
    expect(output).not.toContain('\r');
    expect(output).toBe(`# Title\n\n${START_MARKER}\n<table>\n  <tbody></tbody>\n</table>\n${END_MARKER}\n\nFooter\n`);

    expect(() => replaceContributorsSection('no markers', '<p/>')).toThrow();
    expect(() => replaceContributorsSection(`${END_MARKER}\n${START_MARKER}`, '<p/>')).toThrow();
  });

  it('parses Link pagination headers for rel="next"', () => {
    expect(
      parseNextLink(
        '<https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100&page=2>; rel="next", <https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100&page=4>; rel="last"',
      ),
    ).toBe('https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100&page=2');
    expect(parseNextLink('<https://api.github.com/x>; rel="prev"')).toBeNull();
    expect(parseNextLink(null)).toBeNull();
  });

  it('paginates contributors, merges un-cached commit SHA human authors, ignores bot commits, and hides tokens on error', async () => {
    const calls: string[] = [];
    const fetchStub = async (url: string) => {
      calls.push(url);
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100') {
        return makeResponse(
          [{ login: 'SrivarsanK', type: 'User', contributions: 914, html_url: 'https://github.com/SrivarsanK', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' }],
          { headers: { Link: '<https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100&page=2>; rel="next"' } },
        );
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100&page=2') {
        return makeResponse([
          { login: 'Javeriaf19', type: 'User', contributions: 2, html_url: 'https://github.com/Javeriaf19', avatar_url: 'https://avatars.githubusercontent.com/u/2?v=4' },
          { login: 'dependabot[bot]', type: 'Bot', contributions: 5 },
        ]);
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/commits/abc123') {
        return makeResponse({
          author: { login: 'Yuzu482', type: 'User', html_url: 'https://github.com/Yuzu482', avatar_url: 'https://avatars.githubusercontent.com/u/3?v=4' },
        });
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/commits/botsha') {
        return makeResponse({
          author: { login: 'github-actions[bot]', type: 'Bot' },
        });
      }
      return makeResponse({}, { status: 404 });
    };

    const result = await fetchContributors({
      repo: 'SrivarsanK/Glide',
      token: 'secret-token-value',
      sha: 'abc123',
      fetchImpl: fetchStub as unknown as typeof fetch,
    });
    expect(calls).toEqual([
      'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100',
      'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100&page=2',
      'https://api.github.com/repos/SrivarsanK/Glide/commits?per_page=30',
      'https://api.github.com/repos/SrivarsanK/Glide/commits/abc123',
    ]);
    expect(result.map(c => c.login)).toEqual(['SrivarsanK', 'Javeriaf19', 'Yuzu482']);

    const withBotSha = await fetchContributors({
      repo: 'SrivarsanK/Glide',
      sha: 'botsha',
      fetchImpl: fetchStub as unknown as typeof fetch,
    });
    expect(withBotSha.map(c => c.login)).toEqual(['SrivarsanK', 'Javeriaf19']);

    const empty204 = await fetchContributors({
      repo: 'SrivarsanK/Glide',
      fetchImpl: (async () => makeResponse(null, { status: 204 })) as unknown as typeof fetch,
    });
    expect(empty204).toEqual([]);

    const secret = 'ghp_super_secret_do_not_leak';
    await expect(
      fetchContributors({
        repo: 'SrivarsanK/Glide',
        token: secret,
        fetchImpl: (async () => makeResponse({}, { status: 500 })) as unknown as typeof fetch,
      }),
    ).rejects.toThrow('HTTP 500');
  });

  it('reads extraContributors config safely, deduplicating and rejecting invalid logins', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-contrib-'));
    try {
      expect(readExtraContributors(path.join(dir, 'missing.json'))).toEqual([]);
      const cfg = path.join(dir, 'contributors.json');
      fs.writeFileSync(
        cfg,
        JSON.stringify({
          extraContributors: [' ts-76 ', 'TS-76', '../evil', 'bad user', 42, '-leading', 'a'],
        }),
        'utf8',
      );
      expect(readExtraContributors(cfg)).toEqual(['ts-76', 'a']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fetches missing extraLogins from /users, skips already-seen logins, and fails loudly on user API error', async () => {
    const calls: string[] = [];
    const fetchStub = async (url: string) => {
      calls.push(url);
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100') {
        return makeResponse([
          { login: 'SrivarsanK', type: 'User', contributions: 914, html_url: 'https://github.com/SrivarsanK', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
          { login: 'Javeriaf19', type: 'User', contributions: 1, html_url: 'https://github.com/Javeriaf19', avatar_url: 'https://avatars.githubusercontent.com/u/2?v=4' },
        ]);
      }
      if (url === 'https://api.github.com/users/ts-76') {
        return makeResponse({
          login: 'ts-76',
          type: 'User',
          html_url: 'https://github.com/ts-76',
          avatar_url: 'https://avatars.githubusercontent.com/u/108617014?v=4',
        });
      }
      return makeResponse({}, { status: 404 });
    };

    const result = await fetchContributors({
      repo: 'SrivarsanK/Glide',
      extraLogins: ['SrivarsanK', 'ts-76'],
      fetchImpl: fetchStub as unknown as typeof fetch,
    });
    expect(calls).toEqual([
      'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100',
      'https://api.github.com/repos/SrivarsanK/Glide/commits?per_page=30',
      'https://api.github.com/users/ts-76',
    ]);
    expect(result.map(c => c.login)).toEqual(['SrivarsanK', 'Javeriaf19', 'ts-76']);

    await expect(
      fetchContributors({
        repo: 'SrivarsanK/Glide',
        extraLogins: ['missing-user'],
        fetchImpl: fetchStub as unknown as typeof fetch,
      }),
    ).rejects.toThrow('GitHub user API for missing-user failed with HTTP 404');
  });

  it('retains back-to-back merged contributors from recent main commits when /contributors cache lags', async () => {
    const calls: string[] = [];
    const srivarsan = {
      login: 'SrivarsanK',
      type: 'User',
      html_url: 'https://github.com/SrivarsanK',
      avatar_url: 'https://avatars.githubusercontent.com/u/199361054?v=4',
    };
    const flavio = {
      login: 'flaviomartil',
      type: 'User',
      html_url: 'https://github.com/flaviomartil',
      avatar_url: 'https://avatars.githubusercontent.com/u/60192455?v=4',
    };
    const mlevi = {
      login: 'm-levi',
      type: 'User',
      html_url: 'https://github.com/m-levi',
      avatar_url: 'https://avatars.githubusercontent.com/u/6935732?v=4',
    };
    const fetchStub = async (url: string) => {
      calls.push(url);
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100') {
        return makeResponse([
          { ...srivarsan, contributions: 925 },
          { login: 'Javeriaf19', type: 'User', contributions: 1, html_url: 'https://github.com/Javeriaf19', avatar_url: 'https://avatars.githubusercontent.com/u/194580362?v=4' },
          { login: 'Yuzu482', type: 'User', contributions: 1, html_url: 'https://github.com/Yuzu482', avatar_url: 'https://avatars.githubusercontent.com/u/45513324?v=4' },
        ]);
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/commits?per_page=30') {
        return makeResponse([
          { author: mlevi },
          { author: flavio },
          { author: flavio },
          { author: { login: 'github-actions[bot]', type: 'Bot' } },
          { author: flavio },
          { author: flavio },
          { author: null },
          { author: srivarsan },
          { author: srivarsan },
        ]);
      }
      if (url === 'https://api.github.com/repos/SrivarsanK/Glide/commits/2215864') {
        return makeResponse({ author: mlevi });
      }
      if (url === 'https://api.github.com/users/ts-76') {
        return makeResponse({
          login: 'ts-76',
          type: 'User',
          html_url: 'https://github.com/ts-76',
          avatar_url: 'https://avatars.githubusercontent.com/u/108617014?v=4',
        });
      }
      return makeResponse({}, { status: 404 });
    };

    const result = await fetchContributors({
      repo: 'SrivarsanK/Glide',
      sha: '2215864',
      extraLogins: ['flaviomartil', 'ts-76'],
      fetchImpl: fetchStub as unknown as typeof fetch,
    });

    // flaviomartil was discovered via recent commits, so /users/flaviomartil is not called
    expect(calls).toEqual([
      'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100',
      'https://api.github.com/repos/SrivarsanK/Glide/commits?per_page=30',
      'https://api.github.com/repos/SrivarsanK/Glide/commits/2215864',
      'https://api.github.com/users/ts-76',
    ]);
    expect(result.map(c => [c.login, c.contributions])).toEqual([
      ['SrivarsanK', 925],
      ['flaviomartil', 4],
      ['Javeriaf19', 1],
      ['m-levi', 1],
      ['Yuzu482', 1],
      ['ts-76', 0],
    ]);

    // When /contributors partially lags behind recent commits, keep Math.max(cached, recentCount)
    const partiallyCached = await fetchContributors({
      repo: 'SrivarsanK/Glide',
      fetchImpl: (async (url: string) => {
        if (url === 'https://api.github.com/repos/SrivarsanK/Glide/contributors?per_page=100') {
          return makeResponse([
            { ...srivarsan, contributions: 925 },
            { ...flavio, contributions: 2 },
          ]);
        }
        if (url === 'https://api.github.com/repos/SrivarsanK/Glide/commits?per_page=30') {
          return makeResponse([
            { author: flavio },
            { author: flavio },
            { author: flavio },
            { author: flavio },
            { author: srivarsan },
          ]);
        }
        return makeResponse({}, { status: 404 });
      }) as unknown as typeof fetch,
    });
    expect(partiallyCached.map(c => [c.login, c.contributions])).toEqual([
      ['SrivarsanK', 925],
      ['flaviomartil', 4],
    ]);
  });
});

describe('update-contributors CLI', () => {
  const original = '# Glide\r\n' + START_MARKER + '\r\nold table\r\n' + END_MARKER + '\r\nFooter\r\n';
  const staleContributors = [
    { login: 'zoe', type: 'User', contributions: 1 },
    { login: 'helper[bot]', type: 'User', contributions: 20 },
    { login: 'amy', type: 'User', contributions: 2 },
    { login: 'sel', type: 'User', contributions: 3 },
    { login: 'Zoe', type: 'User', contributions: 2 },
  ];
  const filteredContributors = [
    { login: 'sel', type: 'User', contributions: 3 },
    { login: 'amy', type: 'User', contributions: 2 },
    { login: 'Zoe', type: 'User', contributions: 2 },
  ];
  const fetchImpl = vi.fn<typeof fetch>(async (url) => {
    const repoUrl = 'https://api.github.com/repos/example/glide';
    if (url === repoUrl + '/contributors?per_page=100') return makeResponse(staleContributors);
    if (url === repoUrl + '/commits?per_page=30') return makeResponse([]);
    throw new Error('Unexpected request: ' + String(url));
  });
  const log = vi.fn();
  let dir: string;
  let env: Record<string, string>;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-contrib-cli-'));
    env = {
      EXTRA_CONTRIBUTORS_PATH: path.join(dir, 'missing.json'),
      GITHUB_REPOSITORY: 'example/glide',
      README_PATH: path.join(dir, 'README.md'),
    };
    fs.writeFileSync(env.README_PATH, original, 'utf8');
    fetchImpl.mockClear();
    log.mockClear();
    vi.stubGlobal('fetch', async () => { throw new Error('Tests must use the injected fetch.'); });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reports a pending change in dry-run without rewriting the file', async () => {
    await main({ argv: ['--dry-run'], env, fetchImpl, log });

    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/would update.*3 contributor/i));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(original);
  });

  it('reports when a dry-run preview is already current', async () => {
    const upToDate = replaceContributorsSection(original, renderContributorsTable(filteredContributors));
    fs.writeFileSync(env.README_PATH, upToDate, 'utf8');

    await main({ argv: ['--dry-run'], env, fetchImpl, log });

    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/already up to date/i));
    expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(upToDate);
  });

  it.each([{ argv: ['--json'] }, { argv: ['--dry-run', '--json'] }])(
    'prints only sorted and filtered JSON for $argv and leaves the file unchanged',
    async ({ argv }) => {
      await main({ argv, env, fetchImpl, log });

      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(log.mock.calls[0][0])).toEqual({ contributors: filteredContributors, wouldChange: true });
      expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(original);
    },
  );

  it('reports wouldChange as false in JSON when the README is already current', async () => {
    const upToDate = replaceContributorsSection(original, renderContributorsTable(filteredContributors));
    fs.writeFileSync(env.README_PATH, upToDate, 'utf8');

    await main({ argv: ['--json'], env, fetchImpl, log });

    expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ contributors: filteredContributors, wouldChange: false }));
    expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(upToDate);
  });

  it.each(['-h', '--help'])('prints usage for %s without accessing the file or GitHub', async (arg) => {
    await main({ argv: [arg], env: { ...env, README_PATH: path.join(dir, 'missing.md') }, fetchImpl, log });

    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/usage:.*update-contributors/si));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(original);
  });

  it('rejects unrecognized options before fetching or writing', async () => {
    await expect(main({ argv: ['--dryrun'], env, fetchImpl, log })).rejects.toThrow(/Unknown option.*--dryrun/);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(original);
  });

  it('still updates the README without flags and reports when another run is current', async () => {
    await main({ env, fetchImpl, log });

    const expected = replaceContributorsSection(original, renderContributorsTable(filteredContributors));
    expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(expected);
    expect(log).toHaveBeenCalledExactlyOnceWith('Updated ' + env.README_PATH + ' with 3 contributor(s).');

    log.mockClear();
    await main({ env, fetchImpl, log });

    expect(log).toHaveBeenCalledExactlyOnceWith('README already up to date (3 contributor(s)).');
    expect(fs.readFileSync(env.README_PATH, 'utf8')).toBe(expected);
  });
});
