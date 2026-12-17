import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DUPLICATE_LABEL,
  GUARD_MARKER,
  MAX_LINKED_ISSUES,
  NEEDS_TRIAGE_LABEL,
  POTENTIAL_DUPLICATE_LABEL,
  classifyActor,
  computeFileOverlap,
  evaluatePrCollisions,
  extractLinkedIssues,
  filterMeaningfulFiles,
  isBotUser,
  isIgnoredOverlapFile,
  isMinorDocOrTypoPr,
  main,
  renderGuardComment,
  renderResolvedComment,
} from '../../scripts/pr-collision-guard.mjs';

function makeResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  const status = init.status ?? 200;
  const headers = new Headers(init.headers);
  if (status === 204) {
    return new Response(null, { status, headers });
  }
  headers.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers });
}

describe('pr-collision-guard parsers and classifiers', () => {
  it('extracts linked issues from closing keywords, chains, URLs, and Related Issues while stripping noise', () => {
    const body = [
      '## Description',
      '<!-- Link to any open issues this PR addresses, e.g. Fixes #123 -->',
      'Mentions #999 in description without closing keyword, plus `fixes #888` inline.',
      'Unclosed `backtick on line one',
      'Fixes #42',
      '```md',
      'Closes #777',
      '```',
      '~~~sh',
      'Resolves #666',
      '~~~',
      'Also closed: #12, #13, and #14 & https://github.com/SrivarsanK/Glide/issues/188.',
      'Ignores other/repo#555 and https://github.com/other/repo/issues/444.',
      '',
      '## Related Issues',
      'Closes #<!-- issue number -->',
      'Follows PR #180 and pull request #181.',
      '- #175',
      '- SrivarsanK/Glide#172',
      '',
      '## Verification Checklist',
      '- #333 should not match outside Related Issues',
    ].join('\n');

    expect(extractLinkedIssues(body, 'fix(cli): resolve #7', 'SrivarsanK/Glide')).toEqual([
      7, 12, 13, 14, 42, 172, 175, 188,
    ]);

    expect(extractLinkedIssues('Closes #10', '', 'SrivarsanK/Glide')).toEqual([10]);
    expect(extractLinkedIssues('prefixed #20', '', 'SrivarsanK/Glide')).toEqual([]);
    expect(extractLinkedIssues('## Related Issues\nhttps://example.com#123\nfoo#789\n- #190', '', 'SrivarsanK/Glide')).toEqual([190]);

    // Polynomial ReDoS inputs stay linear (< 250ms even on 65KB adversarial bodies)
    const startMs = Date.now();
    expect(extractLinkedIssues(`Fixes #1${' '.repeat(65_000)}`, '', 'SrivarsanK/Glide')).toEqual([1]);
    expect(extractLinkedIssues(`## Related Issues\n${'a'.repeat(65_000)}`, '', 'SrivarsanK/Glide')).toEqual([]);
    expect(extractLinkedIssues(`## Related Issues\n${'a'.repeat(32_000)}/${'a'.repeat(32_000)}`, '', 'SrivarsanK/Glide')).toEqual([]);
    expect(extractLinkedIssues(`## related issues${' '.repeat(65_000)}x\n- #5`, '', 'SrivarsanK/Glide')).toEqual([]);
    expect(Date.now() - startMs).toBeLessThan(250);
  });

  it('classifies trusted bots, external bots, maintainers, and humans accurately', () => {
    expect(isBotUser({ login: 'dependabot[bot]', type: 'Bot' })).toBe(true);
    expect(isBotUser({ login: 'helper[BOT]', type: 'User' })).toBe(true);
    expect(isBotUser({ login: 'alice', type: 'User' })).toBe(false);

    expect(classifyActor({ user: { login: 'dependabot[bot]', type: 'Bot' } }, 'SrivarsanK')).toBe('trusted-bot');
    expect(classifyActor({ user: { login: 'renovate[bot]', type: 'Bot' } }, 'SrivarsanK')).toBe('trusted-bot');
    expect(classifyActor({ user: { login: 'github-actions[bot]', type: 'Bot' } }, 'SrivarsanK')).toBe('trusted-bot');

    expect(classifyActor({ user: { login: 'copilot-swe-agent[bot]', type: 'Bot' } }, 'SrivarsanK')).toBe('external-bot');
    expect(classifyActor({ user: { login: 'auto-fixer', type: 'Bot' } }, 'SrivarsanK')).toBe('external-bot');

    expect(classifyActor({ user: { login: 'SrivarsanK', type: 'User' }, author_association: 'NONE' }, 'SrivarsanK')).toBe('maintainer');
    expect(classifyActor({ user: { login: 'collab', type: 'User' }, author_association: 'MEMBER' }, 'SrivarsanK')).toBe('maintainer');
    expect(classifyActor({ user: { login: 'collab', type: 'User' }, author_association: 'COLLABORATOR' }, 'SrivarsanK')).toBe('maintainer');

    expect(classifyActor({ user: { login: 'alice', type: 'User' }, author_association: 'CONTRIBUTOR' }, 'SrivarsanK')).toBe('human');
  });

  it('filters boilerplate/lockfiles and computes meaningful source-file overlap without false positives', () => {
    expect(isIgnoredOverlapFile('package-lock.json')).toBe(true);
    expect(isIgnoredOverlapFile('packages/core/package-lock.json')).toBe(true);
    expect(isIgnoredOverlapFile('CHANGELOG.md')).toBe(true);
    expect(isIgnoredOverlapFile('README.md')).toBe(true);
    expect(isIgnoredOverlapFile('package.json')).toBe(true);
    expect(isIgnoredOverlapFile('src/__tests__/README.md')).toBe(true);
    expect(isIgnoredOverlapFile('packages/core/package.json')).toBe(false);
    expect(isIgnoredOverlapFile('packages/cli/src/installer.ts')).toBe(false);

    expect(
      filterMeaningfulFiles([
        { filename: 'package-lock.json' },
        { filename: 'CHANGELOG.md' },
        { filename: './packages/cli/src/installer.ts' },
        { filename: 'packages/cli/src/installer.ts' },
      ]),
    ).toEqual(['packages/cli/src/installer.ts']);

    // Duplicate implementation PRs (e.g. PR #180 vs #183 or #167 vs #170) trigger collision
    const dupOverlap = computeFileOverlap(
      ['package-lock.json', 'packages/cli/src/installer.ts', 'packages/cli/src/start.ts', 'src/__tests__/cli.test.ts'],
      ['CHANGELOG.md', 'packages/cli/src/installer.ts', 'packages/cli/src/start.ts', 'src/__tests__/installer.test.ts'],
    );
    expect(dupOverlap.isCollision).toBe(true);
    expect(dupOverlap.overlapping).toEqual(['packages/cli/src/installer.ts', 'packages/cli/src/start.ts']);

    // Unrelated PRs sharing only a centralized test file do not trigger collision
    const sharedTestOnly = computeFileOverlap(
      ['packages/cli/src/mcp.ts', 'src/__tests__/cli.test.ts'],
      ['packages/cli/src/start.ts', 'src/__tests__/cli.test.ts'],
    );
    expect(sharedTestOnly.isCollision).toBe(false);

    // 1-file fix against a 25-file sweeping refactor does not trigger collision
    const bigRefactorFiles = Array.from({ length: 25 }, (_, i) => `packages/core/src/mod-${i}.ts`);
    const oneVsRefactor = computeFileOverlap(['packages/core/src/mod-0.ts'], bigRefactorFiles);
    expect(oneVsRefactor.isCollision).toBe(false);

    // Pure-test PRs modifying the exact same test file do trigger collision
    const pureTests = computeFileOverlap(['src/__tests__/cli.test.ts'], ['src/__tests__/cli.test.ts']);
    expect(pureTests.isCollision).toBe(true);

    // Minor doc/typo exemption
    expect(isMinorDocOrTypoPr([{ filename: 'docs/INSTALL.md', additions: 4, deletions: 4 }])).toBe(true);
    expect(isMinorDocOrTypoPr([{ filename: 'docs/INSTALL.md', additions: 40, deletions: 0 }])).toBe(false);
    expect(isMinorDocOrTypoPr([{ filename: 'packages/cli/src/mcp.ts', additions: 1, deletions: 1 }])).toBe(false);
    expect(isMinorDocOrTypoPr([])).toBe(false);
  });

  it('evaluates collisions across human, external-bot, trusted-bot, and maintainer actors', () => {
    // 1. Clean human PR on claimed issue
    const cleanHuman = evaluatePrCollisions({
      currentPr: {
        number: 200,
        body: 'Closes #188',
        draft: false,
        user: { login: 'alice', type: 'User' },
        author_association: 'NONE',
        labels: [],
      },
      currentFiles: [{ filename: 'packages/cli/src/mcp.ts', additions: 10, deletions: 2 }],
      linkedIssues: [{ number: 188, state: 'open', assignees: [{ login: 'alice' }] }],
      otherOpenPrs: [],
      repoOwner: 'SrivarsanK',
    });
    expect(cleanHuman.shouldComment).toBe(false);
    expect(cleanHuman.labelsToAdd).toEqual([]);
    expect(cleanHuman.shouldAutoClose).toBe(false);

    // 2. Human PR colliding with earlier PR, assigned-to-other, closed issue, and file overlap
    const collidingHuman = evaluatePrCollisions({
      currentPr: {
        number: 210,
        body: 'Fixes #188\nCloses #174',
        draft: false,
        user: { login: 'bob', type: 'User' },
        author_association: 'NONE',
        labels: [{ name: DUPLICATE_LABEL }],
      },
      currentFiles: [{ filename: 'packages/cli/src/mcp.ts', additions: 12, deletions: 3 }],
      linkedIssues: [
        { number: 188, state: 'open', assignees: [{ login: 'alice' }] },
        { number: 174, state: 'closed', assignees: [] },
      ],
      otherOpenPrs: [
        {
          number: 205,
          body: 'Fixes #188',
          draft: false,
          user: { login: 'alice', type: 'User' },
          author_association: 'NONE',
          files: [{ filename: 'packages/cli/src/mcp.ts' }],
        },
        {
          number: 207,
          body: 'Refactor cli',
          draft: false,
          user: { login: 'carol', type: 'User' },
          author_association: 'NONE',
          files: [{ filename: 'packages/cli/src/mcp.ts' }],
        },
      ],
      repoOwner: 'SrivarsanK',
    });
    expect(collidingHuman.findings.map(f => f.type)).toEqual([
      'same-issue-pr',
      'closed-issue',
      'assigned-to-other',
      'file-overlap',
    ]);
    expect(collidingHuman.labelsToAdd).toEqual([POTENTIAL_DUPLICATE_LABEL]);
    expect(collidingHuman.labelsToRemove).toEqual([]); // never auto-remove manual duplicate label on human
    expect(collidingHuman.shouldAutoClose).toBe(false);

    const humanComment = renderGuardComment({
      currentPr: { user: { login: 'bob' } },
      evaluation: collidingHuman,
      repo: 'SrivarsanK/Glide',
    });
    expect(humanComment).toContain(GUARD_MARKER);
    expect(humanComment).toContain('thank you so much');
    expect(humanComment).toContain('#205');
    expect(humanComment).not.toContain('\u2014');

    // 3. Human concurrent unclaimed PR burst (3 non-draft PRs) vs draft PR exemption
    const burst = evaluatePrCollisions({
      currentPr: {
        number: 220,
        body: 'No issue claimed',
        draft: false,
        user: { login: 'spammer', type: 'User' },
        author_association: 'NONE',
        labels: [],
      },
      currentFiles: [{ filename: 'packages/core/src/routes.ts', additions: 15, deletions: 0 }],
      otherOpenPrs: [
        { number: 218, draft: false, user: { login: 'spammer', type: 'User' }, files: [{ filename: 'packages/core/src/a.ts' }] },
        { number: 219, draft: false, user: { login: 'spammer', type: 'User' }, files: [{ filename: 'packages/core/src/b.ts' }] },
      ],
      repoOwner: 'SrivarsanK',
    });
    expect(burst.findings.map(f => f.type)).toEqual(['concurrent-burst']);
    expect(burst.labelsToAdd).toEqual([NEEDS_TRIAGE_LABEL]);

    const draftNoBurst = evaluatePrCollisions({
      currentPr: {
        number: 221,
        body: 'Draft exploration',
        draft: true,
        user: { login: 'spammer', type: 'User' },
        author_association: 'NONE',
        labels: [],
      },
      currentFiles: [{ filename: 'packages/core/src/routes.ts', additions: 15, deletions: 0 }],
      otherOpenPrs: [
        { number: 218, draft: false, user: { login: 'spammer', type: 'User' }, files: [{ filename: 'packages/core/src/a.ts' }] },
        { number: 219, draft: false, user: { login: 'spammer', type: 'User' }, files: [{ filename: 'packages/core/src/b.ts' }] },
      ],
      repoOwner: 'SrivarsanK',
    });
    expect(draftNoBurst.findings).toEqual([]);

    // 4. External bot PRs: unclaimed vs confirmed duplicate with opt-in auto-close
    const unclaimedBot = evaluatePrCollisions({
      currentPr: {
        number: 230,
        body: 'Automated fix',
        draft: false,
        user: { login: 'swe-agent[bot]', type: 'Bot' },
        labels: [],
      },
      currentFiles: [{ filename: 'packages/core/src/index.ts', additions: 5, deletions: 2 }],
      repoOwner: 'SrivarsanK',
      autoCloseBots: true,
    });
    expect(unclaimedBot.findings.map(f => f.type)).toEqual(['unclaimed-bot-pr']);
    expect(unclaimedBot.labelsToAdd).toEqual([NEEDS_TRIAGE_LABEL]);
    expect(unclaimedBot.shouldAutoClose).toBe(false);

    const dupBotNoAutoClose = evaluatePrCollisions({
      currentPr: {
        number: 231,
        body: 'Fixes #188',
        draft: false,
        user: { login: 'swe-agent[bot]', type: 'Bot' },
        labels: [],
      },
      currentFiles: [{ filename: 'packages/cli/src/mcp.ts', additions: 5, deletions: 2 }],
      linkedIssues: [{ number: 188, state: 'open', assignees: [{ login: 'alice' }] }],
      repoOwner: 'SrivarsanK',
      autoCloseBots: false,
    });
    expect(dupBotNoAutoClose.labelsToAdd).toEqual([DUPLICATE_LABEL]);
    expect(dupBotNoAutoClose.shouldAutoClose).toBe(false);

    const dupBotAutoClose = evaluatePrCollisions({
      currentPr: {
        number: 231,
        body: 'Fixes #188',
        draft: false,
        user: { login: 'swe-agent[bot]', type: 'Bot' },
        labels: [],
      },
      currentFiles: [{ filename: 'packages/cli/src/mcp.ts', additions: 5, deletions: 2 }],
      linkedIssues: [{ number: 188, state: 'open', assignees: [{ login: 'alice' }] }],
      repoOwner: 'SrivarsanK',
      autoCloseBots: true,
    });
    expect(dupBotAutoClose.shouldAutoClose).toBe(true);
    const botComment = renderGuardComment({
      currentPr: { user: { login: 'swe-agent[bot]' } },
      evaluation: dupBotAutoClose,
      repo: 'SrivarsanK/Glide',
    });
    expect(botComment).toContain('closed automatically');
    expect(botComment).not.toContain('\u2014');

    // 5. Trusted bot & Maintainer
    const trusted = evaluatePrCollisions({
      currentPr: { number: 240, user: { login: 'dependabot[bot]', type: 'Bot' } },
      repoOwner: 'SrivarsanK',
    });
    expect(trusted.skipReason).toBe('trusted-bot');

    const maintainerOverlap = evaluatePrCollisions({
      currentPr: {
        number: 241,
        body: 'Fixes #188',
        user: { login: 'SrivarsanK', type: 'User' },
        author_association: 'OWNER',
        labels: [],
      },
      currentFiles: [{ filename: 'packages/cli/src/mcp.ts', additions: 5, deletions: 2 }],
      linkedIssues: [{ number: 188, state: 'open', assignees: [{ login: 'alice' }] }],
      otherOpenPrs: [
        {
          number: 205,
          body: 'Fixes #188',
          user: { login: 'alice', type: 'User' },
          author_association: 'NONE',
          files: [{ filename: 'packages/cli/src/mcp.ts' }],
        },
      ],
      repoOwner: 'SrivarsanK',
    });
    expect(maintainerOverlap.findings.map(f => f.type)).toEqual(['same-issue-pr']);
    expect(maintainerOverlap.labelsToAdd).toEqual([]);
    expect(maintainerOverlap.shouldAutoClose).toBe(false);

    // 6. Self-duplicate human PR (same author already opened earlier PR for same issue)
    const selfDup = evaluatePrCollisions({
      currentPr: {
        number: 250,
        body: 'Fixes #188',
        draft: false,
        user: { login: 'alice', type: 'User' },
        author_association: 'NONE',
        labels: [],
      },
      currentFiles: [{ filename: 'packages/cli/src/mcp.ts', additions: 5, deletions: 2 }],
      linkedIssues: [{ number: 188, state: 'open', assignees: [{ login: 'alice' }] }],
      otherOpenPrs: [
        {
          number: 205,
          body: 'Fixes #188',
          draft: false,
          user: { login: 'alice', type: 'User' },
          author_association: 'NONE',
          files: [{ filename: 'packages/cli/src/mcp.ts' }],
        },
      ],
      repoOwner: 'SrivarsanK',
    });
    expect(selfDup.findings).toEqual([
      {
        type: 'same-issue-pr',
        issueNumber: 188,
        prNumber: 205,
        author: 'alice',
        selfDuplicate: true,
        isDraft: false,
      },
    ]);
    const selfDupComment = renderGuardComment({
      currentPr: { user: { login: 'alice' } },
      evaluation: selfDup,
      repo: 'SrivarsanK/Glide',
    });
    expect(selfDupComment).toContain('You already have an earlier open PR #205');

    // 7. Crafted filenames with backticks and newlines stay safely fenced inside CommonMark code spans
    const craftedOverlap = evaluatePrCollisions({
      currentPr: {
        number: 260,
        body: '',
        draft: false,
        user: { login: 'mallory', type: 'User' },
        author_association: 'NONE',
        labels: [],
      },
      currentFiles: [{ filename: 'src/a`b\n<img src=x> @evil.ts', additions: 5, deletions: 1 }],
      otherOpenPrs: [
        {
          number: 259,
          body: '',
          draft: false,
          user: { login: 'mallory', type: 'User' },
          author_association: 'NONE',
          files: [{ filename: 'src/a`b\n<img src=x> @evil.ts' }],
        },
      ],
      repoOwner: 'SrivarsanK',
    });
    const craftedComment = renderGuardComment({
      currentPr: { user: { login: 'mallory' } },
      evaluation: craftedOverlap,
      repo: 'SrivarsanK/Glide',
    });
    expect(craftedComment).toContain('``src/a`b <img src=x> @evil.ts``');
    expect(craftedComment).not.toContain('`src/a`b\n');
  });
});

