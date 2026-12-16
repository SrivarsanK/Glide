import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DEFAULT_CONFIG } from '@srivarsank/core';
import { GlideServer } from '@srivarsank/server';
import { expect, test } from 'vitest';
import WebSocket from 'ws';
import { ProjectPaths } from '../../packages/server/src/project-paths.js';

test('the read-only Code panel returns ordinary JSON, JSONC, and MDX project sources', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-code-panel-source-'));
  const fixtures = [
    { file: 'package.json', language: 'json', code: '{"name":"example"}\n' },
    { file: 'src/example.jsonc', language: 'json', code: '{\n  // Options\n  "enabled": true\n}\n' },
    { file: 'src/pages/example.mdx', language: 'mdx', code: '# Example\n\n<Card title="Hello" />\n' },
  ];
  const server = new GlideServer(0, 5173, DEFAULT_CONFIG, root);
  let socket: WebSocket | undefined;
  try {
    for (const { file, code } of fixtures) {
      const target = path.join(root, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, code);
    }
    await server.start();
    const port = (server as any).servedPort();
    const token = (server as any).sessionToken;
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Origin: `http://127.0.0.1:${port}` } });
    socket = ws;
    await new Promise<void>((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    ws.send(JSON.stringify({ type: 'hello', token }));
    let requestId = 0;
    const ask = (file: string, includeFile: boolean) => new Promise<any>((resolve, reject) => {
      const id = ++requestId;
      const timer = setTimeout(() => {
        ws.off('message', onMessage);
        reject(new Error('No element-source response.'));
      }, 2000);
      const onMessage = (raw: WebSocket.RawData) => {
        const message = JSON.parse(raw.toString());
        if (message.type !== 'element-source' || message.requestId !== id) return;
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(message);
      };
      ws.on('message', onMessage);
      ws.send(JSON.stringify({ type: 'get-element-source', requestId: id, file, line: 1, column: 1, includeFile }));
    });

    const replies = await Promise.all(fixtures.map(({ file }) => ask(file, true)));
    expect(replies).toMatchObject(fixtures.map(({ file, language, code }) => ({
      success: true,
      relFile: file,
      language,
      fullCode: code,
      truncated: false,
    })));

    const paths = new ProjectPaths(root);
    for (const { file } of fixtures) {
      expect(await ask(file, false)).toMatchObject({ success: false });
      expect(() => paths.sourceFile(file)).toThrow('UNSUPPORTED_OPERATION');
    }
  } finally {
    socket?.close();
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('limits the extra formats to visible Code panel sources', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-code-panel-paths-'));
  try {
    const paths = new ProjectPaths(root);
    for (const file of ['example.json', 'fixtures/example.json', 'src/.local/example.jsonc', 'src/private/example.mdx']) {
      const target = path.join(root, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, 'ordinary fixture');
      expect(() => paths.codePanelFile(file)).toThrow('UNSUPPORTED_OPERATION');
    }
    const pathToConfig = path.join(root, 'glide.config.json');
    fs.writeFileSync(pathToConfig, '{}');
    expect(paths.codePanelFile('glide.config.json')).toBe(fs.realpathSync.native(pathToConfig));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
