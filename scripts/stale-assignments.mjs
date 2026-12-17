import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KEEP_ASSIGNED_LABEL,
  REPO_PATTERN,
  buildGithubHeaders,
  extractLinkedIssues,
  fetchAllPages,
  hasLabel,
  isBotUser,
  parsePositiveInt,
  safeApiPath,
} from './pr-collision-guard.mjs';

export const REMIND_DAYS = 5;
export const UNASSIGN_DAYS = 7;
export const BOT_UNASSIGN_DAYS = 2;
export const REMINDER_MARKER_PREFIX = '<!-- glide-stale-assignment:reminder';
export const UNASSIGNED_MARKER = '<!-- glide-stale-assignment:unassigned -->';
export const MS_PER_DAY = 86_400_000;

export function buildReminderMarker(login) {
  const normalized = String(login || '').trim().toLowerCase();
  return `${REMINDER_MARKER_PREFIX} assignee=${normalized} -->`;
}

export function parseOnlyIssue(raw) {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return parsePositiveInt(trimmed, 'ONLY_ISSUE');
}

function parseTimestamp(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function eventAuthorLogin(event) {
  const raw = event?.user?.login || event?.actor?.login || '';
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function extractSourceRepoSlug(sourceIssue) {
  const fullName = typeof sourceIssue?.repository?.full_name === 'string'
    ? sourceIssue.repository.full_name.trim()
    : '';
  if (REPO_PATTERN.test(fullName)) return fullName.toLowerCase();

  const repoUrl = typeof sourceIssue?.repository_url === 'string' ? sourceIssue.repository_url.trim() : '';
  const apiMatch = repoUrl.match(/^https:\/\/api\.github\.com\/repos\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?:\/|$)/i);
  if (apiMatch) return apiMatch[1].toLowerCase();

  const htmlUrl = typeof sourceIssue?.html_url === 'string' ? sourceIssue.html_url.trim() : '';
  const htmlMatch = htmlUrl.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:pull|issues)\/\d+/i);
  if (htmlMatch) return htmlMatch[1].toLowerCase();

  return '';
}

