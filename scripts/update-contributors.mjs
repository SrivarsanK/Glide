import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const START_MARKER = '<!-- CONTRIBUTORS:START -->';
export const END_MARKER = '<!-- CONTRIBUTORS:END -->';
export const COLUMNS = 6;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const USERNAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => HTML_ESCAPE_MAP[ch]);
}

export function safeAvatarUrl(rawUrl, size = 96) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    parsed.searchParams.set('s', String(size));
    return parsed.toString();
  } catch {
    return null;
  }
}

export function safeProfileUrl(rawUrl, login) {
  const fallback = `https://github.com/${encodeURIComponent(login)}`;
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return fallback;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return fallback;
    if (parsed.hostname !== 'github.com' && parsed.hostname !== 'www.github.com') return fallback;
    return parsed.toString();
  } catch {
    return fallback;
  }
}

export function isHumanContributor(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.type !== 'User') return false;
  if (typeof entry.login !== 'string' || !entry.login.trim()) return false;
  return !/\[bot\]$/i.test(entry.login.trim());
}

export function filterAndSortContributors(entries) {
  const byLogin = new Map();
  for (const entry of entries ?? []) {
    if (!isHumanContributor(entry)) continue;
    const login = entry.login.trim();
    const key = login.toLowerCase();
    const contributions = Number.isFinite(Number(entry.contributions)) ? Number(entry.contributions) : 0;
    const existing = byLogin.get(key);
    if (!existing || contributions > existing.contributions) {
      byLogin.set(key, {
        ...entry,
        login,
        contributions,
      });
    }
  }
  return [...byLogin.values()].sort((a, b) => {
    if (b.contributions !== a.contributions) return b.contributions - a.contributions;
    return a.login.toLowerCase().localeCompare(b.login.toLowerCase());
  });
}

export function renderContributorsTable(contributors, columns = COLUMNS) {
  if (!Array.isArray(contributors) || contributors.length === 0) {
    return '<p>No contributors listed yet.</p>';
  }
  const perRow = Number.isInteger(columns) && columns > 0 ? columns : COLUMNS;
  const rows = [];
  for (let i = 0; i < contributors.length; i += perRow) {
    const slice = contributors.slice(i, i + perRow);
    const cells = slice.map(contributor => {
      const login = escapeHtml(contributor.login);
      const profileUrl = escapeHtml(safeProfileUrl(contributor.html_url, contributor.login));
      const avatarUrl = safeAvatarUrl(contributor.avatar_url);
      const avatarTag = avatarUrl
        ? `          <img src="${escapeHtml(avatarUrl)}" width="64" height="64" alt="@${login}"><br>\n`
        : '';
      return [
        '      <td align="center" valign="top" width="140">',
        `        <a href="${profileUrl}">`,
        `${avatarTag}          <sub><b>@${login}</b></sub>`,
        '        </a>',
        '      </td>',
      ].join('\n');
    });
    rows.push(['    <tr>', ...cells, '    </tr>'].join('\n'));
  }
  return ['<table>', '  <tbody>', ...rows, '  </tbody>', '</table>'].join('\n');
}

export function replaceContributorsSection(markdown, renderedHtml) {
  const normalized = String(markdown).replace(/\r\n/g, '\n');
  const startIdx = normalized.indexOf(START_MARKER);
  const endIdx = normalized.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error(`Missing ${START_MARKER} or ${END_MARKER} markers in README.`);
  }
  if (endIdx < startIdx) {
    throw new Error(`${END_MARKER} appears before ${START_MARKER} in README.`);
  }
  const before = normalized.slice(0, startIdx + START_MARKER.length);
  const after = normalized.slice(endIdx);
  return `${before}\n${renderedHtml.replace(/\r\n/g, '\n')}\n${after}`;
}

export function parseNextLink(linkHeader) {
  if (typeof linkHeader !== 'string' || !linkHeader.trim()) return null;
  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*(.+)$/);
    if (!match) continue;
    const url = match[1];
    const params = match[2];
    if (/\brel\s*=\s*"next"/i.test(params) || /\brel\s*=\s*next\b/i.test(params)) {
      return url;
    }
  }
  return null;
}

export function readExtraContributors(configPath) {
  if (!fs.existsSync(configPath)) return [];
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const raw = Array.isArray(parsed?.extraContributors) ? parsed.extraContributors : [];
  const seen = new Set();
  const logins = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const login = item.trim();
    if (!USERNAME_PATTERN.test(login)) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    logins.push(login);
  }
  return logins;
}

