import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNextLink } from './update-contributors.mjs';

export const DEFAULT_WAIT_MIN = 60;
export const SLACK_MIN = 2;
export const LOST_TRIGGER_MIN = 30;
export const MAX_ATTEMPTS_PER_SHA = 3;
export const MAX_TRIGGERS_PER_RUN = 5;

export const CODERABBIT_CONTEXT = 'CodeRabbit';
export const CODERABBIT_BOT_LOGIN = 'coderabbitai[bot]';
export const STATUS_RATE_LIMITED = 'Review rate limited';
export const STATUS_IN_PROGRESS = 'Review in progress';
export const STATUS_COMPLETED = 'Review completed';

export const SUMMARY_MARKER = '<!-- This is an auto-generated comment: summarize by coderabbit.ai -->';
export const RATE_LIMIT_START_MARKER = '<!-- This is an auto-generated comment: rate limited by coderabbit.ai -->';
export const RATE_LIMIT_END_MARKER = '<!-- end of auto-generated comment: rate limited by coderabbit.ai -->';

export const PRIORITY_LABEL = 'coderabbit:priority';
export const STUCK_LABEL = 'coderabbit:stuck';
export const REVIEW_COMMAND_BODY = '@coderabbitai review';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const API_ORIGIN = 'https://api.github.com/';
const MAX_PAGINATION_PAGES = 20;
const MS_PER_MINUTE = 60_000;

const KNOWN_STATUSES = new Set([
  STATUS_RATE_LIMITED,
  STATUS_IN_PROGRESS,
  STATUS_COMPLETED,
]);

const REQUEST_COMMAND_RE = /^@coderabbit(?:ai)?\s+(?:full\s+)?review$/i;
const PAUSE_COMMAND_RE = /^@coderabbit(?:ai)?\s+(pause|resume)\b/gim;
const BODY_IGNORE_RE = /@coderabbit(?:ai)?\s+ignore\b/i;

export function parseOnlyPr(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error('Invalid ONLY_PR: expected a positive PR number.');
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error('Invalid ONLY_PR: expected a positive PR number.');
  }
  return num;
}

export function extractRateLimitBlock(body) {
  if (typeof body !== 'string') return null;
  const startIdx = body.lastIndexOf(RATE_LIMIT_START_MARKER);
  if (startIdx === -1) return null;
  const contentStart = startIdx + RATE_LIMIT_START_MARKER.length;
  const endIdx = body.indexOf(RATE_LIMIT_END_MARKER, contentStart);
  if (endIdx === -1) return null;
  return body.slice(contentStart, endIdx);
}

export function extractWaitLine(block) {
  if (typeof block !== 'string') return null;
  for (const line of block.split(/\r?\n/)) {
    if (/next\s+(?:included\s+)?review\s+available\b/i.test(line)) {
      return line.trim();
    }
  }
  return null;
}

