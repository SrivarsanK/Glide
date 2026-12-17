import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNextLink } from './update-contributors.mjs';

export const GUARD_MARKER = '<!-- glide-pr-guard -->';
const GUARD_LABELS_PREFIX = '<!-- glide-pr-guard-labels:';
const GUARD_LABELS_RE = /<!--\s*glide-pr-guard-labels:\s*([a-z0-9,_-]*)\s*-->/i;
const DEFAULT_GUARD_BOT_LOGIN = 'github-actions[bot]';
export const DUPLICATE_LABEL = 'duplicate';
export const POTENTIAL_DUPLICATE_LABEL = 'potential-duplicate';
export const NEEDS_TRIAGE_LABEL = 'needs-triage';
export const KEEP_ASSIGNED_LABEL = 'keep-assigned';

export const MAX_OPEN_UNCLAIMED_PRS = 3;
export const MAX_OTHER_PRS_TO_COMPARE = 50;
export const MAX_LINKED_ISSUES = 20;
export const MINOR_DOC_MAX_LINES = 30;
const MAX_COMMENT_BULLETS = 20;
const MAX_COMMENT_LENGTH = 60_000;

export const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const API_ORIGIN = 'https://api.github.com/';
const MAX_PAGINATION_PAGES = 20;

export const TRUSTED_BOT_LOGINS = new Set([
  'dependabot[bot]',
  'renovate[bot]',
  'github-actions[bot]',
]);

export const MAINTAINER_ASSOCIATIONS = new Set([
  'OWNER',
  'MEMBER',
  'COLLABORATOR',
]);

const IGNORED_OVERLAP_BASENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'skills-lock.json',
  'changelog.md',
]);

const IGNORED_OVERLAP_PATHS = new Set([
  'package.json',
  'readme.md',
  'contributing.md',
  'docs/readme.md',
  'src/__tests__/readme.md',
  '.github/contributors.json',
]);

const CLOSING_KEYWORDS = '(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)';
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/;
const RELATED_HEADING_RE = /^#{1,6}\s+related\s+issues?(?:\s*:)?\s*$/i;
const ANY_HEADING_RE = /^#{1,6}\s+/;
const PR_PREFIX_RE = /\b(?:pr|pull\s+request)\s*$/i;

export function parsePositiveInt(raw, name = 'value') {
  if (raw === undefined || raw === null) {
    throw new Error(`Missing ${name}: expected a positive integer.`);
  }
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid ${name}: expected a positive integer.`);
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new Error(`Invalid ${name}: expected a positive integer.`);
  }
  return num;
}

export function buildGithubHeaders(token, userAgent = 'glide-pr-collision-guard') {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': userAgent,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (typeof token === 'string' && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

export function safeApiPath(rawUrl) {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return '/unknown';
  }
}

export async function fetchAllPages(initialUrl, headers, fetchImpl) {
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

export function isBotUser(user) {
  if (!user || typeof user !== 'object') return false;
  const login = typeof user.login === 'string' ? user.login.trim() : '';
  if (user.type === 'Bot') return true;
  return Boolean(login) && /\[bot\]$/i.test(login);
}

export function classifyActor(pr, repoOwner = '') {
  const login = typeof pr?.user?.login === 'string' ? pr.user.login.trim() : '';
  if (isBotUser(pr?.user)) {
    return TRUSTED_BOT_LOGINS.has(login.toLowerCase()) ? 'trusted-bot' : 'external-bot';
  }
  const assoc = typeof pr?.author_association === 'string' ? pr.author_association.trim().toUpperCase() : '';
  const ownerLower = typeof repoOwner === 'string' ? repoOwner.trim().toLowerCase() : '';
  if (MAINTAINER_ASSOCIATIONS.has(assoc) || (ownerLower && login.toLowerCase() === ownerLower)) {
    return 'maintainer';
  }
  return 'human';
}

export function hasLabel(item, targetLabel) {
  if (!Array.isArray(item?.labels) || typeof targetLabel !== 'string') return false;
  const expected = targetLabel.trim().toLowerCase();
  if (!expected) return false;
  return item.labels.some(label => {
    const name = typeof label === 'string' ? label : label?.name;
    return typeof name === 'string' && name.trim().toLowerCase() === expected;
  });
}

function normalizeRepoPath(filename) {
  if (typeof filename !== 'string') return '';
  let normalized = filename.trim().replace(/\\/g, '/');
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  while (normalized.startsWith('/')) {
    normalized = normalized.slice(1);
  }
  return normalized;
}

export function isIgnoredOverlapFile(filename) {
  const normalized = normalizeRepoPath(filename);
  if (!normalized) return false;
  const lowerPath = normalized.toLowerCase();
  const base = path.posix.basename(lowerPath);
  return IGNORED_OVERLAP_BASENAMES.has(base) || IGNORED_OVERLAP_PATHS.has(lowerPath);
}

export function isTestFile(filename) {
  const normalized = normalizeRepoPath(filename);
  if (!normalized) return false;
  return /^src\/__tests__\//i.test(normalized) || /\.(?:test|spec)\.[^/]+$/i.test(normalized);
}

export function filterMeaningfulFiles(files) {
  const seen = new Set();
  const result = [];
  for (const item of files ?? []) {
    const raw = typeof item === 'string' ? item : item?.filename;
    const normalized = normalizeRepoPath(raw);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    if (isIgnoredOverlapFile(normalized)) continue;
    result.push(normalized);
  }
  return result;
}

export function isMinorDocOrTypoPr(files) {
  if (!Array.isArray(files) || files.length === 0) return false;
  let totalChangedLines = 0;
  for (const item of files) {
    const raw = typeof item === 'string' ? item : item?.filename;
    const normalized = normalizeRepoPath(raw);
    if (!normalized || !/\.md$/i.test(normalized)) return false;
    const additions = Number(item?.additions);
    const deletions = Number(item?.deletions);
    if (Number.isFinite(additions) && additions > 0) totalChangedLines += additions;
    if (Number.isFinite(deletions) && deletions > 0) totalChangedLines += deletions;
  }
  return totalChangedLines <= MINOR_DOC_MAX_LINES;
}

function stripHtmlComments(text) {
  if (typeof text !== 'string' || !text.includes('<!--')) return text || '';
  const parts = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf('<!--', cursor);
    if (start === -1) {
      parts.push(text.slice(cursor));
      break;
    }
    const end = text.indexOf('-->', start + 4);
    if (end === -1) {
      parts.push(text.slice(cursor));
      break;
    }
    parts.push(text.slice(cursor, start), ' ');
    cursor = end + 3;
  }
  return parts.join('');
}

function stripFencedCodeBlocks(text) {
  if (typeof text !== 'string' || !text) return '';
  const lines = text.split(/\r?\n/);
  const out = [];
  let fence = null;
  for (const line of lines) {
    if (fence) {
      const close = FENCE_CLOSE_RE.exec(line);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) {
        fence = null;
      }
      out.push('');
      continue;
    }
    const open = FENCE_OPEN_RE.exec(line);
    if (open) {
      const char = open[1][0];
      if (char !== '`' || !open[2].includes('`')) {
        fence = { char, length: open[1].length };
        out.push('');
        continue;
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

function stripInlineCodeSpans(text) {
  if (typeof text !== 'string' || !text.includes('`')) return text || '';
  const parts = [];
  let cursor = 0;
  while (cursor < text.length) {
    const tickStart = text.indexOf('`', cursor);
    if (tickStart === -1) {
      parts.push(text.slice(cursor));
      break;
    }
    let tickEnd = tickStart;
    while (tickEnd < text.length && text[tickEnd] === '`') {
      tickEnd += 1;
    }
    const fence = text.slice(tickStart, tickEnd);
    const lineEnd = text.indexOf('\n', tickEnd);
    const close = text.indexOf(fence, tickEnd);
    if (close === -1 || (lineEnd !== -1 && close > lineEnd)) {
      parts.push(text.slice(cursor, tickEnd));
      cursor = tickEnd;
      continue;
    }
    parts.push(text.slice(cursor, tickStart), ' ');
    cursor = close + fence.length;
  }
  return parts.join('');
}