export function analyzeAssigneeTimeline({
  issue,
  timelineEvents = [],
  openPrsByIssue = new Map(),
  repoOwner = '',
  repo = '',
  botLogin = 'github-actions[bot]',
  now = Date.now(),
}) {
  const assignees = Array.isArray(issue?.assignees) ? issue.assignees : [];
  if (assignees.length === 0) return [];

  const ownerLower = typeof repoOwner === 'string' ? repoOwner.trim().toLowerCase() : '';
  const repoLower = typeof repo === 'string' && REPO_PATTERN.test(repo.trim()) ? repo.trim().toLowerCase() : '';
  const botLoginLower = typeof botLogin === 'string' ? botLogin.trim().toLowerCase() : 'github-actions[bot]';
  const issueCreatedAt = parseTimestamp(issue?.created_at) ?? 0;
  const linkedPrs = openPrsByIssue instanceof Map ? (openPrsByIssue.get(issue.number) ?? []) : [];

  const results = [];
  for (const assignee of assignees) {
    const login = typeof assignee?.login === 'string' ? assignee.login.trim() : '';
    if (!login) continue;
    const loginLower = login.toLowerCase();
    const bot = isBotUser(assignee);

    if (ownerLower && loginLower === ownerLower) {
      results.push({ login, isBot: bot, action: 'skip-owner' });
      continue;
    }

    const activePrNumbers = new Set();
    for (const pr of linkedPrs) {
      const prAuthor = typeof pr?.author === 'string'
        ? pr.author.trim().toLowerCase()
        : typeof pr?.user?.login === 'string'
          ? pr.user.login.trim().toLowerCase()
          : '';
      if (prAuthor === loginLower && Number.isSafeInteger(pr?.number)) {
        activePrNumbers.add(pr.number);
      }
    }

    for (const event of timelineEvents ?? []) {
      if (event?.event !== 'cross-referenced') continue;
      const sourceIssue = event?.source?.issue;
      if (!sourceIssue?.pull_request) continue;
      if (String(sourceIssue.state || '').toLowerCase() !== 'open') continue;
      if (repoLower) {
        const sourceRepo = extractSourceRepoSlug(sourceIssue);
        if (!sourceRepo || sourceRepo !== repoLower) continue;
      }
      const sourceAuthor = typeof sourceIssue?.user?.login === 'string'
        ? sourceIssue.user.login.trim().toLowerCase()
        : '';
      if (sourceAuthor === loginLower && Number.isSafeInteger(sourceIssue.number)) {
        activePrNumbers.add(sourceIssue.number);
      }
    }

    if (activePrNumbers.size > 0) {
      results.push({
        login,
        isBot: bot,
        action: 'active-pr',
        prNumbers: [...activePrNumbers].sort((a, b) => a - b),
      });
      continue;
    }

    let latestAssignedAt = null;
    for (const event of timelineEvents ?? []) {
      if (event?.event !== 'assigned') continue;
      const targetLogin = typeof event?.assignee?.login === 'string'
        ? event.assignee.login.trim().toLowerCase()
        : '';
      if (targetLogin !== loginLower) continue;
      const ts = parseTimestamp(event?.created_at);
      if (ts !== null && (latestAssignedAt === null || ts > latestAssignedAt)) {
        latestAssignedAt = ts;
      }
    }
    const assignedAt = latestAssignedAt ?? issueCreatedAt;

    let lastCommentAt = null;
    for (const event of timelineEvents ?? []) {
      if (event?.event !== 'commented') continue;
      if (eventAuthorLogin(event) !== loginLower) continue;
      const ts = parseTimestamp(event?.created_at);
      if (ts !== null && ts >= assignedAt && (lastCommentAt === null || ts > lastCommentAt)) {
        lastCommentAt = ts;
      }
    }

    const lastActivityAt = Math.max(assignedAt, lastCommentAt ?? 0);
    const idleDays = Math.max(0, (now - lastActivityAt) / MS_PER_DAY);
    const reminderMarker = buildReminderMarker(login);

    const alreadyReminded = (timelineEvents ?? []).some(event => {
      if (event?.event !== 'commented') return false;
      if (eventAuthorLogin(event) !== botLoginLower) return false;
      const ts = parseTimestamp(event?.created_at);
      if (ts === null || ts <= lastActivityAt) return false;
      return typeof event?.body === 'string' && event.body.trimStart().startsWith(reminderMarker);
    });

    if (bot) {
      results.push({
        login,
        isBot: true,
        idleDays,
        lastActivityAt,
        action: idleDays >= BOT_UNASSIGN_DAYS ? 'unassign' : 'active',
      });
      continue;
    }

    let action = 'active';
    if (idleDays >= UNASSIGN_DAYS) {
      action = 'unassign';
    } else if (idleDays >= REMIND_DAYS) {
      action = alreadyReminded ? 'already-reminded' : 'remind';
    }

    results.push({
      login,
      isBot: false,
      idleDays,
      lastActivityAt,
      action,
    });
  }

  return results;
}

export function renderReminderComment(login) {
  const marker = buildReminderMarker(login);
  return [
    marker,
    '',
    `Hi @${login}, friendly check-in on this issue!`,
    '',
    `It has been ${REMIND_DAYS} days since this issue was assigned with no linked open PR or status update. If you are still working on it, please drop a quick status update or open a draft PR within the next ${UNASSIGN_DAYS - REMIND_DAYS} days (or ask a maintainer to add the \`${KEEP_ASSIGNED_LABEL}\` label for multi-week work).`,
    '',
    `Otherwise, this issue will be automatically unassigned after ${UNASSIGN_DAYS} days of inactivity so another contributor can pick it up.`,
  ].join('\n');
}

