import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { fetchContributors, readExtraContributors } from './update-contributors.mjs';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const DISCORD_MEMBERS_PAGE_LIMIT = 1000;
const MAX_MEMBER_PAGES = 100;
const MAX_CHANNEL_RETRY_SECONDS = 5;

function githubHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'glide-discord-stats-updater',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (typeof token === 'string' && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

function discordHeaders(token) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('Missing DISCORD_BOT_TOKEN.');
  }
  return {
    Authorization: `Bot ${token.trim()}`,
    'Content-Type': 'application/json',
    'User-Agent': 'DiscordBot (https://github.com/SrivarsanK/Glide, 1.0.0)',
  };
}

export async function fetchRepoStats({ repo, token = '', sha = '', extraLogins = [], fetchImpl = fetch }) {
  if (typeof repo !== 'string' || !REPO_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug: ${String(repo)}`);
  }

  const headers = githubHeaders(token);
  const issueQuery = encodeURIComponent(`repo:${repo} type:issue state:open`);

  const [repoRes, issuesRes, contributors] = await Promise.all([
    fetchImpl(`https://api.github.com/repos/${repo}`, { headers }),
    fetchImpl(`https://api.github.com/search/issues?q=${issueQuery}&per_page=1`, { headers }),
    fetchContributors({ repo, token, sha, extraLogins, fetchImpl }),
  ]);

  if (!repoRes.ok) {
    throw new Error(`GitHub repo API failed with HTTP ${repoRes.status}`);
  }
  if (!issuesRes.ok) {
    throw new Error(`GitHub issues search API failed with HTTP ${issuesRes.status}`);
  }

  const repoData = await repoRes.json();
  const issuesData = await issuesRes.json();

  const stars = Number(repoData?.stargazers_count);
  const openIssues = Number(issuesData?.total_count);
  if (!Number.isInteger(stars) || stars < 0) {
    throw new Error(`Invalid stargazers_count from GitHub API: ${String(repoData?.stargazers_count)}`);
  }
  if (!Number.isInteger(openIssues) || openIssues < 0) {
    throw new Error(`Invalid open issues total_count from GitHub API: ${String(issuesData?.total_count)}`);
  }

  return {
    stars,
    contributors: contributors.length,
    openIssues,
  };
}

export function isHumanDiscordMember(member) {
  const user = member?.user;
  if (!user || typeof user !== 'object') return false;
  if (typeof user.id !== 'string' || !SNOWFLAKE_PATTERN.test(user.id)) return false;
  return !user.bot && !user.system;
}

export async function fetchGuildMemberCount({ guildId, token, fetchImpl = fetch }) {
  if (typeof guildId !== 'string' || !SNOWFLAKE_PATTERN.test(guildId)) {
    throw new Error(`Invalid Discord guild ID: ${String(guildId)}`);
  }
  const headers = discordHeaders(token);
  const humanIds = new Set();
  let after = '';

  for (let pageIndex = 0; pageIndex < MAX_MEMBER_PAGES; pageIndex += 1) {
    const query = after
      ? `limit=${DISCORD_MEMBERS_PAGE_LIMIT}&after=${after}`
      : `limit=${DISCORD_MEMBERS_PAGE_LIMIT}`;
    const res = await fetchImpl(`https://discord.com/api/v10/guilds/${guildId}/members?${query}`, {
      method: 'GET',
      headers,
    }).catch(() => {
      throw new Error(`Discord GET guild ${guildId} members request failed`);
    });
    if (!res.ok) {
      const hint =
        res.status === 403
          ? ' (ensure Server Members Intent is enabled for this bot in the Discord Developer Portal)'
          : '';
      const error = new Error(`Discord GET guild ${guildId} members failed with HTTP ${res.status}${hint}`);
      error.status = res.status;
      throw error;
    }
    const page = await res.json().catch(() => null);
    if (!Array.isArray(page)) {
      throw new Error(`Invalid members payload from Discord API for guild ${guildId}`);
    }

    for (const member of page) {
      if (isHumanDiscordMember(member)) {
        humanIds.add(member.user.id);
      }
    }

    if (page.length < DISCORD_MEMBERS_PAGE_LIMIT) {
      return humanIds.size;
    }

    const lastId = page[page.length - 1]?.user?.id;
    if (typeof lastId !== 'string' || !SNOWFLAKE_PATTERN.test(lastId)) {
      throw new Error(`Invalid pagination cursor from Discord members API for guild ${guildId}`);
    }
    if (after && BigInt(lastId) <= BigInt(after)) {
      throw new Error(`Non-advancing pagination cursor from Discord members API for guild ${guildId}`);
    }
    after = lastId;
  }

  throw new Error(`Exceeded maximum Discord member pagination limit (${MAX_MEMBER_PAGES} pages) for guild ${guildId}`);
}

export function formatChannelNames({ members, stars, contributors, openIssues }) {
  const formatted = {
    stars: `⭐・Stars: ${stars}`,
    contributors: `🧩・Contributors: ${contributors}`,
    openIssues: `🐛・Open Issues: ${openIssues}`,
  };
  if (Number.isInteger(members) && members >= 0) {
    formatted.members = `👥・Members: ${members}`;
  }
  return formatted;
}

function parseRetrySeconds(value) {
  if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
    value = Number(value);
  }
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

