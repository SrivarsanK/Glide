import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOT_UNASSIGN_DAYS,
  MS_PER_DAY,
  REMIND_DAYS,
  UNASSIGNED_MARKER,
  UNASSIGN_DAYS,
  analyzeAssigneeTimeline,
  buildReminderMarker,
  main,
  parseOnlyIssue,
  renderReminderComment,
  renderUnassignedComment,
} from '../../scripts/stale-assignments.mjs';

function makeResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  const status = init.status ?? 200;
  const headers = new Headers(init.headers);
  if (status === 204) {
    return new Response(null, { status, headers });
  }
  headers.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers });
}

const BASE_TIME = Date.parse('2026-12-10T09:00:00Z');

describe('stale-assignments timeline evaluation', () => {
  it('tracks human 5-day reminders, 7-day unassignments, comment resets, and bot 2-day timeouts', () => {
    const issue = {
      number: 188,
      created_at: new Date(BASE_TIME - 2 * MS_PER_DAY).toISOString(),
      assignees: [
        { login: 'alice', type: 'User' },
        { login: 'swe-agent[bot]', type: 'Bot' },
        { login: 'SrivarsanK', type: 'User' },
      ],
    };

    const timelineEvents = [
      // Pre-assignment comment should not extend the post-assignment window
      { event: 'commented', user: { login: 'alice' }, created_at: new Date(BASE_TIME - MS_PER_DAY).toISOString(), body: 'I would like to work on this' },
      { event: 'assigned', assignee: { login: 'alice' }, created_at: new Date(BASE_TIME).toISOString() },
      { event: 'assigned', assignee: { login: 'swe-agent[bot]' }, created_at: new Date(BASE_TIME).toISOString() },
    ];

    // Day 1.5: both active, owner skipped
    const day1 = analyzeAssigneeTimeline({
      issue,
      timelineEvents,
      repoOwner: 'SrivarsanK',
      now: BASE_TIME + 1.5 * MS_PER_DAY,
    });
    expect(day1.map(r => [r.login, r.action])).toEqual([
      ['alice', 'active'],
      ['swe-agent[bot]', 'active'],
      ['SrivarsanK', 'skip-owner'],
    ]);

    // Day 2: bot unassigned, human still active
    const day2 = analyzeAssigneeTimeline({
      issue,
      timelineEvents,
      repoOwner: 'SrivarsanK',
      now: BASE_TIME + BOT_UNASSIGN_DAYS * MS_PER_DAY,
    });
    expect(day2.find(r => r.login === 'swe-agent[bot]')?.action).toBe('unassign');
    expect(day2.find(r => r.login === 'alice')?.action).toBe('active');

    // Day 5: human gets reminder
    const day5 = analyzeAssigneeTimeline({
      issue,
      timelineEvents,
      repoOwner: 'SrivarsanK',
      now: BASE_TIME + REMIND_DAYS * MS_PER_DAY,
    });
    expect(day5.find(r => r.login === 'alice')?.action).toBe('remind');

    // Day 6 with reminder posted: does not remind twice
    const withReminder = [
      ...timelineEvents,
      {
        event: 'commented',
        user: { login: 'github-actions[bot]' },
        created_at: new Date(BASE_TIME + 5.1 * MS_PER_DAY).toISOString(),
        body: renderReminderComment('alice'),
      },
    ];
    const day6 = analyzeAssigneeTimeline({
      issue,
      timelineEvents: withReminder,
      repoOwner: 'SrivarsanK',
      now: BASE_TIME + 6 * MS_PER_DAY,
    });
    expect(day6.find(r => r.login === 'alice')?.action).toBe('already-reminded');

    // Day 6 comment by assignee resets activity clock cleanly
    const withHumanReply = [
      ...withReminder,
      {
        event: 'commented',
        user: { login: 'alice' },
        created_at: new Date(BASE_TIME + 6 * MS_PER_DAY).toISOString(),
        body: 'Still working on tests, PR coming tomorrow.',
      },
    ];
    const day8AfterReply = analyzeAssigneeTimeline({
      issue,
      timelineEvents: withHumanReply,
      repoOwner: 'SrivarsanK',
      now: BASE_TIME + 8 * MS_PER_DAY,
    });
    expect(day8AfterReply.find(r => r.login === 'alice')?.action).toBe('active');

    // Without reply, Day 7 triggers unassign
    const day7 = analyzeAssigneeTimeline({
      issue,
      timelineEvents: withReminder,
      repoOwner: 'SrivarsanK',
      now: BASE_TIME + UNASSIGN_DAYS * MS_PER_DAY,
    });
    expect(day7.find(r => r.login === 'alice')?.action).toBe('unassign');
  });

  it('protects assignees with an open draft or ready PR while ignoring drive-by PRs from others', () => {
    const issue = {
      number: 119,
      created_at: new Date(BASE_TIME).toISOString(),
      assignees: [
        { login: 'alice', type: 'User' },
        { login: 'bob', type: 'User' },
      ],
    };

    const openPrsByIssue = new Map([
      [119, [{ number: 147, author: 'alice', draft: true }]],
    ]);
    const timelineEvents = [
      { event: 'assigned', assignee: { login: 'alice' }, created_at: new Date(BASE_TIME).toISOString() },
      { event: 'assigned', assignee: { login: 'bob' }, created_at: new Date(BASE_TIME).toISOString() },
      // Drive-by PR by charlie should NOT shield inactive bob
      {
        event: 'cross-referenced',
        source: {
          type: 'issue',
          issue: { number: 199, state: 'open', pull_request: {}, user: { login: 'charlie' } },
        },
      },
      // Cross-referenced open PR by bob WOULD protect bob only if bob authored it (not here)
    ];

    const outcomes = analyzeAssigneeTimeline({
      issue,
      timelineEvents,
      openPrsByIssue,
      repoOwner: 'SrivarsanK',
      now: BASE_TIME + 10 * MS_PER_DAY,
    });
    expect(outcomes.find(r => r.login === 'alice')).toEqual({
      login: 'alice',
      isBot: false,
      action: 'active-pr',
      prNumbers: [147],
    });
    expect(outcomes.find(r => r.login === 'bob')?.action).toBe('unassign');

    // Also verify cross-referenced PR alone shields assignee when authored by them
    const crossRefOnly = analyzeAssigneeTimeline({
      issue: {
        number: 120,
        created_at: new Date(BASE_TIME).toISOString(),
        assignees: [{ login: 'charlie', type: 'User' }],
      },
      timelineEvents: [
        { event: 'assigned', assignee: { login: 'charlie' }, created_at: new Date(BASE_TIME).toISOString() },
        {
          event: 'cross-referenced',
          source: {
            type: 'issue',
            issue: {
              number: 199,
              state: 'open',
              pull_request: {},
              repository: { full_name: 'SrivarsanK/Glide' },
              user: { login: 'charlie' },
            },
          },
        },
      ],
      openPrsByIssue: new Map(),
      repoOwner: 'SrivarsanK',
      repo: 'SrivarsanK/Glide',
      now: BASE_TIME + 12 * MS_PER_DAY,
    });
    expect(crossRefOnly[0]).toEqual({
      login: 'charlie',
      isBot: false,
      action: 'active-pr',
      prNumbers: [199],
    });

    // Foreign-repo cross-referenced PR and non-bot reminder marker comment do NOT shield or suppress reminders
    const spoofed = analyzeAssigneeTimeline({
      issue: {
        number: 121,
        created_at: new Date(BASE_TIME).toISOString(),
        assignees: [{ login: 'mallory', type: 'User' }],
      },
      timelineEvents: [
        { event: 'assigned', assignee: { login: 'mallory' }, created_at: new Date(BASE_TIME).toISOString() },
        {
          event: 'cross-referenced',
          source: {
            type: 'issue',
            issue: {
              number: 5,
              state: 'open',
              pull_request: {},
              repository_url: 'https://api.github.com/repos/mallory/Glide',
              user: { login: 'mallory' },
            },
          },
        },
        {
          event: 'commented',
          user: { login: 'stranger' },
          created_at: new Date(BASE_TIME + 5.1 * MS_PER_DAY).toISOString(),
          body: buildReminderMarker('mallory'),
        },
      ],
      openPrsByIssue: new Map(),
      repoOwner: 'SrivarsanK',
      repo: 'SrivarsanK/Glide',
      now: BASE_TIME + 5.5 * MS_PER_DAY,
    });
    expect(spoofed[0]?.action).toBe('remind');

    // Comments stay em-dash-free
    const reminderText = renderReminderComment('alice');
    expect(reminderText).toContain(buildReminderMarker('alice'));
    expect(reminderText).not.toContain('\u2014');

    const unassignText = renderUnassignedComment([
      { login: 'alice', isBot: false },
      { login: 'swe[bot]', isBot: true },
    ]);
    expect(unassignText).toContain(UNASSIGNED_MARKER);
    expect(unassignText).not.toContain('\u2014');
  });
});