function parseUnitToken(token) {
  if (token === 'a' || token === 'an') return 1;
  if (!/^\d+$/.test(token)) return null;
  const value = Number(token);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseCompoundDuration(phrase) {
  let rest = phrase;
  let totalSeconds = 0;
  let matchedUnits = 0;
  const units = [
    ['hours?', 3600, '(?:\\d+|an)'],
    ['minutes?', 60, '(?:\\d+|an|a)'],
    ['seconds?', 1, '(?:\\d+|an|a)'],
  ];

  for (const [unitPattern, multiplier, countPattern] of units) {
    const sep = matchedUnits > 0 ? String.raw`^(?:,\s*(?:and\s+)?|\s+and\s+|\s+)` : '^';
    const re = new RegExp(`${sep}(${countPattern})\\s+${unitPattern}(?=\\s|$|,)`);
    const match = re.exec(rest);
    if (!match) continue;
    const count = parseUnitToken(match[1]);
    if (count === null) return null;
    totalSeconds += count * multiplier;
    matchedUnits += 1;
    rest = rest.slice(match[0].length);
  }

  if (matchedUnits === 0 || rest.length > 0) return null;
  return Math.ceil(totalSeconds / 60);
}

export function parseWaitMinutes(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text
    .trim()
    .replace(/^(?:>\s*)+/, '')
    .replace(/[*_`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!]+$/, '')
    .trim();
  if (!cleaned) return null;

  const prefixMatch = cleaned.match(/^(?:next\s+(?:included\s+)?review\s+available\s+in|available\s+in)\s+(.+)$/i);
  const phrase = (prefixMatch ? prefixMatch[1] : cleaned).trim().toLowerCase();
  if (!phrase) return null;

  if (/^(?:a few seconds|less than (?:a|1) minute)$/.test(phrase)) {
    return 1;
  }

  return parseCompoundDuration(phrase);
}

export function skipReasonForPr(pr) {
  if (pr?.draft) return 'draft';
  if (pr?.locked) return 'locked';
  const login = typeof pr?.user?.login === 'string' ? pr.user.login.trim() : '';
  if (!login) return 'missing-user';
  if (pr.user.type === 'Bot' || /\[bot\]$/i.test(login)) return 'bot';
  return null;
}

export function isPrBodyIgnored(body) {
  return typeof body === 'string' && BODY_IGNORE_RE.test(body);
}

function parseTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function analyzeStatuses(statuses) {
  // shortcut: a follow-up push with no CodeRabbit status (e.g. after auto-pause) is not seen here; upgrade only if observed.
  const crStatuses = Array.isArray(statuses)
    ? statuses.filter(status => status?.context === CODERABBIT_CONTEXT)
    : [];

  const unknownDescriptions = [];
  const seenUnknown = new Set();
  for (const status of crStatuses) {
    const desc = typeof status?.description === 'string' ? status.description.trim() : '';
    if (desc && !KNOWN_STATUSES.has(desc) && !seenUnknown.has(desc)) {
      seenUnknown.add(desc);
      unknownDescriptions.push(desc);
    }
  }

  if (crStatuses.length === 0) {
    return {
      state: 'none',
      limitedAt: null,
      shaFirstSeen: null,
      unknownDescriptions,
    };
  }

  const newest = crStatuses[0];
  const oldest = crStatuses[crStatuses.length - 1];
  const newestDesc = typeof newest?.description === 'string' ? newest.description.trim() : '';
  const limitedAt = newestDesc === STATUS_RATE_LIMITED ? parseTimestamp(newest?.created_at) : null;
  const shaFirstSeen = parseTimestamp(oldest?.created_at);

  let state = 'unknown';
  if (newestDesc === STATUS_RATE_LIMITED) state = 'rate-limited';
  else if (newestDesc === STATUS_IN_PROGRESS) state = 'in-progress';
  else if (newestDesc === STATUS_COMPLETED) state = 'completed';

  return {
    state,
    limitedAt,
    shaFirstSeen,
    unknownDescriptions,
  };
}

export function analyzeComments(comments, shaFirstSeen) {
  const ordered = (Array.isArray(comments) ? comments : [])
    .map((comment, index) => ({
      comment,
      index,
      createdAt: parseTimestamp(comment?.created_at),
    }))
    .sort((a, b) => {
      if (a.createdAt !== null && b.createdAt !== null && a.createdAt !== b.createdAt) {
        return a.createdAt - b.createdAt;
      }
      if (a.createdAt === null && b.createdAt !== null) return -1;
      if (a.createdAt !== null && b.createdAt === null) return 1;
      return a.index - b.index;
    });

  let summaryComment = null;
  let attempts = 0;
  let lastRequestAt = null;
  let lastPauseAction = null;

  for (const { comment, createdAt } of ordered) {
    const login = typeof comment?.user?.login === 'string' ? comment.user.login.trim().toLowerCase() : '';
    const body = typeof comment?.body === 'string' ? comment.body : '';
    const isCodeRabbitBot = login === CODERABBIT_BOT_LOGIN;

    if (isCodeRabbitBot && body.includes(SUMMARY_MARKER)) {
      summaryComment = comment;
    }

    if (
      createdAt !== null &&
      shaFirstSeen !== null &&
      createdAt > shaFirstSeen &&
      REQUEST_COMMAND_RE.test(body.trim())
    ) {
      attempts += 1;
      if (lastRequestAt === null || createdAt > lastRequestAt) {
        lastRequestAt = createdAt;
      }
    }

    if (!isCodeRabbitBot && body) {
      PAUSE_COMMAND_RE.lastIndex = 0;
      let match;
      while ((match = PAUSE_COMMAND_RE.exec(body)) !== null) {
        lastPauseAction = match[1].toLowerCase();
      }
    }
  }

  let waitMinutes = DEFAULT_WAIT_MIN;
  let unparsedWait = null;

  if (!summaryComment) {
    unparsedWait = 'missing summary comment';
  } else {
    const block = extractRateLimitBlock(summaryComment.body);
    if (block === null) {
      unparsedWait = 'missing rate-limit block';
    } else {
      const waitLine = extractWaitLine(block);
      if (waitLine === null) {
        unparsedWait = 'missing wait line';
      } else {
        const parsed = parseWaitMinutes(waitLine);
        if (parsed === null) {
          unparsedWait = waitLine;
        } else {
          waitMinutes = parsed;
        }
      }
    }
  }

  return {
    waitMinutes,
    unparsedWait,
    attempts,
    lastRequestAt,
    paused: lastPauseAction === 'pause',
  };
}

export function planQueueActions({ prs = [], busyAuthors = new Set(), now = Date.now() }) {
  const busy = new Set(Array.from(busyAuthors, author => String(author).trim().toLowerCase()).filter(Boolean));
  const items = prs.map(pr => ({ ...pr }));
  const byAuthor = new Map();
  const toLabelStuck = [];

  for (const item of items) {
    if (item.paused) {
      item.classification = 'paused';
      item.state = 'paused';
      item.freeAt = null;
      continue;
    }

    const authorKey = String(item.author || '').trim().toLowerCase();
    const list = byAuthor.get(authorKey) ?? [];
    list.push(item);
    byAuthor.set(authorKey, list);

    const isInFlight =
      item.lastRequestAt !== null &&
      item.limitedAt !== null &&
      item.lastRequestAt > item.limitedAt &&
      now - item.lastRequestAt < LOST_TRIGGER_MIN * MS_PER_MINUTE;

    if (isInFlight) {
      item.classification = 'in-flight';
      item.state = 'in-flight';
      busy.add(authorKey);
    } else if (item.attempts >= MAX_ATTEMPTS_PER_SHA) {
      item.classification = 'stuck';
      item.state = 'stuck';
      if (!item.hasStuckLabel) {
        toLabelStuck.push(item);
      }
    } else {
      item.classification = 'candidate';
    }
  }

  const authorFreeAt = new Map();
  const perAuthorPicks = [];

  for (const [authorKey, group] of byAuthor.entries()) {
    const newestPr = [...group].sort((a, b) => {
      if (b.limitedAt !== a.limitedAt) return b.limitedAt - a.limitedAt;
      if (b.waitMinutes !== a.waitMinutes) return b.waitMinutes - a.waitMinutes;
      return b.number - a.number;
    })[0];

    const freeAt = newestPr.limitedAt + (newestPr.waitMinutes + SLACK_MIN) * MS_PER_MINUTE;
    authorFreeAt.set(authorKey, freeAt);

    for (const item of group) {
      item.freeAt = freeAt;
    }

    const candidates = group.filter(item => item.classification === 'candidate');
    if (candidates.length === 0) continue;

    if (busy.has(authorKey)) {
      for (const item of candidates) {
        item.state = 'waiting (author busy)';
      }
      continue;
    }

    if (now < freeAt) {
      for (const item of candidates) {
        item.state = 'waiting';
      }
      continue;
    }

    candidates.sort((a, b) => {
      if (Boolean(b.hasPriorityLabel) !== Boolean(a.hasPriorityLabel)) {
        return b.hasPriorityLabel ? 1 : -1;
      }
      if (a.limitedAt !== b.limitedAt) return a.limitedAt - b.limitedAt;
      return a.number - b.number;
    });

    perAuthorPicks.push(candidates[0]);
    for (let i = 1; i < candidates.length; i += 1) {
      candidates[i].state = 'queued';
    }
  }

  perAuthorPicks.sort((a, b) => {
    if (a.limitedAt !== b.limitedAt) return a.limitedAt - b.limitedAt;
    return a.number - b.number;
  });

  const toTrigger = [];
  for (const pick of perAuthorPicks) {
    if (toTrigger.length < MAX_TRIGGERS_PER_RUN) {
      pick.state = 'ready';
      toTrigger.push(pick);
    } else {
      pick.state = 'deferred';
    }
  }

  return {
    decisions: items,
    toTrigger,
    toLabelStuck,
    authorFreeAt,
    busyAuthors: busy,
  };
}

function escapeCell(value) {
  return String(value ?? '-')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim() || '-';
}

export function formatStepSummary({
  mode,
  repo,
  rows = [],
  unparsedWaits = [],
  unknownStatusDescriptions = [],
  truncatedPrList = false,
  onlyPr = null,
}) {
  const scopeLabel = onlyPr !== null ? ` (PR #${onlyPr} only)` : '';
  const lines = [
    `## CodeRabbit Queue (${mode}) - \`${repo}\`${scopeLabel}`,
    '',
  ];

  if (truncatedPrList) {
    lines.push('> Warning: Returned 100 open PRs; PRs past 100 were not scanned.', '');
  }

  lines.push('| PR | Author | State | Free at | Attempts |');
  lines.push('| --- | --- | --- | --- | --- |');

  if (rows.length === 0) {
    lines.push('| - | - | no open PRs matched | - | - |');
  } else {
    for (const row of rows) {
      const freeAtText = typeof row.freeAt === 'number' && Number.isFinite(row.freeAt)
        ? new Date(row.freeAt).toISOString()
        : '-';
      const authorText = row.author && row.author !== '-' ? `@${row.author}` : '-';
      const attemptsText = row.attempts === '-' || row.attempts === undefined || row.attempts === null
        ? '-'
        : String(row.attempts);
      lines.push(
        `| #${escapeCell(row.number)} | ${escapeCell(authorText)} | ${escapeCell(row.state)} | ${escapeCell(freeAtText)} | ${escapeCell(attemptsText)} |`,
      );
    }
  }

  if (unparsedWaits.length > 0) {
    lines.push('', '### Unparsed Wait Lines', '');
    for (const item of unparsedWaits) {
      lines.push(`- PR #${item.number}: \`${escapeCell(item.text)}\``);
    }
  }

  if (unknownStatusDescriptions.length > 0) {
    lines.push('', '### Unrecognized CodeRabbit Statuses', '');
    for (const desc of unknownStatusDescriptions) {
      lines.push(`- \`${escapeCell(desc)}\``);
    }
  }

  return lines.join('\n');
}

function buildGithubHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'glide-coderabbit-queue',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (typeof token === 'string' && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

function safeApiPath(rawUrl) {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return '/unknown';
  }
}

async function fetchAllPages(initialUrl, headers, fetchImpl) {
  const items = [];
  let nextUrl = initialUrl;

  for (let pageIndex = 0; pageIndex < MAX_PAGINATION_PAGES && nextUrl; pageIndex += 1) {
    if (!nextUrl.startsWith(API_ORIGIN)) {
      throw new Error(`Refusing pagination outside GitHub API origin: ${safeApiPath(nextUrl)}`);
    }
    const res = await fetchImpl(nextUrl, { headers });
    if (res.status === 204) {
      break;
    }
    if (!res.ok) {
      throw new Error(`GitHub API GET ${safeApiPath(nextUrl)} failed with HTTP ${res.status}`);
    }
    const page = await res.json();
    if (Array.isArray(page)) {
      items.push(...page);
    }
    nextUrl = parseNextLink(res.headers?.get('link'));
  }

  return items;
}

function prHasLabel(pr, targetLabel) {
  if (!Array.isArray(pr?.labels)) return false;
  const expected = targetLabel.toLowerCase();
  return pr.labels.some(label => typeof label?.name === 'string' && label.name.toLowerCase() === expected);
}

export async function main({ env = process.env, fetchImpl = fetch, now = Date.now, log = console.log } = {}) {
  const repo = (env.GITHUB_REPOSITORY || 'SrivarsanK/Glide').trim();
  if (!REPO_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug: ${repo}`);
  }

  const onlyPr = parseOnlyPr(env.ONLY_PR);
  const live = env.LIVE === 'true';
  const nowMs = typeof now === 'function' ? now() : now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(nowMs)) {
    throw new Error('Invalid now timestamp.');
  }

  const headers = buildGithubHeaders(env.GITHUB_TOKEN || '');
  const pullsUrl = `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`;
  const pullsRes = await fetchImpl(pullsUrl, { headers });
  if (!pullsRes.ok) {
    throw new Error(`GitHub API GET ${safeApiPath(pullsUrl)} failed with HTTP ${pullsRes.status}`);
  }
  const pulls = await pullsRes.json();
  const allPulls = Array.isArray(pulls) ? pulls : [];
  const truncatedPrList = allPulls.length >= 100 || Boolean(parseNextLink(pullsRes.headers?.get('link')));
  const targetPulls = onlyPr !== null ? allPulls.filter(pr => pr?.number === onlyPr) : allPulls;

  const busyAuthors = new Set();
  const queuedPrs = [];
  const toRemoveStuckLabel = [];
  const rowsByPr = new Map();
  const orderedPrNumbers = [];
  const unparsedWaits = [];
  const unknownStatusSet = new Set();
  const unknownStatusDescriptions = [];

  for (const pr of targetPulls) {
    orderedPrNumbers.push(pr.number);
    const authorLogin = typeof pr?.user?.login === 'string' && pr.user.login.trim() ? pr.user.login.trim() : '-';
    const hasStuckLabel = prHasLabel(pr, STUCK_LABEL);

    const skipReason = skipReasonForPr(pr);
    if (skipReason) {
      rowsByPr.set(pr.number, {
        number: pr.number,
        author: authorLogin,
        state: `skipped (${skipReason})`,
        freeAt: null,
        attempts: '-',
      });
      continue;
    }

    if (isPrBodyIgnored(pr.body)) {
      if (hasStuckLabel) {
        toRemoveStuckLabel.push(pr.number);
      }
      rowsByPr.set(pr.number, {
        number: pr.number,
        author: authorLogin,
        state: 'skipped (ignored)',
        freeAt: null,
        attempts: '-',
      });
      continue;
    }

    const sha = typeof pr?.head?.sha === 'string' ? pr.head.sha.trim() : '';
    if (!sha) {
      rowsByPr.set(pr.number, {
        number: pr.number,
        author: authorLogin,
        state: 'skipped (missing-sha)',
        freeAt: null,
        attempts: '-',
      });
      continue;
    }

    const statuses = await fetchAllPages(
      `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(sha)}/statuses?per_page=100`,
      headers,
      fetchImpl,
    );
    const statusInfo = analyzeStatuses(statuses);

    for (const desc of statusInfo.unknownDescriptions) {
      if (!unknownStatusSet.has(desc)) {
        unknownStatusSet.add(desc);
        unknownStatusDescriptions.push(desc);
      }
    }

    if (statusInfo.state === 'in-progress') {
      busyAuthors.add(authorLogin.toLowerCase());
    }

    if (statusInfo.state !== 'rate-limited' || statusInfo.limitedAt === null) {
      if (hasStuckLabel) {
        toRemoveStuckLabel.push(pr.number);
      }
      rowsByPr.set(pr.number, {
        number: pr.number,
        author: authorLogin,
        state: statusInfo.state,
        freeAt: null,
        attempts: '-',
      });
      continue;
    }

    const comments = await fetchAllPages(
      `https://api.github.com/repos/${repo}/issues/${pr.number}/comments?per_page=100`,
      headers,
      fetchImpl,
    );
    const commentInfo = analyzeComments(comments, statusInfo.shaFirstSeen);

    if (commentInfo.unparsedWait && !commentInfo.paused) {
      unparsedWaits.push({ number: pr.number, text: commentInfo.unparsedWait });
    }

    queuedPrs.push({
      number: pr.number,
      author: authorLogin,
      limitedAt: statusInfo.limitedAt,
      waitMinutes: commentInfo.waitMinutes,
      attempts: commentInfo.attempts,
      lastRequestAt: commentInfo.lastRequestAt,
      paused: commentInfo.paused,
      hasPriorityLabel: prHasLabel(pr, PRIORITY_LABEL),
      hasStuckLabel,
    });
  }

  const plan = planQueueActions({ prs: queuedPrs, busyAuthors, now: nowMs });
  for (const decision of plan.decisions) {
    rowsByPr.set(decision.number, {
      number: decision.number,
      author: decision.author,
      state: decision.state,
      freeAt: decision.freeAt,
      attempts: decision.paused ? '-' : decision.attempts,
    });
  }

  if (live) {
    for (const pick of plan.toTrigger) {
      const commentUrl = `https://api.github.com/repos/${repo}/issues/${pick.number}/comments`;
      const commentRes = await fetchImpl(commentUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: REVIEW_COMMAND_BODY }),
      });
      if (!commentRes.ok) {
        throw new Error(`GitHub API POST ${safeApiPath(commentUrl)} failed with HTTP ${commentRes.status}`);
      }
      const row = rowsByPr.get(pick.number);
      if (row) row.state = 'triggered';
      log(`Triggered CodeRabbit review on PR #${pick.number} (@${pick.author}).`);
    }

    for (const stuckPr of plan.toLabelStuck) {
      const labelUrl = `https://api.github.com/repos/${repo}/issues/${stuckPr.number}/labels`;
      const labelRes = await fetchImpl(labelUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ labels: [STUCK_LABEL] }),
      });
      if (!labelRes.ok) {
        throw new Error(`GitHub API POST ${safeApiPath(labelUrl)} failed with HTTP ${labelRes.status}`);
      }
      log(`Added ${STUCK_LABEL} label to PR #${stuckPr.number}.`);
    }

    for (const prNumber of toRemoveStuckLabel) {
      const deleteUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/labels/${encodeURIComponent(STUCK_LABEL)}`;
      const deleteRes = await fetchImpl(deleteUrl, {
        method: 'DELETE',
        headers,
      });
      if (deleteRes.status !== 404 && !deleteRes.ok) {
        throw new Error(`GitHub API DELETE ${safeApiPath(deleteUrl)} failed with HTTP ${deleteRes.status}`);
      }
      if (deleteRes.ok) {
        log(`Removed ${STUCK_LABEL} label from PR #${prNumber}.`);
      }
    }
  } else {
    for (const pick of plan.toTrigger) {
      const row = rowsByPr.get(pick.number);
      if (row) row.state = 'ready (dry-run)';
      log(`dry-run: Would comment "${REVIEW_COMMAND_BODY}" on PR #${pick.number} (@${pick.author}).`);
    }
    for (const stuckPr of plan.toLabelStuck) {
      log(`dry-run: Would add ${STUCK_LABEL} label to PR #${stuckPr.number}.`);
    }
    for (const prNumber of toRemoveStuckLabel) {
      log(`dry-run: Would remove ${STUCK_LABEL} label from PR #${prNumber}.`);
    }
  }

  const rows = orderedPrNumbers.map(number => rowsByPr.get(number)).filter(Boolean);
  const summary = formatStepSummary({
    mode: live ? 'live' : 'dry-run',
    repo,
    rows,
    unparsedWaits,
    unknownStatusDescriptions,
    truncatedPrList,
    onlyPr,
  });

  log(summary);

  const summaryPath = typeof env.GITHUB_STEP_SUMMARY === 'string' ? env.GITHUB_STEP_SUMMARY.trim() : '';
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `${summary}\n`, 'utf8');
  }

  return {
    live,
    plan,
    toRemoveStuckLabel,
    summary,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