function stripMarkdownNoise(text) {
  if (typeof text !== 'string' || !text) return '';
  return stripInlineCodeSpans(stripFencedCodeBlocks(stripHtmlComments(text)));
}

function isSameRepo(refRepo, targetRepoLower) {
  if (!refRepo || !targetRepoLower) return true;
  return refRepo.toLowerCase() === targetRepoLower;
}

function parseIssueNumber(rawDigits) {
  if (!rawDigits || !/^\d+$/.test(rawDigits)) return null;
  const num = Number(rawDigits);
  return Number.isSafeInteger(num) && num > 0 ? num : null;
}

function scanKeywordRefs(text, targetRepoLower, issuesSet) {
  if (!text) return;
  const refCore = '(?:https?:\\/\\/github\\.com\\/([A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)\\/issues\\/(\\d+)(?:[/?#][^\\s)\\]>,;]*)?|([A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)?#(\\d+)\\b)';
  const headRe = new RegExp(`(?:^|[^A-Za-z0-9_])${CLOSING_KEYWORDS}:?\\s+${refCore}`, 'ig');
  const chainRe = new RegExp(`(?:\\s*,\\s*(?:and\\s+)?|\\s*&\\s*|\\s+and\\s+)${refCore}`, 'iy');

  let match;
  while ((match = headRe.exec(text)) !== null) {
    const urlRepo = match[1];
    const urlNum = match[2];
    const slugRepo = match[3];
    const hashNum = match[4];

    const num = parseIssueNumber(urlNum || hashNum);
    if (num !== null && isSameRepo(urlRepo || slugRepo, targetRepoLower)) {
      issuesSet.add(num);
    }

    let cursor = match.index + match[0].length;
    while (cursor < text.length) {
      chainRe.lastIndex = cursor;
      const chainMatch = chainRe.exec(text);
      if (!chainMatch) break;
      const cUrlRepo = chainMatch[1];
      const cUrlNum = chainMatch[2];
      const cSlugRepo = chainMatch[3];
      const cHashNum = chainMatch[4];
      const cNum = parseIssueNumber(cUrlNum || cHashNum);
      if (cNum !== null && isSameRepo(cUrlRepo || cSlugRepo, targetRepoLower)) {
        issuesSet.add(cNum);
      }
      cursor = chainRe.lastIndex;
    }
    if (cursor > headRe.lastIndex) {
      headRe.lastIndex = cursor;
    }
  }
}