describe('stale-assignments main()', () => {
  let tmpDir: string;
  const log = vi.fn();

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-stale-'));
    log.mockClear();
    vi.stubGlobal('fetch', async () => {
      throw new Error('Tests must use injected fetchImpl.');
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('skips PRs, keep-assigned, and locked issues in dry-run and writes summary', async () => {
    const summaryFile = path.join(tmpDir, 'summary.md');
    const writes: string[] = [];

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method !== 'GET') writes.push(`${method} ${u}`);

      if (u.endsWith('/issues?state=open&assignee=*&per_page=100')) {
        return makeResponse([
          { number: 189, pull_request: {}, assignees: [{ login: 'alice', type: 'User' }], labels: [] },
          { number: 10, assignees: [{ login: 'alice', type: 'User' }], labels: [{ name: 'Keep-Assigned' }], locked: false },
          { number: 11, assignees: [{ login: 'bob', type: 'User' }], labels: [], locked: true },
          {
            number: 12,
            created_at: new Date(BASE_TIME).toISOString(),
            assignees: [{ login: 'carol', type: 'User' }],
            labels: [],
            locked: false,
          },
        ]);
      }
      if (u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([]);
      }
      if (u.endsWith('/issues/12/timeline?per_page=100')) {
        return makeResponse([
          { event: 'assigned', assignee: { login: 'carol' }, created_at: new Date(BASE_TIME).toISOString() },
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${u}`);
    });

    const res = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', GITHUB_STEP_SUMMARY: summaryFile },
      fetchImpl,
      now: BASE_TIME + 5.5 * MS_PER_DAY,
      log,
    });

    expect(writes).toEqual([]);
    expect(res.reminded).toEqual([{ issue: 12, login: 'carol' }]);
    const summaryText = fs.readFileSync(summaryFile, 'utf8');
    expect(summaryText).toContain('skipped (keep-assigned)');
    expect(summaryText).toContain('skipped (locked)');
    expect(summaryText).toContain('@carol: remind');
    expect(summaryText).not.toContain('#189');
  });

  it('live run posts reminders, batch-unassigns stale humans and bots, honors ONLY_ISSUE, and hides tokens', async () => {
    const writes: Array<{ method: string; url: string; body?: string }> = [];

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method !== 'GET') {
        writes.push({ method, url: u, body: typeof init?.body === 'string' ? init.body : undefined });
        return makeResponse({}, { status: method === 'DELETE' ? 200 : 201 });
      }
      if (u.endsWith('/issues?state=open&assignee=*&per_page=100')) {
        return makeResponse([
          {
            number: 20,
            created_at: new Date(BASE_TIME).toISOString(),
            assignees: [
              { login: 'alice', type: 'User' },
              { login: 'bot[bot]', type: 'Bot' },
              { login: 'carol', type: 'User' },
            ],
            labels: [],
            locked: false,
          },
          {
            number: 21,
            created_at: new Date(BASE_TIME).toISOString(),
            assignees: [{ login: 'dave', type: 'User' }],
            labels: [],
            locked: false,
          },
        ]);
      }
      if (u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([]);
      }
      if (u.endsWith('/issues/20/timeline?per_page=100')) {
        return makeResponse([
          { event: 'assigned', assignee: { login: 'alice' }, created_at: new Date(BASE_TIME).toISOString() },
          { event: 'assigned', assignee: { login: 'bot[bot]' }, created_at: new Date(BASE_TIME + 5 * MS_PER_DAY).toISOString() },
          { event: 'assigned', assignee: { login: 'carol' }, created_at: new Date(BASE_TIME + 2 * MS_PER_DAY).toISOString() },
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${u}`);
    });

    const result = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', LIVE: 'true', ONLY_ISSUE: '20', GITHUB_TOKEN: 'tok' },
      fetchImpl,
      now: BASE_TIME + 7.5 * MS_PER_DAY,
      log,
    });

    expect(result.reminded).toEqual([{ issue: 20, login: 'carol' }]);
    expect(result.unassigned).toEqual([{ issue: 20, logins: ['alice', 'bot[bot]'] }]);
    expect(writes.map(w => `${w.method} ${new URL(w.url).pathname}`)).toEqual([
      'POST /repos/example/glide/issues/20/comments',
      'DELETE /repos/example/glide/issues/20/assignees',
      'POST /repos/example/glide/issues/20/comments',
    ]);
    expect(JSON.parse(writes[1].body!)).toEqual({ assignees: ['alice', 'bot[bot]'] });

    // Validation & secret protection
    const fetchSpy = vi.fn<typeof fetch>();
    expect(parseOnlyIssue('')).toBeNull();
    expect(parseOnlyIssue(undefined)).toBeNull();
    for (const bad of ['abc', '0', '-1', '12; ls']) {
      expect(() => parseOnlyIssue(bad)).toThrow(/ONLY_ISSUE/);
      await expect(
        main({ env: { GITHUB_REPOSITORY: 'example/glide', ONLY_ISSUE: bad }, fetchImpl: fetchSpy, log }),
      ).rejects.toThrow(/ONLY_ISSUE/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    const secret = 'ghp_stale_secret_token';
    await expect(
      main({
        env: { GITHUB_REPOSITORY: 'example/glide', GITHUB_TOKEN: secret },
        fetchImpl: (async () => makeResponse({}, { status: 500 })) as unknown as typeof fetch,
        log,
      }),
    ).rejects.toSatisfy((err: Error) => err.message.includes('HTTP 500') && !err.message.includes(secret));
  });
});