export async function fetchContributors({ repo, token = '', sha = '', extraLogins = [], fetchImpl = fetch }) {
  if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug: ${String(repo)}`);
  }
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'glide-contributors-updater',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (typeof token === 'string' && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }

  const all = [];
  let nextUrl = `https://api.github.com/repos/${repo}/contributors?per_page=100`;
  while (nextUrl) {
    const res = await fetchImpl(nextUrl, { headers });
    if (res.status === 204) {
      nextUrl = null;
      continue;
    }
    if (!res.ok) {
      throw new Error(`GitHub contributors API failed with HTTP ${res.status}`);
    }
    const page = await res.json();
    if (Array.isArray(page)) {
      all.push(...page);
    }
    nextUrl = parseNextLink(res.headers.get('link'));
  }

  // Merge recent default-branch commit authors so back-to-back merges are never dropped
  // while GitHub's /contributors cache lags behind.
  const recentCommitsUrl = `https://api.github.com/repos/${repo}/commits?per_page=30`;
  const recentCommitsRes = await fetchImpl(recentCommitsUrl, { headers });
  if (recentCommitsRes?.ok && recentCommitsRes.status !== 204) {
    const recentCommits = await recentCommitsRes.json();
    if (Array.isArray(recentCommits)) {
      const recentByLogin = new Map();
      for (const commit of recentCommits) {
        const author = commit?.author;
        if (!isHumanContributor(author)) continue;
        const key = author.login.trim().toLowerCase();
        const existing = recentByLogin.get(key);
        if (existing) {
          existing.contributions += 1;
        } else {
          recentByLogin.set(key, { ...author, contributions: 1 });
        }
      }
      all.push(...recentByLogin.values());
    }
  }

  // Also merge the triggering commit author in case it is not yet reflected in recent commits.
  if (typeof sha === 'string' && sha.trim()) {
    const commitUrl = `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(sha.trim())}`;
    const commitRes = await fetchImpl(commitUrl, { headers });
    if (commitRes?.ok && commitRes.status !== 204) {
      const commit = await commitRes.json();
      if (isHumanContributor(commit?.author)) {
        all.push({ ...commit.author, contributions: 1 });
      }
    }
  }

  const seenLogins = new Set(
    all.filter(isHumanContributor).map(entry => entry.login.trim().toLowerCase()),
  );
  for (const rawLogin of extraLogins ?? []) {
    if (typeof rawLogin !== 'string') continue;
    const login = rawLogin.trim();
    if (!USERNAME_PATTERN.test(login)) continue;
    const key = login.toLowerCase();
    if (seenLogins.has(key)) continue;
    const userUrl = `https://api.github.com/users/${encodeURIComponent(login)}`;
    const userRes = await fetchImpl(userUrl, { headers });
    if (!userRes.ok) {
      throw new Error(`GitHub user API for ${login} failed with HTTP ${userRes.status}`);
    }
    const user = await userRes.json();
    if (isHumanContributor(user)) {
      all.push({ ...user, contributions: 0 });
      seenLogins.add(key);
    }
  }

  return filterAndSortContributors(all);
}

const USAGE = `Usage: node scripts/update-contributors.mjs [--dry-run] [--json]

  --dry-run   Report whether README.md would change without writing it.
  --json      Print contributors and wouldChange as JSON without writing.
  -h, --help  Show this help without fetching or writing.`;

export async function main({ argv = [], env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const { values } = parseArgs({
    args: argv,
    options: {
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    log(USAGE);
    return;
  }

  const root = fileURLToPath(new URL('../', import.meta.url));
  const repo = env.GITHUB_REPOSITORY || 'SrivarsanK/Glide';
  const token = env.GITHUB_TOKEN || '';
  const sha = env.GITHUB_SHA || '';
  const readmePath = env.README_PATH || path.resolve(root, 'README.md');
  const extraPath = env.EXTRA_CONTRIBUTORS_PATH || path.resolve(root, '.github', 'contributors.json');

  const contributors = await fetchContributors({
    repo,
    token,
    sha,
    extraLogins: readExtraContributors(extraPath),
    fetchImpl,
  });
  const rendered = renderContributorsTable(contributors);
  const current = fs.readFileSync(readmePath, 'utf8');
  const updated = replaceContributorsSection(current, rendered);

  const wouldChange = updated !== current;
  if (values.json) {
    log(JSON.stringify({ contributors, wouldChange }));
    return;
  }
  if (values['dry-run']) {
    log(wouldChange
      ? `dry-run: Would update ${readmePath} with ${contributors.length} contributor(s).`
      : `dry-run: README already up to date (${contributors.length} contributor(s)).`);
    return;
  }

  if (wouldChange) {
    fs.writeFileSync(readmePath, updated, 'utf8');
    log(`Updated ${readmePath} with ${contributors.length} contributor(s).`);
  } else {
    log(`README already up to date (${contributors.length} contributor(s)).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main({ argv: process.argv.slice(2) });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
