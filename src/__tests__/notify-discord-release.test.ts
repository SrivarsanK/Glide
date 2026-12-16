import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  buildReleaseEmbed,
  extractChangelogSection,
  main,
  postDiscordWebhook,
} from '../../scripts/notify-discord-release.mjs';

const changelog = [
  '# Changelog', '', '## [3.1.10]', '', '- Different release.', '',
  '## [3.1.1] — 2026-12-10', '', '### Added', '- New editor controls.', '', '---', '',
  '## v3.1.0', '', '- Previous release.',
].join('\r\n');
const notes = '### Added\n- New editor controls.';
const webhookUrl = 'https://discord.com/api/webhooks/123456789012345678/example-test-token';
const payload = buildReleaseEmbed({ version: '3.1.1', notes, repo: 'SrivarsanK/Glide' });

describe('notify-discord-release', () => {
  it.each(['3.1.1', 'v3.1.1'])('extracts only the exact changelog section for %s', version => {
    expect(extractChangelogSection(changelog, version)).toBe(notes);
    expect(extractChangelogSection(changelog, '3.1.0')).toBe('- Previous release.');
  });

  it('throws a clear error for a missing version', () => {
    expect(() => extractChangelogSection(changelog, '3.1.2')).toThrow('Release v3.1.2 was not found in the changelog.');
  });

  it('keeps Markdown headings inside fenced examples without confusing them with releases', () => {
    const markdown = [
      '```md', '## [3.1.1]', '- Not a release.', '```',
      '## [3.1.1]', '~~~md', '## [3.1.2]', '~~~', '- Still part of 3.1.1.',
      '## [3.1.0]', '- Another release.',
    ].join('\n');
    expect(extractChangelogSection(markdown, '3.1.1')).toBe('~~~md\n## [3.1.2]\n~~~\n- Still part of 3.1.1.');
  });

  it('keeps links and truncates at the embed limit without splitting an emoji', () => {
    const { embeds, allowed_mentions } = buildReleaseEmbed({
      version: 'v3.1.1',
      notes: 'a'.repeat(4094) + '🙂 plus more notes',
      repo: 'test-owner/test-repo',
    });
    const [embed] = embeds;
    expect(embed.title).toBe('Glide v3.1.1 released');
    expect(embed.description).toBe('a'.repeat(4094) + '…');
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    expect(embed.url).toBe('https://github.com/test-owner/test-repo/releases/tag/v3.1.1');
    expect(embed.fields[0].value).toContain(embed.url);
    expect(embed.fields[0].value).toContain('https://www.npmjs.com/package/@srivarsank/glide');
    expect(embed.fields[0].value).toContain('https://www.glidesrc.com');
    expect(allowed_mentions.parse).toEqual([]);
    expect(payload.embeds[0].description).toBe(notes);
  });

  it.each([
    'http://discord.com/api/webhooks/123456789012345678/example-test-token',
    'https://discord.com.example.invalid/api/webhooks/123456789012345678/example-test-token',
    'https://discord.com:8443/api/webhooks/123456789012345678/example-test-token',
    'https://name:example-test-token@discord.com/api/webhooks/123456789012345678/example-test-token',
    'https://discord.com/api/webhooks/123456789012345678',
    'https://discord.com/api/v10/channels/123456789012345678/messages',
    'example-test-token',
  ])('rejects a non-webhook destination without echoing the credential', async url => {
    const fetchImpl = vi.fn();
    await expect(postDiscordWebhook({ webhookUrl: url, payload, fetchImpl }))
      .rejects.toThrow(/^Expected an HTTPS Discord webhook URL at discord\.com\/api\/webhooks\/\.$/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('posts JSON to a valid webhook and does not follow redirects', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await postDiscordWebhook({ webhookUrl, payload, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledWith(webhookUrl, expect.objectContaining({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
    }));
  });

  it('reports only the HTTP status, not a response or transport error containing the webhook', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(webhookUrl, { status: 403 }))
      .mockRejectedValueOnce(new Error(`Connection failed: ${webhookUrl}`));
    await expect(postDiscordWebhook({ webhookUrl, payload, fetchImpl }))
      .rejects.toThrow(/^Discord webhook rejected the release announcement \(HTTP 403\)\.$/);
    await expect(postDiscordWebhook({ webhookUrl, payload, fetchImpl }))
      .rejects.toThrow(/^Discord webhook request failed\.$/);
  });

  it('prints a custom changelog with no webhook or HTTP request in dry-run mode', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-release-notes-'));
    try {
      const file = path.join(dir, 'RELEASES.md');
      fs.writeFileSync(file, changelog);
      const fetchImpl = vi.fn();
      const log = vi.fn();
      await main({ argv: ['--version', 'v3.1.1', '--changelog', file, '--dry-run'], env: {}, fetchImpl, log });
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledOnce();
      expect(JSON.parse(log.mock.calls[0][0])).toEqual(payload);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defaults to the package version when invoked directly from another directory', () => {
    const script = fileURLToPath(new URL('../../scripts/notify-discord-release.mjs', import.meta.url));
    const manifest = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    const output = execFileSync(process.execPath, [script, '--dry-run'], {
      cwd: os.tmpdir(),
      env: {},
      encoding: 'utf8',
    });
    expect(JSON.parse(output).embeds[0].title).toBe(`Glide v${manifest.version} released`);
  });
});