function scanRelatedIssuesSection(strippedBody, targetRepoLower, issuesSet) {
  if (!strippedBody) return;
  const lines = strippedBody.split('\n');
  const sectionLines = [];
  let inRelated = false;

  for (const line of lines) {
    if (RELATED_HEADING_RE.test(line)) {
      inRelated = true;
      continue;
    }
    if (inRelated && ANY_HEADING_RE.test(line)) {
      inRelated = false;
    }
    if (inRelated) {
      sectionLines.push(line);
    }
  }

  if (sectionLines.length === 0) return;
  const sectionText = sectionLines.join('\n');
  const refRe = /(?:https?:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+)(?:[/?#][^\s)\]>.,;:]*)?|(?<![A-Za-z0-9_./-])(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)\b)/ig;
  let match;
  while ((match = refRe.exec(sectionText)) !== null) {
    const urlRepo = match[1];
    const urlNum = match[2];
    const slugRepo = match[3];
    const hashNum = match[4];
    const num = parseIssueNumber(urlNum || hashNum);
    if (num === null) continue;
    if (!urlNum && !slugRepo) {
      const prefix = sectionText.slice(Math.max(0, match.index - 24), match.index);
      if (PR_PREFIX_RE.test(prefix)) continue;
    }
    if (isSameRepo(urlRepo || slugRepo, targetRepoLower)) {
      issuesSet.add(num);
    }
  }
}

export function extractLinkedIssues(body = '', title = '', repo = '') {
  const targetRepoLower = typeof repo === 'string' && REPO_PATTERN.test(repo.trim())
    ? repo.trim().toLowerCase()
    : '';
  const strippedTitle = stripMarkdownNoise(typeof title === 'string' ? title : '');
  const strippedBody = stripMarkdownNoise(typeof body === 'string' ? body : '');
  const issues = new Set();

  scanKeywordRefs(strippedTitle, targetRepoLower, issues);
  scanKeywordRefs(strippedBody, targetRepoLower, issues);
  scanRelatedIssuesSection(strippedBody, targetRepoLower, issues);

  return [...issues].sort((a, b) => a - b);
}

export function computeFileOverlap(currentFiles, otherFiles) {
  const currentMeaningful = filterMeaningfulFiles(currentFiles);
  const otherMeaningful = filterMeaningfulFiles(otherFiles);
  if (currentMeaningful.length === 0 || otherMeaningful.length === 0) {
    return { isCollision: false, overlapping: [], overlappingNonTest: [], jaccard: 0, containment: 0 };
  }

  const otherSet = new Set(otherMeaningful);
  const overlapping = currentMeaningful.filter(file => otherSet.has(file));
  if (overlapping.length === 0) {
    return { isCollision: false, overlapping: [], overlappingNonTest: [], jaccard: 0, containment: 0 };
  }

  const unionSize = currentMeaningful.length + otherMeaningful.length - overlapping.length;
  const jaccard = unionSize > 0 ? overlapping.length / unionSize : 0;
  const containment = overlapping.length / currentMeaningful.length;
  const overlappingNonTest = overlapping.filter(file => !isTestFile(file));
  const currentNonTestCount = currentMeaningful.filter(file => !isTestFile(file)).length;
  const otherNonTestCount = otherMeaningful.filter(file => !isTestFile(file)).length;

  let isCollision = false;
  if (currentNonTestCount === 0 && otherNonTestCount === 0) {
    isCollision = jaccard >= 0.5;
  } else {
    isCollision =
      overlappingNonTest.length >= 1 &&
      (jaccard >= 0.35 || (containment >= 0.5 && otherMeaningful.length <= 10));
  }

  return { isCollision, overlapping, overlappingNonTest, jaccard, containment };
}

function getOtherLinkedIssues(otherPr, repo = '') {
  if (Array.isArray(otherPr?.linkedIssueNumbers)) {
    return otherPr.linkedIssueNumbers;
  }
  return extractLinkedIssues(otherPr?.body || '', otherPr?.title || '', repo);
}

export function evaluatePrCollisions({
  currentPr,
  currentFiles = [],
  linkedIssues = [],
  otherOpenPrs = [],
  repoOwner = '',
  repo = '',
  autoCloseBots = false,
  guardManagedLabels = null,
}) {
  const actorClass = classifyActor(currentPr, repoOwner);
  if (actorClass === 'trusted-bot') {
    return {
      actorClass,
      skipReason: 'trusted-bot',
      findings: [],
      labelsToAdd: [],
      labelsToRemove: [],
      shouldAutoClose: false,
      shouldComment: false,
      resolvedExistingComment: false,
    };
  }

  const currentAuthor = typeof currentPr?.user?.login === 'string' ? currentPr.user.login.trim() : '';
  const currentAuthorLower = currentAuthor.toLowerCase();

  const issueByNumber = new Map();
  const prNumbersInLinked = new Set();
  for (const issue of linkedIssues ?? []) {
    if (!issue || !Number.isSafeInteger(issue.number)) continue;
    if (issue.pull_request) {
      prNumbersInLinked.add(issue.number);
      continue;
    }
    issueByNumber.set(issue.number, issue);
  }

  const extractedNumbers = extractLinkedIssues(currentPr?.body || '', currentPr?.title || '', repo);
  const candidateIssueSet = new Set();
  for (const num of extractedNumbers) {
    if (!prNumbersInLinked.has(num)) candidateIssueSet.add(num);
  }
  for (const num of issueByNumber.keys()) {
    candidateIssueSet.add(num);
  }
  const candidateIssueNumbers = [...candidateIssueSet].sort((a, b) => a - b);

  const comparableOtherPrs = (otherOpenPrs ?? [])
    .filter(other => {
      if (!other || other.number === currentPr?.number) return false;
      const otherActor = classifyActor(other, repoOwner);
      if (otherActor === 'trusted-bot') return false;
      if (actorClass === 'maintainer' && otherActor === 'maintainer') return false;
      return true;
    })
    .sort((a, b) => a.number - b.number);

  const findings = [];
  const sameIssueMatchedPrs = new Set();

  // Check 1: Same-issue PR collision (earlier open PR linking any of the same issues)
  for (const issueNumber of candidateIssueNumbers) {
    for (const other of comparableOtherPrs) {
      if (other.number >= currentPr.number) continue;
      const otherLinked = getOtherLinkedIssues(other, repo);
      if (!otherLinked.includes(issueNumber)) continue;
      const otherLogin = typeof other?.user?.login === 'string' ? other.user.login.trim() : '';
      sameIssueMatchedPrs.add(other.number);
      findings.push({
        type: 'same-issue-pr',
        issueNumber,
        prNumber: other.number,
        author: otherLogin,
        selfDuplicate: Boolean(currentAuthorLower) && otherLogin.toLowerCase() === currentAuthorLower,
        isDraft: Boolean(other.draft),
      });
    }
  }

  // Check 2: Closed linked issue
  for (const issueNumber of candidateIssueNumbers) {
    const issue = issueByNumber.get(issueNumber);
    if (issue && String(issue.state || '').toLowerCase() === 'closed') {
      findings.push({
        type: 'closed-issue',
        issueNumber: issue.number,
      });
    }
  }

  // Check 3: Linked issue assigned to someone else (maintainers exempt)
  if (actorClass !== 'maintainer') {
    for (const issueNumber of candidateIssueNumbers) {
      const issue = issueByNumber.get(issueNumber);
      if (!issue || String(issue.state || '').toLowerCase() !== 'open') continue;
      const assignees = Array.isArray(issue.assignees)
        ? issue.assignees.map(a => a?.login?.trim()).filter(Boolean)
        : [];
      if (assignees.length === 0) continue;
      const isAssignedToAuthor = Boolean(currentAuthorLower) &&
        assignees.some(login => login.toLowerCase() === currentAuthorLower);
      if (!isAssignedToAuthor) {
        findings.push({
          type: 'assigned-to-other',
          issueNumber: issue.number,
          assignees,
        });
      }
    }
  }

  // Check 4: Meaningful source-file overlap with earlier open PRs
  for (const other of comparableOtherPrs) {
    if (other.number >= currentPr.number) continue;
    if (sameIssueMatchedPrs.has(other.number)) continue;
    const overlap = computeFileOverlap(currentFiles, other.files || []);
    if (!overlap.isCollision) continue;
    const otherLogin = typeof other?.user?.login === 'string' ? other.user.login.trim() : '';
    findings.push({
      type: 'file-overlap',
      prNumber: other.number,
      author: otherLogin,
      overlapping: overlap.overlapping,
      jaccard: overlap.jaccard,
      selfDuplicate: Boolean(currentAuthorLower) && otherLogin.toLowerCase() === currentAuthorLower,
    });
  }

  const hasClaimedOpenIssue = candidateIssueNumbers.some(issueNumber => {
    const issue = issueByNumber.get(issueNumber);
    if (!issue || String(issue.state || '').toLowerCase() !== 'open') return false;
    const assignees = Array.isArray(issue.assignees) ? issue.assignees : [];
    return Boolean(currentAuthorLower) &&
      assignees.some(a => typeof a?.login === 'string' && a.login.trim().toLowerCase() === currentAuthorLower);
  });

  const minorDocPr = isMinorDocOrTypoPr(currentFiles);

  // Check 5: Unclaimed external bot PR
  if (actorClass === 'external-bot' && !minorDocPr && !hasClaimedOpenIssue) {
    findings.push({
      type: 'unclaimed-bot-pr',
      linkedIssueNumbers: candidateIssueNumbers,
    });
  }

  // Check 6: Human concurrent unclaimed non-draft PR burst
  if (actorClass === 'human' && !currentPr?.draft && !minorDocPr && !hasClaimedOpenIssue) {
    const otherSameAuthorNonDraft = comparableOtherPrs.filter(other => {
      if (other.draft) return false;
      const otherLogin = typeof other?.user?.login === 'string' ? other.user.login.trim().toLowerCase() : '';
      return Boolean(currentAuthorLower) && otherLogin === currentAuthorLower;
    });
    const total = otherSameAuthorNonDraft.length + 1;
    if (total >= MAX_OPEN_UNCLAIMED_PRS) {
      findings.push({
        type: 'concurrent-burst',
        count: total,
        otherPrNumbers: otherSameAuthorNonDraft.map(other => other.number).sort((a, b) => a - b),
      });
    }
  }

  const findingTypes = new Set(findings.map(f => f.type));
  const desiredLabels = new Set();
  let shouldAutoClose = false;
  let applicableManagedLabels = [];

  if (actorClass === 'human') {
    applicableManagedLabels = [POTENTIAL_DUPLICATE_LABEL, NEEDS_TRIAGE_LABEL];
    if (
      findingTypes.has('same-issue-pr') ||
      findingTypes.has('closed-issue') ||
      findingTypes.has('assigned-to-other') ||
      findingTypes.has('file-overlap')
    ) {
      desiredLabels.add(POTENTIAL_DUPLICATE_LABEL);
    } else if (findingTypes.has('concurrent-burst')) {
      desiredLabels.add(NEEDS_TRIAGE_LABEL);
    }
  } else if (actorClass === 'external-bot') {
    applicableManagedLabels = [POTENTIAL_DUPLICATE_LABEL, NEEDS_TRIAGE_LABEL, DUPLICATE_LABEL];
    if (
      findingTypes.has('same-issue-pr') ||
      findingTypes.has('closed-issue') ||
      findingTypes.has('assigned-to-other')
    ) {
      desiredLabels.add(DUPLICATE_LABEL);
      shouldAutoClose = Boolean(autoCloseBots);
    } else if (findingTypes.has('file-overlap')) {
      desiredLabels.add(POTENTIAL_DUPLICATE_LABEL);
    } else if (findingTypes.has('unclaimed-bot-pr')) {
      desiredLabels.add(NEEDS_TRIAGE_LABEL);
    }
  }

  const labelsToAdd = [...desiredLabels].filter(label => !hasLabel(currentPr, label));
  const removableScope = Array.isArray(guardManagedLabels)
    ? applicableManagedLabels.filter(label => guardManagedLabels.includes(label))
    : applicableManagedLabels;
  const labelsToRemove = removableScope.filter(
    label => hasLabel(currentPr, label) && !desiredLabels.has(label),
  );
  const nextManagedLabels = [
    ...new Set([
      ...(Array.isArray(guardManagedLabels) ? guardManagedLabels : []),
      ...labelsToAdd,
    ]),
  ]
    .filter(label => desiredLabels.has(label))
    .sort();

  return {
    actorClass,
    skipReason: null,
    findings,
    labelsToAdd,
    labelsToRemove,
    guardManagedLabels: nextManagedLabels,
    shouldAutoClose,
    shouldComment: findings.length > 0,
    resolvedExistingComment: false,
  };
}

function formatInlineCodeSpan(text) {
  const clean = String(text ?? '').replace(/[\r\n\t\x00-\x1f\x7f]+/g, ' ');
  let maxTicks = 0;
  for (const match of clean.matchAll(/`+/g)) {
    if (match[0].length > maxTicks) maxTicks = match[0].length;
  }
  const fence = '`'.repeat(maxTicks + 1);
  const pad = clean.startsWith('`') || clean.endsWith('`') || clean.startsWith(' ') || clean.endsWith(' ') ? ' ' : '';
  return `${fence}${pad}${clean}${pad}${fence}`;
}

function formatFileList(files, maxShown = 10) {
  const shown = files.slice(0, maxShown).map(file => formatInlineCodeSpan(file));
  if (files.length > maxShown) {
    shown.push(`and ${files.length - maxShown} more`);
  }
  return shown.join(', ');
}

function formatFindingBullets(findings) {
  const lines = [];
  for (const finding of findings) {
    if (finding.type === 'same-issue-pr') {
      const authorLabel = finding.author ? `@${finding.author}` : 'another contributor';
      if (finding.selfDuplicate) {
        lines.push(`- You already have an earlier open PR #${finding.prNumber} linked to issue #${finding.issueNumber}.`);
      } else {
        lines.push(`- PR #${finding.prNumber} by ${authorLabel} was opened earlier for issue #${finding.issueNumber}.`);
      }
    } else if (finding.type === 'closed-issue') {
      lines.push(`- Linked issue #${finding.issueNumber} is already closed.`);
    } else if (finding.type === 'assigned-to-other') {
      const who = finding.assignees.map(login => `@${login}`).join(', ');
      lines.push(`- Issue #${finding.issueNumber} is currently assigned to ${who}.`);
    } else if (finding.type === 'file-overlap') {
      const authorLabel = finding.author ? `@${finding.author}` : 'another contributor';
      const pct = Math.round(finding.jaccard * 100);
      lines.push(
        `- Significant source overlap (${pct}%) with earlier open PR #${finding.prNumber} by ${authorLabel} on: ${formatFileList(finding.overlapping)}.`,
      );
    } else if (finding.type === 'unclaimed-bot-pr') {
      lines.push('- Automated PR opened without an assigned open issue.');
    } else if (finding.type === 'concurrent-burst') {
      const others = finding.otherPrNumbers.map(n => `#${n}`).join(', ');
      lines.push(`- ${finding.count} concurrent open non-draft PRs from your account without an assigned issue (also open: ${others}).`);
    }
  }
  if (lines.length > MAX_COMMENT_BULLETS) {
    const extra = lines.length - MAX_COMMENT_BULLETS;
    return [...lines.slice(0, MAX_COMMENT_BULLETS), `- ...and ${extra} additional finding(s) omitted for brevity.`];
  }
  return lines;
}

function buildGuardHeader(managedLabels = []) {
  const normalized = [...new Set(managedLabels.map(label => String(label).trim().toLowerCase()).filter(Boolean))].sort();
  return [GUARD_MARKER, `${GUARD_LABELS_PREFIX} ${normalized.join(',')} -->`];
}

function parseGuardManagedLabels(commentBody) {
  if (typeof commentBody !== 'string') return null;
  const match = commentBody.match(GUARD_LABELS_RE);
  if (!match) return null;
  return match[1]
    .split(',')
    .map(label => label.trim().toLowerCase())
    .filter(Boolean);
}

function isAutomationGuardComment(comment, botLogin = DEFAULT_GUARD_BOT_LOGIN) {
  const login = typeof comment?.user?.login === 'string' ? comment.user.login.trim().toLowerCase() : '';
  const type = typeof comment?.user?.type === 'string' ? comment.user.type : '';
  if (type !== 'Bot' || login !== botLogin.toLowerCase()) return false;
  const body = typeof comment?.body === 'string' ? comment.body.trimStart() : '';
  return body.startsWith(GUARD_MARKER);
}

function clampCommentBody(body) {
  if (body.length <= MAX_COMMENT_LENGTH) return body;
  const suffix = '\n\n...(truncated)';
  return body.slice(0, MAX_COMMENT_LENGTH - suffix.length) + suffix;
}

export function renderGuardComment({ currentPr, evaluation, repo = 'SrivarsanK/Glide' }) {
  const login = typeof currentPr?.user?.login === 'string' && currentPr.user.login.trim()
    ? currentPr.user.login.trim()
    : 'contributor';
  const bullets = formatFindingBullets(evaluation.findings);
  const header = buildGuardHeader(evaluation.guardManagedLabels ?? evaluation.labelsToAdd ?? []);
  const goodFirstUrl = `https://github.com/${repo}/issues?q=is%3Aopen+is%3Aissue+label%3A%22good+first+issue%22`;
  const helpWantedUrl = `https://github.com/${repo}/issues?q=is%3Aopen+is%3Aissue+label%3A%22help+wanted%22`;

  if (evaluation.actorClass === 'maintainer') {
    return clampCommentBody([
      ...header,
      '',
      `Heads up @${login}: this PR overlaps an active community contribution:`,
      '',
      ...bullets,
      '',
      'Please coordinate on the linked PR or issue before merging.',
    ].join('\n'));
  }

  if (evaluation.actorClass === 'external-bot') {
    const lines = [
      ...header,
      '',
      `Automated PR notice for @${login}:`,
      '',
      ...bullets,
      '',
      'Per `CONTRIBUTING.md`, automated agents and bot accounts must only open PRs for open, unassigned issues that have been explicitly claimed and assigned first.',
    ];
    if (evaluation.shouldAutoClose) {
      lines.push('', 'This PR is being closed automatically because a confirmed duplicate or claim conflict was detected.');
    } else if (evaluation.findings.some(f => f.type === 'unclaimed-bot-pr')) {
      lines.push('', 'Labeled `needs-triage` for maintainer review.');
    }
    return clampCommentBody(lines.join('\n'));
  }

  const lines = [
    ...header,
    '',
    `Hi @${login}, thank you so much for taking the time to put this PR together!`,
    '',
    'Our automated check spotted a potential overlap or claim conflict:',
    '',
    ...bullets,
    '',
    'To avoid duplicate work and wasted review cycles, we ask contributors to claim an unassigned issue in the comments before writing code (except for minor doc or typo fixes).',
  ];

  const firstPrFinding = evaluation.findings.find(f => f.type === 'same-issue-pr' || f.type === 'file-overlap');
  if (firstPrFinding) {
    lines.push(
      '',
      `If your branch catches edge cases or test coverage that #${firstPrFinding.prNumber} misses, feel free to share a review comment there! Otherwise, check out our [\`good first issue\`](${goodFirstUrl}) or [\`help wanted\`](${helpWantedUrl}) queues for open tasks ready to claim.`,
    );
  } else {
    lines.push(
      '',
      `If you already coordinated with the assignee or maintainer, let us know in a comment here. Otherwise, check out our [\`good first issue\`](${goodFirstUrl}) or [\`help wanted\`](${helpWantedUrl}) queues for open tasks ready to claim, and see \`CONTRIBUTING.md\` for details.`,
    );
  }

  return clampCommentBody(lines.join('\n'));
}

export function renderResolvedComment() {
  return `${GUARD_MARKER}\n\nNo active PR collisions or claim conflicts remain on the latest update.`;
}

function escapeCell(value) {
  return String(value ?? '-')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim() || '-';
}

export function formatGuardStepSummary({
  mode,
  repo,
  prNumber,
  actorClass,
  evaluation,
  truncatedOtherPrs = false,
  truncatedLinkedIssues = false,
}) {
  const lines = [
    `## PR Collision Guard (${mode}) - \`${repo}\` (#${prNumber})`,
    '',
  ];

  if (truncatedOtherPrs) {
    lines.push(`> Warning: More than ${MAX_OTHER_PRS_TO_COMPARE} earlier open PRs exist; file-overlap checks compared the newest ${MAX_OTHER_PRS_TO_COMPARE}.`, '');
  }
  if (truncatedLinkedIssues) {
    lines.push(`> Warning: PR referenced more than ${MAX_LINKED_ISSUES} issues; inspected the first ${MAX_LINKED_ISSUES}.`, '');
  }

  const findingsSummary = evaluation.skipReason
    ? `skipped (${evaluation.skipReason})`
    : evaluation.findings.length > 0
      ? evaluation.findings.map(f => f.type).join(', ')
      : 'clean';

  lines.push('| PR | Actor | Findings | Labels + | Labels - | Auto-close |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  lines.push(
    `| #${escapeCell(prNumber)} | ${escapeCell(actorClass)} | ${escapeCell(findingsSummary)} | ${escapeCell(evaluation.labelsToAdd.join(', '))} | ${escapeCell(evaluation.labelsToRemove.join(', '))} | ${evaluation.shouldAutoClose ? 'yes' : 'no'} |`,
  );

  return lines.join('\n');
}

export async function main({ env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const repo = (env.GITHUB_REPOSITORY || 'SrivarsanK/Glide').trim();
  if (!REPO_PATTERN.test(repo)) {
    throw new Error(`Invalid repository slug: ${repo}`);
  }
  const repoOwner = repo.split('/')[0];
  const prNumber = parsePositiveInt(env.PR_NUMBER, 'PR_NUMBER');
  const live = env.LIVE === 'true';
  const autoCloseBots = env.AUTO_CLOSE_BOT_DUPLICATES === 'true';
  const headers = buildGithubHeaders(env.GITHUB_TOKEN || '');

  const prUrl = `https://api.github.com/repos/${repo}/pulls/${prNumber}`;
  const prRes = await fetchImpl(prUrl, { headers });
  if (!prRes.ok) {
    throw new Error(`GitHub API GET ${safeApiPath(prUrl)} failed with HTTP ${prRes.status}`);
  }
  const currentPr = await prRes.json();

  if (currentPr.state !== 'open') {
    const evaluation = {
      actorClass: classifyActor(currentPr, repoOwner),
      skipReason: `state-${currentPr.state || 'closed'}`,
      findings: [],
      labelsToAdd: [],
      labelsToRemove: [],
      shouldAutoClose: false,
      shouldComment: false,
      resolvedExistingComment: false,
    };
    const summary = formatGuardStepSummary({
      mode: live ? 'live' : 'dry-run',
      repo,
      prNumber,
      actorClass: evaluation.actorClass,
      evaluation,
    });
    log(summary);
    const summaryPath = typeof env.GITHUB_STEP_SUMMARY === 'string' ? env.GITHUB_STEP_SUMMARY.trim() : '';
    if (summaryPath) fs.appendFileSync(summaryPath, `${summary}\n`, 'utf8');
    return { live, evaluation, summary };
  }

  const initialActorClass = classifyActor(currentPr, repoOwner);
  if (initialActorClass === 'trusted-bot') {
    const evaluation = evaluatePrCollisions({ currentPr, repoOwner, repo, autoCloseBots });
    const summary = formatGuardStepSummary({
      mode: live ? 'live' : 'dry-run',
      repo,
      prNumber,
      actorClass: initialActorClass,
      evaluation,
    });
    log(summary);
    const summaryPath = typeof env.GITHUB_STEP_SUMMARY === 'string' ? env.GITHUB_STEP_SUMMARY.trim() : '';
    if (summaryPath) fs.appendFileSync(summaryPath, `${summary}\n`, 'utf8');
    return { live, evaluation, summary };
  }

  const currentFiles = await fetchAllPages(
    `https://api.github.com/repos/${repo}/pulls/${prNumber}/files?per_page=100`,
    headers,
    fetchImpl,
  );

  const allLinkedIssueNumbers = extractLinkedIssues(currentPr.body || '', currentPr.title || '', repo);
  const truncatedLinkedIssues = allLinkedIssueNumbers.length > MAX_LINKED_ISSUES;
  const linkedIssueNumbers = allLinkedIssueNumbers.slice(0, MAX_LINKED_ISSUES);
  const expectedRepoApiUrl = `https://api.github.com/repos/${repo.toLowerCase()}`;
  const linkedIssues = [];
  for (const issueNumber of linkedIssueNumbers) {
    const issueUrl = `https://api.github.com/repos/${repo}/issues/${issueNumber}`;
    const issueRes = await fetchImpl(issueUrl, { headers });
    if (issueRes.status === 404 || issueRes.status === 410) continue;
    if (!issueRes.ok) {
      throw new Error(`GitHub API GET ${safeApiPath(issueUrl)} failed with HTTP ${issueRes.status}`);
    }
    const issueData = await issueRes.json();
    if (
      typeof issueData?.repository_url === 'string' &&
      issueData.repository_url.trim().toLowerCase() !== expectedRepoApiUrl
    ) {
      continue;
    }
    linkedIssues.push(issueData);
  }

  const openPulls = await fetchAllPages(
    `https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`,
    headers,
    fetchImpl,
  );

  const otherPrs = openPulls
    .filter(pr => pr && pr.number !== prNumber)
    .map(pr => ({
      ...pr,
      linkedIssueNumbers: extractLinkedIssues(pr.body || '', pr.title || '', repo),
      files: [],
    }));

  const currentLinkedNonPrSet = new Set(
    linkedIssues.filter(issue => !issue?.pull_request).map(issue => issue.number),
  );
  for (const num of linkedIssueNumbers) {
    if (!linkedIssues.some(issue => issue?.number === num && issue?.pull_request)) {
      currentLinkedNonPrSet.add(num);
    }
  }

  const earlierFileCandidates = otherPrs
    .filter(other => {
      if (other.number >= prNumber) return false;
      const otherActor = classifyActor(other, repoOwner);
      if (otherActor === 'trusted-bot') return false;
      if (initialActorClass === 'maintainer' && otherActor === 'maintainer') return false;
      const alreadySameIssue = other.linkedIssueNumbers.some(n => currentLinkedNonPrSet.has(n));
      return !alreadySameIssue;
    })
    .sort((a, b) => b.number - a.number);

  const truncatedOtherPrs = earlierFileCandidates.length > MAX_OTHER_PRS_TO_COMPARE;
  const prsToFetchFiles = earlierFileCandidates.slice(0, MAX_OTHER_PRS_TO_COMPARE);

  for (const other of prsToFetchFiles) {
    other.files = await fetchAllPages(
      `https://api.github.com/repos/${repo}/pulls/${other.number}/files?per_page=100`,
      headers,
      fetchImpl,
    );
  }

  const existingComments = await fetchAllPages(
    `https://api.github.com/repos/${repo}/issues/${prNumber}/comments?per_page=100`,
    headers,
    fetchImpl,
  );
  const guardBotLogin = typeof env.GUARD_BOT_LOGIN === 'string' && env.GUARD_BOT_LOGIN.trim()
    ? env.GUARD_BOT_LOGIN.trim()
    : DEFAULT_GUARD_BOT_LOGIN;
  const existingGuardComment = [...existingComments]
    .reverse()
    .find(c => isAutomationGuardComment(c, guardBotLogin)) || null;

  // Only remove labels that were previously applied by a verified guard comment so
  // untrusted PR authors cannot strip manually added maintainer labels on edited/synchronize.
  const previouslyManagedLabels = existingGuardComment
    ? parseGuardManagedLabels(existingGuardComment.body)
    : [];

  const evaluation = evaluatePrCollisions({
    currentPr,
    currentFiles,
    linkedIssues,
    otherOpenPrs: otherPrs,
    repoOwner,
    repo,
    autoCloseBots,
    guardManagedLabels: previouslyManagedLabels,
  });

  let desiredCommentBody = null;
  if (evaluation.shouldComment) {
    desiredCommentBody = renderGuardComment({ currentPr, evaluation, repo });
  } else if (existingGuardComment) {
    evaluation.resolvedExistingComment = true;
    desiredCommentBody = renderResolvedComment();
  }

  if (live) {
    if (desiredCommentBody !== null) {
      if (!existingGuardComment) {
        const postUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/comments`;
        const postRes = await fetchImpl(postUrl, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: desiredCommentBody }),
        });
        if (!postRes.ok) {
          throw new Error(`GitHub API POST ${safeApiPath(postUrl)} failed with HTTP ${postRes.status}`);
        }
        log(`Posted guard comment on PR #${prNumber}.`);
      } else if (existingGuardComment.body !== desiredCommentBody) {
        const patchUrl = `https://api.github.com/repos/${repo}/issues/comments/${existingGuardComment.id}`;
        const patchRes = await fetchImpl(patchUrl, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ body: desiredCommentBody }),
        });
        if (!patchRes.ok) {
          throw new Error(`GitHub API PATCH ${safeApiPath(patchUrl)} failed with HTTP ${patchRes.status}`);
        }
        log(`Updated guard comment ${existingGuardComment.id} on PR #${prNumber}.`);
      } else {
        log(`Guard comment on PR #${prNumber} is already up to date.`);
      }
    }

    if (evaluation.labelsToAdd.length > 0) {
      const addLabelUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/labels`;
      const addRes = await fetchImpl(addLabelUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ labels: evaluation.labelsToAdd }),
      });
      if (!addRes.ok) {
        throw new Error(`GitHub API POST ${safeApiPath(addLabelUrl)} failed with HTTP ${addRes.status}`);
      }
      log(`Added labels [${evaluation.labelsToAdd.join(', ')}] to PR #${prNumber}.`);
    }

    for (const label of evaluation.labelsToRemove) {
      const delUrl = `https://api.github.com/repos/${repo}/issues/${prNumber}/labels/${encodeURIComponent(label)}`;
      const delRes = await fetchImpl(delUrl, {
        method: 'DELETE',
        headers,
      });
      if (delRes.status !== 404 && !delRes.ok) {
        throw new Error(`GitHub API DELETE ${safeApiPath(delUrl)} failed with HTTP ${delRes.status}`);
      }
      if (delRes.ok) {
        log(`Removed label ${label} from PR #${prNumber}.`);
      }
    }

    if (evaluation.shouldAutoClose) {
      const closeRes = await fetchImpl(prUrl, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'closed' }),
      });
      if (!closeRes.ok) {
        throw new Error(`GitHub API PATCH ${safeApiPath(prUrl)} failed with HTTP ${closeRes.status}`);
      }
      log(`Auto-closed confirmed duplicate bot PR #${prNumber}.`);
    }
  } else {
    if (desiredCommentBody !== null) {
      if (!existingGuardComment) {
        log(`dry-run: Would post guard comment on PR #${prNumber}.`);
      } else if (existingGuardComment.body !== desiredCommentBody) {
        log(`dry-run: Would update guard comment ${existingGuardComment.id} on PR #${prNumber}.`);
      }
    }
    if (evaluation.labelsToAdd.length > 0) {
      log(`dry-run: Would add labels [${evaluation.labelsToAdd.join(', ')}] to PR #${prNumber}.`);
    }
    for (const label of evaluation.labelsToRemove) {
      log(`dry-run: Would remove label ${label} from PR #${prNumber}.`);
    }
    if (evaluation.shouldAutoClose) {
      log(`dry-run: Would auto-close bot PR #${prNumber}.`);
    }
  }

  const summary = formatGuardStepSummary({
    mode: live ? 'live' : 'dry-run',
    repo,
    prNumber,
    actorClass: evaluation.actorClass,
    evaluation,
    truncatedOtherPrs,
    truncatedLinkedIssues,
  });
  log(summary);

  const summaryPath = typeof env.GITHUB_STEP_SUMMARY === 'string' ? env.GITHUB_STEP_SUMMARY.trim() : '';
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `${summary}\n`, 'utf8');
  }

  return {
    live,
    evaluation,
    desiredCommentBody,
    truncatedOtherPrs,
    truncatedLinkedIssues,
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
