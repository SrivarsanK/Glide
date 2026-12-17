import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CODERABBIT_BOT_LOGIN,
  CODERABBIT_CONTEXT,
  DEFAULT_WAIT_MIN,
  LOST_TRIGGER_MIN,
  MAX_TRIGGERS_PER_RUN,
  PRIORITY_LABEL,
  RATE_LIMIT_END_MARKER,
  RATE_LIMIT_START_MARKER,
  REVIEW_COMMAND_BODY,
  SLACK_MIN,
  STATUS_COMPLETED,
  STATUS_IN_PROGRESS,
  STATUS_RATE_LIMITED,
  STUCK_LABEL,
  SUMMARY_MARKER,
  analyzeComments,
  analyzeStatuses,
  extractRateLimitBlock,
  extractWaitLine,
  isPrBodyIgnored,
  main,
  parseOnlyPr,
  parseWaitMinutes,
  planQueueActions,
  skipReasonForPr,
} from '../../scripts/coderabbit-queue.mjs';

function makeResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  const status = init.status ?? 200;
  const headers = new Headers(init.headers);
  if (status === 204) {
    return new Response(null, { status, headers });
  }
  headers.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers });
}

function makeSummaryBody(options: { waitLine?: string; includeCompleted?: boolean; includeRateLimitBlock?: boolean } = {}): string {
  const parts = [SUMMARY_MARKER];
  if (options.includeCompleted) {
    parts.push('## Walkthrough\nPreviously reviewed commit.');
  }
  if (options.includeRateLimitBlock !== false) {
    const wait = options.waitLine ?? '> **Next included review available in 52 minutes.**';
    parts.push(
      RATE_LIMIT_START_MARKER,
      '> [!WARNING]',
      '> ## Review limit reached',
      wait,
      RATE_LIMIT_END_MARKER,
    );
  }
  return parts.join('\n');
}

const MIN_MS = 60_000;
const BASE_TIME = Date.parse('2026-12-16T20:00:00Z');