export function renderUnassignedComment(entries) {
  const humans = entries.filter(entry => !entry.isBot);
  const bots = entries.filter(entry => entry.isBot);
  const lines = [UNASSIGNED_MARKER, ''];

  if (humans.length > 0) {
    const handles = humans.map(entry => `@${entry.login}`).join(', ');
    lines.push(
      `Thanks ${handles} for your interest in this issue! Because there has been no linked open PR or status update for ${UNASSIGN_DAYS} days, we are unassigning it for now so others can pick it up.`,
      '',
      'If you still want to work on it and the issue is open, feel free to comment again anytime to reclaim it.',
    );
  }

  if (bots.length > 0) {
    if (humans.length > 0) lines.push('');
    const botHandles = bots.map(entry => `@${entry.login}`).join(', ');
    lines.push(
      `Unassigned stalled automated assignment (${botHandles}) after ${BOT_UNASSIGN_DAYS} days with no linked open PR.`,
    );
  }

  lines.push('', 'This issue remains open and ready for someone to claim.');
  return lines.join('\n');
}

function escapeCell(value) {
  return String(value ?? '-')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim() || '-';
}

export function formatStaleStepSummary({ mode, repo, rows = [], onlyIssue = null }) {
  const scope = onlyIssue !== null ? ` (Issue #${onlyIssue} only)` : '';
  const lines = [
    `## Stale Issue Assignments (${mode}) - \`${repo}\`${scope}`,
    '',
    '| Issue | Assignees | Result |',
    '| --- | --- | --- |',
  ];

  if (rows.length === 0) {
    lines.push('| - | - | no open assigned issues matched |');
  } else {
    for (const row of rows) {
      lines.push(
        `| #${escapeCell(row.number)} | ${escapeCell(row.assignees)} | ${escapeCell(row.result)} |`,
      );
    }
  }

  return lines.join('\n');
}

