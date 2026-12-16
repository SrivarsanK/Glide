#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const DEFAULT_REPO = 'SrivarsanK/Glide';
const MAX_DESCRIPTION_LENGTH = 4096;

function normalizeVersion(version) {
  return version.trim().replace(/^v/, '');
}

export function extractChangelogSection(changelog, version) {
  const release = normalizeVersion(version);
  const markdown = changelog.replace(/\r\n/g, '\n');
  let fence = '';
  let start;
  let end = markdown.length;
  for (const line of markdown.matchAll(/^ {0,3}(?:(`{3,}|~{3,})(.*)|##[ \t]+(.*))$/gm)) {
    const [, marker, rest, heading] = line;
    if (marker) {
      if (!fence) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && !rest.trim()) fence = '';
      continue;
    }
    if (fence) continue;
    if (start !== undefined) {
      end = line.index;
      break;
    }
    const match = /^(?:\[([^\]]+)\]|(\S+))/.exec(heading);
    if (match && normalizeVersion(match[1] ?? match[2]) === release) {
      start = line.index + line[0].length;
    }
  }

  if (start === undefined) {
    throw new Error(`Release v${release} was not found in the changelog.`);
  }
  return markdown.slice(start, end).trim().replace(/(?:^|\n)---$/, '').trimEnd();
}

export function buildReleaseEmbed({ version, notes, repo = DEFAULT_REPO }) {
  const tag = `v${normalizeVersion(version)}`;
  const releaseUrl = `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`;
  const text = notes.trim() || 'No release notes.';
  const description = text.length <= MAX_DESCRIPTION_LENGTH
    ? text
    : `${text.slice(0, MAX_DESCRIPTION_LENGTH - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`;

  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: `Glide ${tag} released`,
      url: releaseUrl,
      description,
      fields: [{
        name: 'Links',
        value: `[GitHub release](${releaseUrl}) · [npm](https://www.npmjs.com/package/@srivarsank/glide) · [Glide](https://www.glidesrc.com)`,
      }],
    }],
  };
}

export async function postDiscordWebhook({ webhookUrl, payload, fetchImpl = fetch }) {
  const url = typeof webhookUrl === 'string' ? URL.parse(webhookUrl) : null;
  if (url?.origin !== 'https://discord.com' || url.username || url.password || url.hash
    || !/^\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(url.pathname)) {
    throw new Error('Expected an HTTPS Discord webhook URL at discord.com/api/webhooks/.');
  }

  let response;
  try {
    response = await fetchImpl(url.href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // A transport error can contain the webhook URL, including its secret token.
    throw new Error('Discord webhook request failed.');
  }

  if (!response.ok) {
    const status = Number.isInteger(response.status) ? ` (HTTP ${response.status})` : '';
    throw new Error(`Discord webhook rejected the release announcement${status}.`);
  }
}

export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  const { values } = parseArgs({
    args: argv,
    options: {
      version: { type: 'string' },
      changelog: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });

  const version = values.version
    ?? JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
  const changelog = await readFile(values.changelog ?? new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const notes = extractChangelogSection(changelog, version);
  const payload = buildReleaseEmbed({ version, notes, repo: env.GITHUB_REPOSITORY || DEFAULT_REPO });
  if (values['dry-run']) {
    log(JSON.stringify(payload, null, 2));
    return;
  }

  const webhookUrl = env.DISCORD_RELEASE_WEBHOOK_URL?.trim();
  if (!webhookUrl) {
    throw new Error('Missing DISCORD_RELEASE_WEBHOOK_URL. Use --dry-run to preview without posting.');
  }
  await postDiscordWebhook({ webhookUrl, payload, fetchImpl });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