describe('coderabbit-queue parsers and classifiers', () => {
  it('parses all supported CodeRabbit wait variants and returns null on unknown text', () => {
    expect(parseWaitMinutes('52 minutes')).toBe(52);
    expect(parseWaitMinutes('1 minute')).toBe(1);
    expect(parseWaitMinutes('1 hour')).toBe(60);
    expect(parseWaitMinutes('an hour')).toBe(60);
    expect(parseWaitMinutes('1 hour and 5 minutes')).toBe(65);
    expect(parseWaitMinutes('12 minutes and 30 seconds')).toBe(13);
    expect(parseWaitMinutes('a few seconds')).toBe(1);
    expect(parseWaitMinutes('less than a minute')).toBe(1);
    expect(parseWaitMinutes('> **Next included review available in 52 minutes.**')).toBe(52);
    expect(parseWaitMinutes('Next review available in 1 hour and 5 minutes.')).toBe(65);

    expect(parseWaitMinutes('tomorrow')).toBeNull();
    expect(parseWaitMinutes('2 days')).toBeNull();
    expect(parseWaitMinutes('and 5 minutes')).toBeNull();
    expect(parseWaitMinutes('')).toBeNull();
    expect(parseWaitMinutes('Next included review available soon.')).toBeNull();
  });

  it('extracts rate-limit blocks cleanly with markers, without blocks, and alongside completed reviews', () => {
    const withBlock = makeSummaryBody({ waitLine: '> **Next included review available in 17 minutes.**' });
    const block = extractRateLimitBlock(withBlock);
    expect(block).not.toBeNull();
    expect(extractWaitLine(block)).toBe('> **Next included review available in 17 minutes.**');

    const besideCompleted = makeSummaryBody({
      includeCompleted: true,
      waitLine: '> **Next included review available in 40 minutes.**',
    });
    const besideBlock = extractRateLimitBlock(besideCompleted);
    expect(parseWaitMinutes(extractWaitLine(besideBlock))).toBe(40);

    const noBlock = makeSummaryBody({ includeRateLimitBlock: false });
    expect(extractRateLimitBlock(noBlock)).toBeNull();

    const parsedFallback = analyzeComments(
      [{ user: { login: CODERABBIT_BOT_LOGIN }, created_at: '2026-12-16T20:10:00Z', body: noBlock }],
      BASE_TIME,
    );
    expect(parsedFallback.waitMinutes).toBe(DEFAULT_WAIT_MIN);
    expect(parsedFallback.unparsedWait).toBe('missing rate-limit block');
  });

  it('classifies queued PRs solely by newest CodeRabbit status and flags unknown descriptions', () => {
    const rateLimited = analyzeStatuses([
      { context: 'CI', description: 'Passed', created_at: '2026-12-16T20:15:00Z' },
      { context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: '2026-12-16T20:13:00Z' },
      { context: CODERABBIT_CONTEXT, description: STATUS_IN_PROGRESS, created_at: '2026-12-16T20:02:00Z' },
    ]);
    expect(rateLimited).toEqual({
      state: 'rate-limited',
      limitedAt: Date.parse('2026-12-16T20:13:00Z'),
      shaFirstSeen: Date.parse('2026-12-16T20:02:00Z'),
      unknownDescriptions: [],
    });

    const completed = analyzeStatuses([
      { context: CODERABBIT_CONTEXT, description: STATUS_COMPLETED, created_at: '2026-12-16T20:20:00Z' },
      { context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: '2026-12-16T20:10:00Z' },
    ]);
    expect(completed.state).toBe('completed');

    const inProgress = analyzeStatuses([
      { context: CODERABBIT_CONTEXT, description: STATUS_IN_PROGRESS, created_at: '2026-12-16T20:15:00Z' },
    ]);
    expect(inProgress.state).toBe('in-progress');

    expect(analyzeStatuses([]).state).toBe('none');

    const unknown = analyzeStatuses([
      { context: CODERABBIT_CONTEXT, description: 'Queued by vendor', created_at: '2026-12-16T20:18:00Z' },
    ]);
    expect(unknown.state).toBe('unknown');
    expect(unknown.unknownDescriptions).toEqual(['Queued by vendor']);
  });

  it('schedules per-author buckets independently using newest limit, busy flags, priority, and FIFO', () => {
    const t0 = BASE_TIME;
    const t10 = BASE_TIME + 10 * MIN_MS;
    const t15 = BASE_TIME + 15 * MIN_MS;
    const nowReady = t10 + (20 + SLACK_MIN) * MIN_MS;

    const plan = planQueueActions({
      now: nowReady,
      busyAuthors: new Set(['busy-dev']),
      prs: [
        // Author A has two PRs: PR 10 older, PR 20 newer with 20m wait (sets freeAt = t10 + 22m), PR 30 has priority
        {
          number: 10,
          author: 'alice',
          limitedAt: t0,
          waitMinutes: 50,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        {
          number: 20,
          author: 'alice',
          limitedAt: t10,
          waitMinutes: 20,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        {
          number: 30,
          author: 'alice',
          limitedAt: t10,
          waitMinutes: 20,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: true,
          hasStuckLabel: false,
        },
        // Author B is independent and ready
        {
          number: 40,
          author: 'bob',
          limitedAt: t0,
          waitMinutes: 10,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        // Author C is busy
        {
          number: 50,
          author: 'busy-dev',
          limitedAt: t0,
          waitMinutes: 5,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        // Author D is still waiting (newest limit t15 + 30m + 2m > nowReady)
        {
          number: 60,
          author: 'dave',
          limitedAt: t15,
          waitMinutes: 30,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
      ],
    });

    // Only one pick per eligible author (PR 30 for alice due to priority, PR 40 for bob FIFO first)
    expect(plan.toTrigger.map(p => p.number)).toEqual([40, 30]);
    expect(plan.decisions.find(d => d.number === 10)?.state).toBe('queued');
    expect(plan.decisions.find(d => d.number === 20)?.state).toBe('queued');
    expect(plan.decisions.find(d => d.number === 50)?.state).toBe('waiting (author busy)');
    expect(plan.decisions.find(d => d.number === 60)?.state).toBe('waiting');
    expect(plan.authorFreeAt.get('alice')).toBe(t10 + (20 + SLACK_MIN) * MIN_MS);

    // FIFO beats PR number when priority is equal
    const fifoPlan = planQueueActions({
      now: nowReady + 100 * MIN_MS,
      prs: [
        {
          number: 201,
          author: 'carol',
          limitedAt: t10,
          waitMinutes: 5,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        {
          number: 105,
          author: 'carol',
          limitedAt: t10,
          waitMinutes: 5,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        {
          number: 300,
          author: 'carol',
          limitedAt: t0,
          waitMinutes: 5,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
      ],
    });
    expect(fifoPlan.toTrigger.map(p => p.number)).toEqual([300]);
  });

  it('counts requests after shaFirstSeen, honors in-flight grace, marks stuck on 3rd attempt, and resets on new SHA', () => {
    const sha1FirstSeen = BASE_TIME;
    const beforeShaTime = new Date(sha1FirstSeen - 5 * MIN_MS).toISOString();
    const after1 = new Date(sha1FirstSeen + 10 * MIN_MS).toISOString();
    const after2 = new Date(sha1FirstSeen + 50 * MIN_MS).toISOString();
    const after3 = new Date(sha1FirstSeen + 90 * MIN_MS).toISOString();

    const comments = [
      { user: { login: 'alice' }, created_at: beforeShaTime, body: '@coderabbitai review' },
      { user: { login: CODERABBIT_BOT_LOGIN }, created_at: after1, body: makeSummaryBody() },
      { user: { login: 'alice' }, created_at: after1, body: '@coderabbit review' },
      { user: { login: 'github-actions[bot]' }, created_at: after2, body: '  @coderabbitai review  ' },
      { user: { login: 'alice' }, created_at: after3, body: '@coderabbitai full review' },
    ];

    const counted = analyzeComments(comments, sha1FirstSeen, { prAuthor: 'alice' });
    expect(counted.attempts).toBe(3);
    expect(counted.lastRequestAt).toBe(Date.parse(after3));

    // While 3rd request is < LOST_TRIGGER_MIN old, it is in-flight (not stuck yet) and marks author busy
    const inFlightPlan = planQueueActions({
      now: Date.parse(after3) + 10 * MIN_MS,
      prs: [
        {
          number: 70,
          author: 'alice',
          limitedAt: Date.parse(after2),
          waitMinutes: 10,
          attempts: counted.attempts,
          lastRequestAt: counted.lastRequestAt,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        {
          number: 71,
          author: 'alice',
          limitedAt: Date.parse(after1),
          waitMinutes: 10,
          attempts: 0,
          lastRequestAt: null,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
      ],
    });
    expect(inFlightPlan.decisions.find(d => d.number === 70)?.state).toBe('in-flight');
    expect(inFlightPlan.decisions.find(d => d.number === 71)?.state).toBe('waiting (author busy)');
    expect(inFlightPlan.toLabelStuck).toEqual([]);

    // Once LOST_TRIGGER_MIN has elapsed without a new status, 3rd attempt becomes stuck (and adds label once)
    const stuckPlan = planQueueActions({
      now: Date.parse(after3) + LOST_TRIGGER_MIN * MIN_MS,
      prs: [
        {
          number: 70,
          author: 'alice',
          limitedAt: Date.parse(after2),
          waitMinutes: 10,
          attempts: counted.attempts,
          lastRequestAt: counted.lastRequestAt,
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: false,
        },
        {
          number: 72,
          author: 'bob',
          limitedAt: Date.parse(after2),
          waitMinutes: 10,
          attempts: 3,
          lastRequestAt: Date.parse(after3),
          paused: false,
          hasPriorityLabel: false,
          hasStuckLabel: true,
        },
      ],
    });
    expect(stuckPlan.decisions.find(d => d.number === 70)?.state).toBe('stuck');
    expect(stuckPlan.toLabelStuck.map(p => p.number)).toEqual([70]);

    // A new SHA resets shaFirstSeen, so older comments no longer count
    const newShaFirstSeen = Date.parse(after3) + 60 * MIN_MS;
    const resetCount = analyzeComments(comments, newShaFirstSeen);
    expect(resetCount.attempts).toBe(0);
    expect(resetCount.lastRequestAt).toBeNull();
  });

  it('skips draft, locked, bot, missing user, pause, and body ignore, while respecting resume and ignoring bot text', () => {
    expect(skipReasonForPr({ draft: true, locked: false, user: { login: 'a', type: 'User' } })).toBe('draft');
    expect(skipReasonForPr({ draft: false, locked: true, user: { login: 'a', type: 'User' } })).toBe('locked');
    expect(skipReasonForPr({ draft: false, locked: false, user: { login: 'dependabot[bot]', type: 'Bot' } })).toBe('bot');
    expect(skipReasonForPr({ draft: false, locked: false, user: { login: 'helper[bot]', type: 'User' } })).toBe('bot');
    expect(skipReasonForPr({ draft: false, locked: false, user: null })).toBe('missing-user');
    expect(skipReasonForPr({ draft: false, locked: false, user: { login: 'alice', type: 'User' } })).toBeNull();

    expect(isPrBodyIgnored('Please note\n@coderabbitai ignore')).toBe(true);
    expect(isPrBodyIgnored('Regular PR description')).toBe(false);

    // Bot summary containing command syntax does not trigger pause
    const botPauseText = makeSummaryBody() + '\n- `@coderabbitai pause` pauses reviews.';
    const pausedByHuman = analyzeComments(
      [
        { user: { login: CODERABBIT_BOT_LOGIN }, created_at: '2026-12-16T20:05:00Z', body: botPauseText },
        { user: { login: 'alice' }, created_at: '2026-12-16T20:06:00Z', body: '@coderabbitai pause' },
      ],
      BASE_TIME,
      { prAuthor: 'alice' },
    );
    expect(pausedByHuman.paused).toBe(true);

    const resumedByHuman = analyzeComments(
      [
        { user: { login: 'alice' }, created_at: '2026-12-16T20:06:00Z', body: '@coderabbitai pause' },
        { user: { login: CODERABBIT_BOT_LOGIN }, created_at: '2026-12-16T20:07:00Z', body: botPauseText },
        { user: { login: 'alice' }, created_at: '2026-12-16T20:08:00Z', body: '@coderabbitai resume' },
      ],
      BASE_TIME,
      { prAuthor: 'alice' },
    );
    expect(resumedByHuman.paused).toBe(false);
  });

  it('rejects untrusted commenters, ignores fenced/quoted/prose commands, and counts multiline review requests', () => {
    const after1 = new Date(BASE_TIME + 5 * MIN_MS).toISOString();
    const after2 = new Date(BASE_TIME + 10 * MIN_MS).toISOString();
    const after3 = new Date(BASE_TIME + 15 * MIN_MS).toISOString();
    const after4 = new Date(BASE_TIME + 20 * MIN_MS).toISOString();

    const result = analyzeComments(
      [
        // Untrusted drive-by user cannot pause or inflate attempt counts
        { user: { login: 'stranger' }, author_association: 'NONE', created_at: after1, body: '@coderabbitai pause' },
        { user: { login: 'stranger' }, author_association: 'NONE', created_at: after1, body: '@coderabbitai review' },
        // CodeRabbit itself is ignored for command counting even if it echoes the review command
        { user: { login: CODERABBIT_BOT_LOGIN }, created_at: after1, body: '@coderabbitai review' },
        // Fenced code blocks, blockquotes, and pause prose from authorized actors do not pause
        {
          user: { login: 'alice' },
          created_at: after2,
          body: '```md\n@coderabbitai pause\n```\n> @coderabbitai pause\n@coderabbitai pause is mentioned in prose',
        },
        // Multiline human review request from PR author counts
        {
          user: { login: 'alice' },
          created_at: after3,
          body: 'Addressed review feedback.\n@coderabbitai review',
        },
        // Maintainer (COLLABORATOR) review request counts
        {
          user: { login: 'maintainer' },
          author_association: 'COLLABORATOR',
          created_at: after4,
          body: '@coderabbitai full review',
        },
      ],
      BASE_TIME,
      { prAuthor: 'alice' },
    );

    expect(result.paused).toBe(false);
    expect(result.attempts).toBe(2);
    expect(result.lastRequestAt).toBe(Date.parse(after4));
  });
});

describe('coderabbit-queue main()', () => {
  let tmpDir: string;
  const log = vi.fn();

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-cr-queue-'));
    log.mockClear();
    vi.stubGlobal('fetch', async () => {
      throw new Error('Tests must use injected fetchImpl.');
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('dry run performs zero write calls and writes $GITHUB_STEP_SUMMARY', async () => {
    const summaryFile = path.join(tmpDir, 'summary.md');
    const writes: string[] = [];
    const now = BASE_TIME + 80 * MIN_MS;

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') writes.push(`${method} ${String(url)}`);

      if (String(url).endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([
          { number: 10, user: { login: 'alice', type: 'User' }, draft: false, locked: false, labels: [], body: '', head: { sha: 'sha10' } },
          { number: 11, user: { login: 'bob', type: 'User' }, draft: false, locked: false, labels: [], body: '', head: { sha: 'sha11' } },
          { number: 12, user: { login: 'alice', type: 'User' }, draft: false, locked: false, labels: [{ name: 'CodeRabbit:Priority' }], body: '', head: { sha: 'sha12' } },
          { number: 13, user: { login: 'eve', type: 'User' }, draft: false, locked: false, labels: [], body: '', head: { sha: 'sha13' } },
          { number: 14, user: { login: 'frank', type: 'User' }, draft: false, locked: false, labels: [], body: '', head: { sha: 'sha14' } },
        ]);
      }
      if (String(url).includes('/commits/sha10/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME).toISOString() }]);
      }
      if (String(url).includes('/commits/sha11/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_COMPLETED, created_at: new Date(BASE_TIME).toISOString() }]);
      }
      if (String(url).includes('/commits/sha12/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME + MIN_MS).toISOString() }]);
      }
      if (String(url).includes('/commits/sha13/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME).toISOString() }]);
      }
      if (String(url).includes('/commits/sha14/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: 'Queued by vendor', created_at: new Date(BASE_TIME).toISOString() }]);
      }
      if (String(url).includes('/issues/10/comments') || String(url).includes('/issues/12/comments')) {
        return makeResponse([
          {
            user: { login: CODERABBIT_BOT_LOGIN },
            created_at: new Date(BASE_TIME).toISOString(),
            body: makeSummaryBody({ waitLine: '> **Next included review available in 10 minutes.**' }),
          },
        ]);
      }
      if (String(url).includes('/issues/13/comments')) {
        return makeResponse([
          {
            user: { login: CODERABBIT_BOT_LOGIN },
            created_at: new Date(BASE_TIME).toISOString(),
            body: makeSummaryBody({ waitLine: 'Next included review available soon.' }),
          },
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${String(url)}`);
    });

    await main({
      env: { GITHUB_REPOSITORY: 'example/glide', GITHUB_STEP_SUMMARY: summaryFile },
      fetchImpl,
      now,
      log,
    });

    expect(writes).toEqual([]);
    expect(PRIORITY_LABEL).toBe('coderabbit:priority');
    const summaryText = fs.readFileSync(summaryFile, 'utf8');
    expect(summaryText).toContain('| #10 | @alice | queued |');
    expect(summaryText).toContain('| #11 | @bob | completed |');
    expect(summaryText).toContain('| #12 | @alice | ready (dry-run) |');
    expect(summaryText).toContain('| #13 | @eve | ready (dry-run) |');
    expect(summaryText).toContain('| #14 | @frank | unknown |');
    expect(summaryText).toContain('### Unparsed Wait Lines');
    expect(summaryText).toContain('- PR #13: `Next included review available soon.`');
    expect(summaryText).toContain('### Unrecognized CodeRabbit Statuses');
    expect(summaryText).toContain('- `Queued by vendor`');
  });

  it('live run posts @coderabbitai review up to MAX_TRIGGERS_PER_RUN, manages stuck labels, paginates, and hides tokens', async () => {
    const now = BASE_TIME + 120 * MIN_MS;
    const calls: Array<{ method: string; url: string; body?: string }> = [];

    // 6 independent eligible authors + 1 stuck PR + 1 completed PR carrying stuck label
    const pulls = Array.from({ length: 6 }, (_, i) => ({
      number: 100 + i,
      user: { login: `dev${i}`, type: 'User' },
      draft: false,
      locked: false,
      labels: [],
      body: '',
      head: { sha: `sha${100 + i}` },
    }));
    pulls.push(
      {
        number: 200,
        user: { login: 'stuckdev', type: 'User' },
        draft: false,
        locked: false,
        labels: [],
        body: '',
        head: { sha: 'sha200' },
      },
      {
        number: 201,
        user: { login: 'cleandev', type: 'User' },
        draft: false,
        locked: false,
        labels: [{ name: 'CodeRabbit:Stuck' }],
        body: '',
        head: { sha: 'sha201' },
      },
    );

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      calls.push({ method, url: u, body: typeof init?.body === 'string' ? init.body : undefined });

      if (method === 'GET' && u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse(pulls);
      }

      // Paginated statuses for PR #100
      if (method === 'GET' && u === 'https://api.github.com/repos/example/glide/commits/sha100/statuses?per_page=100') {
        return makeResponse(
          [{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME + 5 * MIN_MS).toISOString() }],
          { headers: { Link: '<https://api.github.com/repos/example/glide/commits/sha100/statuses?per_page=100&page=2>; rel="next"' } },
        );
      }
      if (method === 'GET' && u === 'https://api.github.com/repos/example/glide/commits/sha100/statuses?per_page=100&page=2') {
        return makeResponse([
          { context: CODERABBIT_CONTEXT, description: STATUS_IN_PROGRESS, created_at: new Date(BASE_TIME).toISOString() },
        ]);
      }

      const shaMatch = u.match(/\/commits\/sha(\d+)\/statuses/);
      if (method === 'GET' && shaMatch) {
        const prNum = Number(shaMatch[1]);
        if (prNum === 201) {
          return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_COMPLETED, created_at: new Date(BASE_TIME).toISOString() }]);
        }
        // Reverse limitedAt order for 101..105 so FIFO picks 105,104,103,102,100 (or oldest first)
        const offsetMin = prNum === 200 ? 1 : (106 - prNum);
        return makeResponse([
          { context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME + offsetMin * MIN_MS).toISOString() },
        ]);
      }

      // Paginated comments for PR #100
      if (method === 'GET' && u === 'https://api.github.com/repos/example/glide/issues/100/comments?per_page=100') {
        return makeResponse([], {
          headers: { Link: '<https://api.github.com/repos/example/glide/issues/100/comments?per_page=100&page=2>; rel="next"' },
        });
      }
      if (method === 'GET' && u === 'https://api.github.com/repos/example/glide/issues/100/comments?per_page=100&page=2') {
        return makeResponse([
          {
            user: { login: CODERABBIT_BOT_LOGIN },
            created_at: new Date(BASE_TIME + 5 * MIN_MS).toISOString(),
            body: makeSummaryBody({ waitLine: '> **Next included review available in 5 minutes.**' }),
          },
        ]);
      }

      const cmtMatch = u.match(/\/issues\/(\d+)\/comments/);
      if (method === 'GET' && cmtMatch) {
        const prNum = Number(cmtMatch[1]);
        const list = [
          {
            user: { login: CODERABBIT_BOT_LOGIN },
            created_at: new Date(BASE_TIME + 2 * MIN_MS).toISOString(),
            body: makeSummaryBody({ waitLine: '> **Next included review available in 5 minutes.**' }),
          },
        ];
        if (prNum === 200) {
          for (let attempt = 1; attempt <= 3; attempt += 1) {
            list.push({
              user: { login: 'stuckdev' },
              created_at: new Date(BASE_TIME + (2 + attempt * 5) * MIN_MS).toISOString(),
              body: REVIEW_COMMAND_BODY,
            });
          }
        }
        return makeResponse(list);
      }

      if (method === 'POST' || method === 'DELETE') {
        return makeResponse({}, { status: method === 'DELETE' ? 404 : 201 });
      }
      throw new Error(`Unexpected request: ${method} ${u}`);
    });

    const result = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', LIVE: 'true', GITHUB_TOKEN: 'secret-token' },
      fetchImpl,
      now,
      log,
    });

    const commentPosts = calls.filter(c => c.method === 'POST' && c.url.endsWith('/comments'));
    expect(commentPosts).toHaveLength(MAX_TRIGGERS_PER_RUN);
    // Oldest limitedAt first: #105 (+1m), #104 (+2m), #103 (+3m), #102 (+4m), #100 (+5m); #101 (+5m, higher #) deferred
    expect(commentPosts.map(c => c.url.match(/\/issues\/(\d+)\//)?.[1])).toEqual(['105', '104', '103', '102', '100']);
    for (const post of commentPosts) {
      expect(JSON.parse(post.body!)).toEqual({ body: REVIEW_COMMAND_BODY });
    }
    expect(result.summary).toContain('| #101 | @dev1 | deferred |');

    const labelPosts = calls.filter(c => c.method === 'POST' && c.url.endsWith('/labels'));
    expect(labelPosts).toHaveLength(1);
    expect(labelPosts[0].url).toContain('/issues/200/labels');
    expect(JSON.parse(labelPosts[0].body!)).toEqual({ labels: [STUCK_LABEL] });

    const labelDeletes = calls.filter(c => c.method === 'DELETE');
    expect(labelDeletes).toHaveLength(1);
    expect(labelDeletes[0].url).toContain(`/issues/201/labels/${encodeURIComponent(STUCK_LABEL)}`);

    // Never leak token on HTTP failures
    const secret = 'ghp_super_secret_token';
    await expect(
      main({
        env: { GITHUB_REPOSITORY: 'example/glide', GITHUB_TOKEN: secret },
        fetchImpl: (async () => makeResponse({}, { status: 500 })) as unknown as typeof fetch,
        now,
        log,
      }),
    ).rejects.toSatisfy((err: Error) => err.message.includes('HTTP 500') && !err.message.includes(secret));
  });

  it('scopes execution with ONLY_PR, rejects invalid ONLY_PR without fetching, and warns at 100 open PRs', async () => {
    const fetchSpy = vi.fn<typeof fetch>();

    expect(parseOnlyPr('')).toBeNull();
    expect(parseOnlyPr('   ')).toBeNull();
    expect(parseOnlyPr(undefined)).toBeNull();

    for (const bad of ['abc', '#186', '186; rm -rf /', '0', '-5']) {
      expect(() => parseOnlyPr(bad)).toThrow(/Invalid ONLY_PR/);
      await expect(
        main({ env: { GITHUB_REPOSITORY: 'example/glide', ONLY_PR: bad }, fetchImpl: fetchSpy, log }),
      ).rejects.toThrow(/Invalid ONLY_PR/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    const pulls100 = Array.from({ length: 100 }, (_, i) => ({
      number: i + 1,
      user: { login: `u${i + 1}`, type: 'User' },
      draft: false,
      locked: false,
      labels: [],
      body: '',
      head: { sha: `sha${i + 1}` },
    }));

    const scopedCalls: string[] = [];
    const res = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', ONLY_PR: '42' },
      fetchImpl: (async (url: string) => {
        scopedCalls.push(url);
        if (url.endsWith('/pulls?state=open&per_page=100')) return makeResponse(pulls100);
        if (url.includes('/commits/sha42/statuses')) {
          return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_COMPLETED, created_at: new Date(BASE_TIME).toISOString() }]);
        }
        throw new Error(`Should not inspect other PRs: ${url}`);
      }) as unknown as typeof fetch,
      now: BASE_TIME,
      log,
    });

    expect(scopedCalls).toHaveLength(2);
    expect(res.summary).toContain('PR #42 only');
    expect(res.summary).toContain('PRs past 100 were not scanned');
  });

  it('removes stale stuck labels on new rate-limited SHAs, paused PRs, and drafts', async () => {
    const now = BASE_TIME + 80 * MIN_MS;
    const deleted: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method === 'GET' && u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([
          { number: 301, user: { login: 'a', type: 'User' }, draft: true, locked: false, labels: [{ name: STUCK_LABEL }], body: '', head: { sha: 's301' } },
          { number: 302, user: { login: 'b', type: 'User' }, draft: false, locked: false, labels: [{ name: STUCK_LABEL }], body: '', head: { sha: 's302' } },
          { number: 303, user: { login: 'c', type: 'User' }, draft: false, locked: false, labels: [{ name: STUCK_LABEL }], body: '', head: { sha: 's303' } },
        ]);
      }
      if (method === 'GET' && (u.includes('/commits/s302/statuses') || u.includes('/commits/s303/statuses'))) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME).toISOString() }]);
      }
      if (method === 'GET' && u.includes('/issues/302/comments')) {
        return makeResponse([
          { user: { login: CODERABBIT_BOT_LOGIN }, created_at: new Date(BASE_TIME).toISOString(), body: makeSummaryBody({ waitLine: '> **Next included review available in 5 minutes.**' }) },
          { user: { login: 'b' }, created_at: new Date(BASE_TIME + MIN_MS).toISOString(), body: '@coderabbitai pause' },
        ]);
      }
      if (method === 'GET' && u.includes('/issues/303/comments')) {
        return makeResponse([
          { user: { login: CODERABBIT_BOT_LOGIN }, created_at: new Date(BASE_TIME).toISOString(), body: makeSummaryBody({ waitLine: '> **Next included review available in 5 minutes.**' }) },
        ]);
      }
      if (method === 'POST') return makeResponse({}, { status: 201 });
      if (method === 'DELETE') {
        deleted.push(u);
        return makeResponse({}, { status: 200 });
      }
      throw new Error(`Unexpected: ${method} ${u}`);
    });

    const res = await main({ env: { GITHUB_REPOSITORY: 'example/glide', LIVE: 'true' }, fetchImpl, now, log });
    expect(res.toRemoveStuckLabel).toEqual([301, 302, 303]);
    expect(deleted).toHaveLength(3);
  });

  it('isolates per-PR API errors so other authors still trigger and GITHUB_STEP_SUMMARY still writes', async () => {
    const summaryFile = path.join(tmpDir, 'error-summary.md');
    const now = BASE_TIME + 80 * MIN_MS;
    const triggered: string[] = [];

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method === 'GET' && u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([
          { number: 401, user: { login: 'broken', type: 'User' }, draft: false, locked: false, labels: [], body: '', head: { sha: 's401' } },
          { number: 402, user: { login: 'healthy', type: 'User' }, draft: false, locked: false, labels: [], body: '', head: { sha: 's402' } },
        ]);
      }
      if (method === 'GET' && u.includes('/commits/s401/statuses')) {
        return makeResponse({}, { status: 500 });
      }
      if (method === 'GET' && u.includes('/commits/s402/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME).toISOString() }]);
      }
      if (method === 'GET' && u.includes('/issues/402/comments')) {
        return makeResponse([
          { user: { login: CODERABBIT_BOT_LOGIN }, created_at: new Date(BASE_TIME).toISOString(), body: makeSummaryBody({ waitLine: '> **Next included review available in 5 minutes.**' }) },
        ]);
      }
      if (method === 'POST' && u.includes('/issues/402/comments')) {
        triggered.push(u);
        return makeResponse({}, { status: 201 });
      }
      throw new Error(`Unexpected: ${method} ${u}`);
    });

    await expect(
      main({ env: { GITHUB_REPOSITORY: 'example/glide', LIVE: 'true', GITHUB_STEP_SUMMARY: summaryFile }, fetchImpl, now, log }),
    ).rejects.toThrow(/HTTP 500/);

    expect(triggered).toHaveLength(1);
    const written = fs.readFileSync(summaryFile, 'utf8');
    expect(written).toContain('| #401 | @broken | error |');
    expect(written).toContain('| #402 | @healthy | triggered |');
    expect(written).toContain('### Errors');
  });

  it('ONLY_PR checks same-author siblings for newer rate limits and falls back to GET /pulls/{n} past page 1', async () => {
    const now = BASE_TIME + 20 * MIN_MS;
    const writes: string[] = [];

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method !== 'GET') writes.push(`${method} ${u}`);
      if (u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([
          // Newer sibling PR by same author still in cooldown until BASE_TIME + 52m
          { number: 502, user: { login: 'alice', type: 'User' }, draft: false, locked: false, labels: [], body: '', head: { sha: 's502' } },
        ]);
      }
      // Target PR #501 is absent from page 1 and fetched via single-PR fallback
      if (u.endsWith('/pulls/501')) {
        return makeResponse({
          number: 501,
          state: 'open',
          user: { login: 'alice', type: 'User' },
          draft: false,
          locked: false,
          labels: [],
          body: '',
          head: { sha: 's501' },
        });
      }
      if (u.includes('/commits/s501/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME).toISOString() }]);
      }
      if (u.includes('/commits/s502/statuses')) {
        return makeResponse([{ context: CODERABBIT_CONTEXT, description: STATUS_RATE_LIMITED, created_at: new Date(BASE_TIME + 15 * MIN_MS).toISOString() }]);
      }
      if (u.includes('/issues/501/comments')) {
        return makeResponse([
          { user: { login: CODERABBIT_BOT_LOGIN }, created_at: new Date(BASE_TIME).toISOString(), body: makeSummaryBody({ waitLine: '> **Next included review available in 5 minutes.**' }) },
        ]);
      }
      if (u.includes('/issues/502/comments')) {
        return makeResponse([
          { user: { login: CODERABBIT_BOT_LOGIN }, created_at: new Date(BASE_TIME + 15 * MIN_MS).toISOString(), body: makeSummaryBody({ waitLine: '> **Next included review available in 35 minutes.**' }) },
        ]);
      }
      throw new Error(`Unexpected: ${method} ${u}`);
    });

    const res = await main({ env: { GITHUB_REPOSITORY: 'example/glide', LIVE: 'true', ONLY_PR: '501' }, fetchImpl, now, log });
    expect(writes).toEqual([]);
    expect(res.plan.toTrigger).toEqual([]);
    expect(res.summary).toContain('| #501 | @alice | waiting |');
    expect(res.summary).not.toContain('#502');
  });
});