export async function main({ env = process.env, fetchImpl = fetch, now = Date.now, log = console.log } = {}) {
  const repo = (env.GITHUB_REPOSITORY || 'SrivarsanK/Glide').trim();
  if (!REPO_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug: ${repo}`);
  }
  const repoOwner = repo.split('/')[0];
  const onlyIssue = parseOnlyIssue(env.ONLY_ISSUE);
  const live = env.LIVE === 'true';
  const nowMs = typeof now === 'function' ? now() : now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(nowMs)) {
    throw new Error('Invalid now timestamp.');
  }

  const headers = buildGithubHeaders(env.GITHUB_TOKEN || '', 'glide-stale-assignments');

  const assignedItems = await fetchAllPages(
    `https://api.github.com/repos/${repo}/issues?state=open&assignee=*&per_page=100`,
    headers,
    fetchImpl,
  );
  const openIssues = assignedItems.filter(item => item && !item.pull_request);
  const targetIssues = onlyIssue !== null
    ? openIssues.filter(issue => issue.number === onlyIssue)
    : openIssues;

  const ownerLower = repoOwner.toLowerCase();
  const eligibleForInspection = [];
  const rowsByIssue = new Map();

  for (const issue of targetIssues) {
    const assigneeNames = Array.isArray(issue.assignees)
      ? issue.assignees.map(a => a?.login?.trim()).filter(Boolean)
      : [];
    const assigneeLabel = assigneeNames.map(name => `@${name}`).join(', ') || '-';

    if (hasLabel(issue, KEEP_ASSIGNED_LABEL)) {
      rowsByIssue.set(issue.number, { number: issue.number, assignees: assigneeLabel, result: 'skipped (keep-assigned)' });
      continue;
    }
    if (issue.locked) {
      rowsByIssue.set(issue.number, { number: issue.number, assignees: assigneeLabel, result: 'skipped (locked)' });
      continue;
    }
    if (assigneeNames.length === 0 || assigneeNames.every(name => name.toLowerCase() === ownerLower)) {
      rowsByIssue.set(issue.number, { number: issue.number, assignees: assigneeLabel, result: 'skipped (owner)' });
      continue;
    }
    eligibleForInspection.push({ issue, assigneeLabel });
  }

  const openPrsByIssue = new Map();
  if (eligibleForInspection.length > 0) {
    const openPulls = await fetchAllPages(
      `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`,
      headers,
      fetchImpl,
    );
    for (const pr of openPulls) {
      const prAuthor = typeof pr?.user?.login === 'string' ? pr.user.login.trim() : '';
      const linked = extractLinkedIssues(pr.body || '', pr.title || '', repo);
      for (const issueNum of linked) {
        const list = openPrsByIssue.get(issueNum) ?? [];
        list.push({ number: pr.number, author: prAuthor, draft: Boolean(pr.draft) });
        openPrsByIssue.set(issueNum, list);
      }
    }
  }

  const reminded = [];
  const unassigned = [];

  for (const { issue, assigneeLabel } of eligibleForInspection) {
    const timelineEvents = await fetchAllPages(
      `https://api.github.com/repos/${repo}/issues/${issue.number}/timeline?per_page=100`,
      headers,
      fetchImpl,
    );
    const outcomes = analyzeAssigneeTimeline({
      issue,
      timelineEvents,
      openPrsByIssue,
      repoOwner,
      repo,
      now: nowMs,
    });

    const toRemind = outcomes.filter(o => o.action === 'remind');
    const toUnassign = outcomes.filter(o => o.action === 'unassign');

    for (const entry of toRemind) {
      const commentBody = renderReminderComment(entry.login);
      if (live) {
        const commentUrl = `https://api.github.com/repos/${repo}/issues/${issue.number}/comments`;
        const res = await fetchImpl(commentUrl, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: commentBody }),
        });
        if (!res.ok) {
          throw new Error(`GitHub API POST ${safeApiPath(commentUrl)} failed with HTTP ${res.status}`);
        }
        log(`Posted stale-assignment reminder to @${entry.login} on issue #${issue.number}.`);
      } else {
        log(`dry-run: Would remind @${entry.login} on issue #${issue.number} (${entry.idleDays.toFixed(1)}d idle).`);
      }
      reminded.push({ issue: issue.number, login: entry.login });
    }

    if (toUnassign.length > 0) {
      const logins = toUnassign.map(entry => entry.login);
      const commentBody = renderUnassignedComment(toUnassign);
      if (live) {
        const unassignUrl = `https://api.github.com/repos/${repo}/issues/${issue.number}/assignees`;
        const delRes = await fetchImpl(unassignUrl, {
          method: 'DELETE',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ assignees: logins }),
        });
        if (!delRes.ok) {
          throw new Error(`GitHub API DELETE ${safeApiPath(unassignUrl)} failed with HTTP ${delRes.status}`);
        }

        const commentUrl = `https://api.github.com/repos/${repo}/issues/${issue.number}/comments`;
        const postRes = await fetchImpl(commentUrl, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: commentBody }),
        });
        if (!postRes.ok) {
          throw new Error(`GitHub API POST ${safeApiPath(commentUrl)} failed with HTTP ${postRes.status}`);
        }
        log(`Unassigned [${logins.join(', ')}] from issue #${issue.number}.`);
      } else {
        log(`dry-run: Would unassign [${logins.join(', ')}] from issue #${issue.number}.`);
      }
      unassigned.push({ issue: issue.number, logins });
    }

    const resultSummary = outcomes
      .map(o => (o.action === 'active-pr' ? `@${o.login}: active-pr (#${o.prNumbers.join(', #')})` : `@${o.login}: ${o.action}`))
      .join('; ');
    rowsByIssue.set(issue.number, {
      number: issue.number,
      assignees: assigneeLabel,
      result: resultSummary || 'no assignees',
    });
  }

  const rows = targetIssues.map(issue => rowsByIssue.get(issue.number)).filter(Boolean);
  const summary = formatStaleStepSummary({
    mode: live ? 'live' : 'dry-run',
    repo,
    rows,
    onlyIssue,
  });
  log(summary);

  const summaryPath = typeof env.GITHUB_STEP_SUMMARY === 'string' ? env.GITHUB_STEP_SUMMARY.trim() : '';
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `${summary}\n`, 'utf8');
  }

  return {
    live,
    reminded,
    unassigned,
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
