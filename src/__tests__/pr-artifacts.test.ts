import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

const read = (name: string) => fs.readFileSync(path.resolve(__dirname, '../../.github/workflows', name), 'utf8');
const publisher = read('pr-artifacts.yml');
const script = publisher.split('run: |\n')[1].replace(/^ {10}/gm, '');
/** Evaluates an `if:` made of `github.path == 'value'` parts joined by &&, and throws on anything else. */
const guard = (source: string, github: object) => source.split(' && ').every(part => {
  const [, keys, value] = part.match(/^github\.([\w.]+) == '([^']*)'$/)!;
  return keys.split('.').reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], github) === value;
});

const SHA = 'a'.repeat(40);
const hasBash = spawnSync('bash', ['-c', 'exit 0']).status === 0;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

const DOWNLOAD = 'mkdir -p report && echo png > report/editor.png';
/** Runs the workflow's own script. `gh` is a stub that knows the open pull requests as "head number sha" lines. */
function publish(head: string, pulls: string[], download = DOWNLOAD) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-pr-artifacts-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'pulls'), pulls.map(line => `${line}\n`).join(''));
  fs.writeFileSync(path.join(dir, 'bin/gh'), `#!/bin/bash
echo "$*" >> calls
case "$1" in
  api) while read -r head number sha; do [[ "$*" == *" head=$head "* ]] && echo "$number $sha"; done < pulls; exit 0 ;;
  run) ${download} ;;
esac
`, { mode: 0o755 });
  const { status } = spawnSync('bash', ['-e', '-c', script], {
    cwd: dir,
    env: { ...process.env, PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}`, GH_REPO: 'SrivarsanK/Glide', HEAD: head, HEAD_SHA: SHA, RUN_ID: '7', RUN_URL: 'https://example.test/run/7' },
  });
  const report = path.join(dir, 'report/report.md');
  return {
    status,
    published: fs.readFileSync(path.join(dir, 'calls'), 'utf8').split('\n').filter(call => call.startsWith('pr-artifact publish')),
    report: fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '',
    files: fs.readdirSync(dir),
  };
}

describe('pr-artifacts workflow', () => {
  test('CI uploads the screenshot for pull requests only', () => {
    const step = read('ci.yml').split('- name: Upload editor screenshot')[1];
    const upload = step.match(/if: (.+)/)![1];
    expect(guard(upload, { event_name: 'pull_request' })).toBe(true);
    expect(guard(upload, { event_name: 'push' })).toBe(false);
    // The screenshot is an extra: losing it must not fail the checks.
    expect(step).toContain('continue-on-error: true');
  });

  test('publishes only for a pull request run that passed in this repository', () => {
    const condition = publisher.match(/^ {4}if: (.+)/m)![1];
    const allowed = (repository: string, event: string, conclusion: string) => guard(condition, { repository, event: { workflow_run: { event, conclusion } } });
    expect(allowed('SrivarsanK/Glide', 'pull_request', 'success')).toBe(true);
    expect(allowed('someone/Glide', 'pull_request', 'success')).toBe(false);
    expect(allowed('SrivarsanK/Glide', 'push', 'success')).toBe(false);
    expect(allowed('SrivarsanK/Glide', 'pull_request', 'failure')).toBe(false);
  });

  test('the job that can write runs no pull request code', () => {
    expect(publisher).not.toMatch(/\buses:/);
    // A branch name is the contributor's text: it may only arrive through the environment.
    expect(script).not.toContain('${{');
  });

  describe.skipIf(process.platform === 'win32' && !hasBash)('script', () => {
    test('attaches the screenshot to the pull request the run came from, also when two share a commit', () => {
      const pulls = [`SrivarsanK:feat/a 10 ${SHA}`, `fork:main 11 ${SHA}`, `other:main 12 ${SHA}`];
      for (const [head, number] of [['SrivarsanK:feat/a', 10], ['fork:main', 11], ['other:main', 12]]) {
        const result = publish(String(head), pulls);
        expect(result.status).toBe(0);
        expect(result.published).toEqual([`pr-artifact publish ${number} --name editor-screenshot --body-file report/report.md --attach report/editor.png --commit ${SHA}`]);
        expect(result.report).toContain('](./editor.png)');
        // CI builds the commit merged into the base branch, and a reopened pull request can reuse the commit.
        expect(result.report).toContain(`A preview from [this CI run](https://example.test/run/7), which built commit ${SHA} merged into the base branch.`);
        // The pull request's code made the image, and the report is posted in this repository's name.
        expect(result.report).toContain('not a verified result');
      }
    });

    test('skips a commit that is no longer the head, and a branch without an open pull request', () => {
      for (const pulls of [[`fork:main 11 ${'b'.repeat(40)}`], []]) {
        expect(publish('fork:main', pulls)).toMatchObject({ status: 0, published: [] });
      }
    });

    test('skips a pull request that gets a push while the screenshot downloads', () => {
      const pushed = `${DOWNLOAD}; echo "fork:main 11 ${'b'.repeat(40)}" > pulls`;
      expect(publish('fork:main', [`fork:main 11 ${SHA}`], pushed)).toMatchObject({ status: 0, published: [] });
    });

    test('skips a run without a screenshot', () => {
      expect(publish('fork:main', [`fork:main 11 ${SHA}`], 'exit 1')).toMatchObject({ status: 0, published: [] });
    });

    test('does not run a branch name as a command', () => {
      const head = 'fork:$(touch${IFS}owned)`touch${IFS}owned`;touch${IFS}owned';
      const result = publish(head, [`${head} 11 ${SHA}`]);
      expect(result.published).toHaveLength(1);
      expect(result.files).not.toContain('owned');
    });
  });
});