describe('pr-collision-guard main()', () => {
  let tmpDir: string;
  const log = vi.fn();

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-pr-guard-'));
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

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method !== 'GET') writes.push(`${method} ${u}`);

      if (u.endsWith('/pulls/183')) {
        return makeResponse({
          number: 183,
          state: 'open',
          draft: false,
          title: 'fix(cli): validate --agent',
          body: 'Closes #174',
          user: { login: 'pranaykhodade1922-dot', type: 'User' },
          author_association: 'NONE',
          labels: [],
        });
      }
      if (u.endsWith('/pulls/183/files?per_page=100')) {
        return makeResponse([{ filename: 'packages/cli/src/installer.ts', additions: 10, deletions: 4 }]);
      }
      if (u.endsWith('/issues/174')) {
        return makeResponse({ number: 174, state: 'closed', assignees: [{ login: 'luckey8031' }] });
      }
      if (u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([]);
      }
      if (u.endsWith('/issues/183/comments?per_page=100')) {
        return makeResponse([]);
      }
      throw new Error(`Unexpected request: ${method} ${u}`);
    });

    const result = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: '183', GITHUB_STEP_SUMMARY: summaryFile },
      fetchImpl,
      log,
    });

    expect(writes).toEqual([]);
    expect(result.evaluation.findings.map(f => f.type)).toEqual(['closed-issue']);
    const summaryText = fs.readFileSync(summaryFile, 'utf8');
    expect(summaryText).toContain('#183');
    expect(summaryText).toContain('closed-issue');
    expect(summaryText).toContain(POTENTIAL_DUPLICATE_LABEL);
  });

  it('live run creates comment idempotently, resolves cleanly later, and auto-closes confirmed bot duplicates', async () => {
    const writes: Array<{ method: string; url: string; body?: string }> = [];
    let existingComments: Array<{ id: number; user?: { login: string; type: string }; body: string }> = [];
    let prLabels: Array<{ name: string }> = [];
    let issueState = 'open';
    let issueAssignees = [{ login: 'alice' }];

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method !== 'GET') {
        writes.push({ method, url: u, body: typeof init?.body === 'string' ? init.body : undefined });
        return makeResponse({}, { status: method === 'DELETE' ? 204 : 201 });
      }

      if (u.endsWith('/pulls/300')) {
        return makeResponse({
          number: 300,
          state: 'open',
          draft: false,
          title: 'fix: overlap',
          body: 'Fixes #50',
          user: { login: 'bob', type: 'User' },
          author_association: 'NONE',
          labels: prLabels,
        });
      }
      if (u.endsWith('/pulls/300/files?per_page=100')) {
        return makeResponse([{ filename: 'packages/core/src/routes.ts', additions: 5, deletions: 2 }]);
      }
      if (u.endsWith('/issues/50')) {
        return makeResponse({ number: 50, state: issueState, assignees: issueAssignees });
      }
      if (u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([]);
      }
      if (u.endsWith('/issues/300/comments?per_page=100')) {
        return makeResponse(existingComments);
      }
      if (u.endsWith('/pulls/301')) {
        return makeResponse({
          number: 301,
          state: 'open',
          draft: false,
          title: 'bot dup',
          body: 'Fixes #50',
          user: { login: 'swe-agent[bot]', type: 'Bot' },
          author_association: 'NONE',
          labels: [],
        });
      }
      if (u.endsWith('/pulls/301/files?per_page=100')) {
        return makeResponse([{ filename: 'packages/core/src/routes.ts', additions: 5, deletions: 2 }]);
      }
      if (u.endsWith('/issues/301/comments?per_page=100')) {
        return makeResponse([]);
      }
      throw new Error(`Unexpected request: ${method} ${u}`);
    });

    // Run 1: creates comment and adds potential-duplicate label
    const first = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: '300', LIVE: 'true', GITHUB_TOKEN: 'tok' },
      fetchImpl,
      log,
    });
    expect(writes.map(w => `${w.method} ${new URL(w.url).pathname}`)).toEqual([
      'POST /repos/example/glide/issues/300/comments',
      'POST /repos/example/glide/issues/300/labels',
    ]);

    // Run 2: identical state makes zero writes (no duplicate comment, no PATCH)
    writes.length = 0;
    existingComments = [
      { id: 900, user: { login: 'github-actions[bot]', type: 'Bot' }, body: first.desiredCommentBody! },
      // Unauthenticated user posting GUARD_MARKER must be ignored (no 403 hijack)
      { id: 901, user: { login: 'spoof-user', type: 'User' }, body: `${GUARD_MARKER}\nspoofed` },
    ];
    prLabels = [{ name: POTENTIAL_DUPLICATE_LABEL }];
    await main({
      env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: '300', LIVE: 'true', GITHUB_TOKEN: 'tok' },
      fetchImpl,
      log,
    });
    expect(writes).toEqual([]);

    // Run 3: assignee updated to bob -> resolves comment in place and removes potential-duplicate
    issueAssignees = [{ login: 'bob' }];
    const resolved = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: '300', LIVE: 'true', GITHUB_TOKEN: 'tok' },
      fetchImpl,
      log,
    });
    expect(resolved.evaluation.resolvedExistingComment).toBe(true);
    expect(writes.map(w => `${w.method} ${new URL(w.url).pathname}`)).toEqual([
      'PATCH /repos/example/glide/issues/comments/900',
      `DELETE /repos/example/glide/issues/300/labels/${POTENTIAL_DUPLICATE_LABEL}`,
    ]);
    expect(JSON.parse(writes[0].body!).body).toBe(renderResolvedComment());

    // Run 4: external-bot duplicate auto-close when AUTO_CLOSE_BOT_DUPLICATES=true
    writes.length = 0;
    issueAssignees = [{ login: 'alice' }];
    await main({
      env: {
        GITHUB_REPOSITORY: 'example/glide',
        PR_NUMBER: '301',
        LIVE: 'true',
        AUTO_CLOSE_BOT_DUPLICATES: 'true',
        GITHUB_TOKEN: 'tok',
      },
      fetchImpl,
      log,
    });
    expect(writes.map(w => `${w.method} ${new URL(w.url).pathname}`)).toEqual([
      'POST /repos/example/glide/issues/301/comments',
      'POST /repos/example/glide/issues/301/labels',
      'PATCH /repos/example/glide/pulls/301',
    ]);
    expect(JSON.parse(writes[2].body!)).toEqual({ state: 'closed' });
  });

  it('rejects invalid PR_NUMBER without fetching and redacts tokens on HTTP errors', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    for (const bad of [undefined, '', '   ', 'abc', '0', '-3', '12; ls']) {
      await expect(
        main({ env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: bad }, fetchImpl: fetchSpy, log }),
      ).rejects.toThrow(/PR_NUMBER/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    const closedRes = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: '99' },
      fetchImpl: (async () =>
        makeResponse({
          number: 99,
          state: 'closed',
          user: { login: 'alice', type: 'User' },
        })) as unknown as typeof fetch,
      log,
    });
    expect(closedRes.evaluation.skipReason).toBe('state-closed');

    const secret = 'ghp_secret_guard_token';
    await expect(
      main({
        env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: '42', GITHUB_TOKEN: secret },
        fetchImpl: (async () => makeResponse({}, { status: 500 })) as unknown as typeof fetch,
        log,
      }),
    ).rejects.toSatisfy((err: Error) => err.message.includes('HTTP 500') && !err.message.includes(secret));
  });

  it('ignores non-bot GUARD_MARKER comments, preserves manual labels, caps linked issue fetches, and skips HTTP 410 / transferred issues', async () => {
    const writes: Array<{ method: string; url: string; body?: string }> = [];
    let issueGets = 0;
    const manyRefs = Array.from({ length: 60 }, (_, i) => `- #${i + 1}`).join('\n');

    const fetchImpl = vi.fn<typeof fetch>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const u = String(url);
      if (method !== 'GET') {
        writes.push({ method, url: u, body: typeof init?.body === 'string' ? init.body : undefined });
        return makeResponse({}, { status: 201 });
      }
      if (u.endsWith('/pulls/400')) {
        return makeResponse({
          number: 400,
          state: 'open',
          draft: false,
          title: 'clean pr with manual label and many refs',
          body: `## Related Issues\n${manyRefs}`,
          user: { login: 'alice', type: 'User' },
          author_association: 'NONE',
          // Maintainer manually applied potential-duplicate without any bot guard comment
          labels: [{ name: POTENTIAL_DUPLICATE_LABEL }],
        });
      }
      if (u.endsWith('/pulls/400/files?per_page=100')) {
        return makeResponse([{ filename: 'packages/core/src/a.ts', additions: 5, deletions: 1 }]);
      }
      if (/\/issues\/\d+$/.test(u)) {
        issueGets += 1;
        const num = Number(u.match(/\/issues\/(\d+)$/)?.[1]);
        // Deleted issue returns HTTP 410 Gone
        if (num === 1) return makeResponse({}, { status: 410 });
        // Transferred issue points to another repo
        if (num === 2) {
          return makeResponse({
            number: 2,
            state: 'closed',
            repository_url: 'https://api.github.com/repos/other/repo',
            assignees: [],
          });
        }
        return makeResponse({
          number: num,
          state: 'open',
          repository_url: 'https://api.github.com/repos/example/glide',
          assignees: [{ login: 'alice' }],
        });
      }
      if (u.endsWith('/pulls?state=open&per_page=100')) {
        return makeResponse([]);
      }
      if (u.endsWith('/issues/400/comments?per_page=100')) {
        // Attacker posted GUARD_MARKER; must NOT be treated as bot guard comment
        return makeResponse([
          { id: 777, user: { login: 'alice', type: 'User' }, body: `${GUARD_MARKER}\n<!-- glide-pr-guard-labels: potential-duplicate -->` },
        ]);
      }
      throw new Error(`Unexpected request: ${method} ${u}`);
    });

    const result = await main({
      env: { GITHUB_REPOSITORY: 'example/glide', PR_NUMBER: '400', LIVE: 'true', GITHUB_TOKEN: 'tok' },
      fetchImpl,
      log,
    });

    expect(issueGets).toBe(MAX_LINKED_ISSUES);
    expect(result.truncatedLinkedIssues).toBe(true);
    expect(result.summary).toContain(`more than ${MAX_LINKED_ISSUES} issues`);
    // Manual maintainer label was NOT stripped and spoofed comment was NOT patched
    expect(result.evaluation.labelsToRemove).toEqual([]);
    expect(writes).toEqual([]);
  });
});