async function readRateLimit(response) {
  // Discord uses seconds (sometimes fractional). Retry-After can also be an HTTP date.
  const body = await response.json().catch(() => null);
  const header = response.headers.get('Retry-After');
  let headerDelay = parseRetrySeconds(header);
  if (headerDelay === null && header && /^[A-Za-z]{3}, /.test(header)) {
    const timestamp = Date.parse(header);
    if (Number.isFinite(timestamp)) headerDelay = Math.max(0, (timestamp - Date.now()) / 1000);
  }
  const bodyDelay = parseRetrySeconds(body?.retry_after);
  const delays = [headerDelay, bodyDelay].filter(value => value !== null);
  return {
    retryAfter: delays.length ? Math.max(...delays) : null,
    global:
      body?.global === true ||
      response.headers.get('X-RateLimit-Global') === 'true' ||
      response.headers.get('X-RateLimit-Scope') === 'global',
  };
}

export async function syncChannelNames({ token, targets, fetchImpl = fetch, sleep = delay }) {
  const headers = discordHeaders(token);
  const results = [];
  const deferred = new Map();
  let globalLimit = null;

  for (const { channelId, name } of targets) {
    if (typeof channelId !== 'string' || !SNOWFLAKE_PATTERN.test(channelId)) {
      throw new Error('Invalid Discord channel ID; expected a 17–20 digit snowflake.');
    }
    const previousLimit = globalLimit ?? deferred.get(channelId);
    if (previousLimit) {
      results.push({ channelId, name, status: 'rate-limited', retryAfter: previousLimit.retryAfter });
      continue;
    }

    const url = `https://discord.com/api/v10/channels/${channelId}`;
    const request = async (method, body) => {
      try {
        return await fetchImpl(url, { method, headers, ...(body === undefined ? {} : { body }) });
      } catch {
        throw new Error(`Discord ${method} channel ${channelId} request failed`);
      }
    };
    const getRes = await request('GET');
    if (!getRes.ok) {
      throw new Error(`Discord GET channel ${channelId} failed with HTTP ${getRes.status}`);
    }
    const current = await getRes.json().catch(() => {
      throw new Error(`Invalid channel payload from Discord API for channel ${channelId}`);
    });
    if (current?.name === name) {
      results.push({ channelId, name, status: 'unchanged' });
      continue;
    }

    const body = JSON.stringify({ name });
    let patchRes = await request('PATCH', body);
    if (patchRes.status === 429) {
      let limit = await readRateLimit(patchRes);
      if (limit.retryAfter !== null && limit.retryAfter <= MAX_CHANNEL_RETRY_SECONDS) {
        await sleep(Math.ceil(limit.retryAfter * 1000));
        patchRes = await request('PATCH', body);
        limit = patchRes.status === 429 ? await readRateLimit(patchRes) : null;
      }
      if (limit) {
        if (limit.global) globalLimit = limit;
        deferred.set(channelId, limit);
        results.push({ channelId, name, status: 'rate-limited', retryAfter: limit.retryAfter });
        continue;
      }
    }
    if (!patchRes.ok) {
      throw new Error(`Discord PATCH channel ${channelId} failed with HTTP ${patchRes.status}`);
    }
    results.push({ channelId, name, status: 'updated' });
  }

  return results;
}

export async function main({ env = process.env, fetchImpl = fetch, argv = [] } = {}) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const repo = env.GITHUB_REPOSITORY || 'SrivarsanK/Glide';
  const githubToken = env.GITHUB_TOKEN || '';
  const sha = env.GITHUB_SHA || '';
  const discordToken = env.DISCORD_BOT_TOKEN || '';
  const guildId = env.DISCORD_GUILD_ID || '';
  const extraPath = env.EXTRA_CONTRIBUTORS_PATH || path.resolve(root, '.github', 'contributors.json');

  const dryRun = argv.includes('--dry-run');
  const channels = {
    members: (env.DISCORD_MEMBERS_CHANNEL_ID || '').trim(),
    stars: (env.DISCORD_STARS_CHANNEL_ID || '').trim(),
    contributors: (env.DISCORD_CONTRIBUTORS_CHANNEL_ID || '').trim(),
    openIssues: (env.DISCORD_ISSUES_CHANNEL_ID || '').trim(),
  };
  if (!dryRun && !Object.values(channels).some(Boolean)) {
    throw new Error('No Discord channel IDs configured. Set a DISCORD_*_CHANNEL_ID or use --dry-run.');
  }

  let membersError = !dryRun && channels.members && !guildId
    ? new Error('Missing DISCORD_GUILD_ID for the configured Discord members channel.')
    : null;
  const [stats, members] = await Promise.all([
    fetchRepoStats({
      repo,
      token: githubToken,
      sha,
      extraLogins: readExtraContributors(extraPath),
      fetchImpl,
    }),
    !dryRun && guildId && channels.members
      ? fetchGuildMemberCount({ guildId, token: discordToken, fetchImpl }).catch(err => {
          membersError = err;
          return undefined;
        })
      : Promise.resolve(undefined),
  ]);
  const names = formatChannelNames({ ...stats, members });

  if (dryRun) {
    for (const [key, name] of Object.entries(names)) {
      console.log(`dry-run: ${SNOWFLAKE_PATTERN.test(channels[key]) ? channels[key] : key} -> ${name}`);
    }
    console.log('dry-run: Discord member count not fetched; no Discord requests made.');
    return;
  }

  // A throttle while listing members can be global. Leave writes for a future run.
  if (membersError?.status === 429) throw membersError;

  const targets = Object.entries(channels)
    .filter(([key, channelId]) => channelId && names[key])
    .map(([key, channelId]) => ({ channelId, name: names[key] }));
  const results = targets.length
    ? await syncChannelNames({ token: discordToken, targets, fetchImpl })
    : [];

  for (const item of results) {
    const retry = item.retryAfter == null ? '' : ` (retry after ${item.retryAfter}s)`;
    console.log(`${item.status}: ${item.channelId} -> ${item.name}${retry}`);
  }

  if (membersError) {
    throw membersError;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main({ argv: process.argv.slice(2) });
}
