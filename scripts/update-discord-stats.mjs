import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchContributors, readExtraContributors } from './update-contributors.mjs';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const DISCORD_MEMBERS_PAGE_LIMIT = 1000;
const MAX_MEMBER_PAGES = 100;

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
    });
    if (!res.ok) {
      const hint =
        res.status === 403
          ? ' (ensure Server Members Intent is enabled for this bot in the Discord Developer Portal)'
          : '';
      throw new Error(`Discord GET guild ${guildId} members failed with HTTP ${res.status}${hint}`);
    }
    const page = await res.json();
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

export async function syncChannelNames({ token, targets, fetchImpl = fetch }) {
  const headers = discordHeaders(token);

  const results = [];
  for (const { channelId, name } of targets) {
    if (typeof channelId !== 'string' || !SNOWFLAKE_PATTERN.test(channelId)) {
      throw new Error(`Invalid Discord channel ID: ${String(channelId)}`);
    }
    const url = `https://discord.com/api/v10/channels/${channelId}`;
    const getRes = await fetchImpl(url, { method: 'GET', headers });
    if (!getRes.ok) {
      throw new Error(`Discord GET channel ${channelId} failed with HTTP ${getRes.status}`);
    }
    const current = await getRes.json();
    if (current?.name === name) {
      results.push({ channelId, name, status: 'unchanged' });
      continue;
    }

    const patchRes = await fetchImpl(url, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ name }),
    });
    if (!patchRes.ok) {
      throw new Error(`Discord PATCH channel ${channelId} failed with HTTP ${patchRes.status}`);
    }
    results.push({ channelId, name, status: 'updated' });
  }

  return results;
}

export async function main({ env = process.env, fetchImpl = fetch } = {}) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const repo = env.GITHUB_REPOSITORY || 'SrivarsanK/Glide';
  const githubToken = env.GITHUB_TOKEN || '';
  const sha = env.GITHUB_SHA || '';
  const discordToken = env.DISCORD_BOT_TOKEN || '';
  const guildId = env.DISCORD_GUILD_ID || '';
  const extraPath = env.EXTRA_CONTRIBUTORS_PATH || path.resolve(root, '.github', 'contributors.json');

  const membersChannelId = env.DISCORD_MEMBERS_CHANNEL_ID || '';
  const starsChannelId = env.DISCORD_STARS_CHANNEL_ID || '';
  const contributorsChannelId = env.DISCORD_CONTRIBUTORS_CHANNEL_ID || '';
  const issuesChannelId = env.DISCORD_ISSUES_CHANNEL_ID || '';

  let membersError = null;
  const [stats, members] = await Promise.all([
    fetchRepoStats({
      repo,
      token: githubToken,
      sha,
      extraLogins: readExtraContributors(extraPath),
      fetchImpl,
    }),
    guildId && membersChannelId
      ? fetchGuildMemberCount({ guildId, token: discordToken, fetchImpl }).catch(err => {
          membersError = err instanceof Error ? err : new Error(String(err));
          return undefined;
        })
      : Promise.resolve(undefined),
  ]);
  const names = formatChannelNames({ ...stats, members });

  const targets = [
    ...(membersChannelId && names.members ? [{ channelId: membersChannelId, name: names.members }] : []),
    { channelId: starsChannelId, name: names.stars },
    { channelId: contributorsChannelId, name: names.contributors },
    { channelId: issuesChannelId, name: names.openIssues },
  ];

  const results = await syncChannelNames({
    token: discordToken,
    targets,
    fetchImpl,
  });

  for (const item of results) {
    console.log(`${item.status}: ${item.channelId} -> ${item.name}`);
  }

  if (membersError) {
    throw membersError;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
