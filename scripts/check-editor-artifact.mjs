import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { parse } from '@babel/parser';
import { getEditorHTML } from '../dist/index.js';

// Run after npm run build. This verifies the bundled served code, not a fresh install.
const repoRoot = fileURLToPath(new URL('../', import.meta.url));
assert.equal(fs.existsSync(path.join(repoRoot, 'dist/types/overlay/editor')), false, 'Browser-only editor internals must not enter published dist/types/');
for (const bundleName of ['index.js', 'cli.js', 'vite-plugin.js']) {
  const bundleCode = fs.readFileSync(path.join(repoRoot, 'dist', bundleName), 'utf8');
  assert.equal(/['"]esbuild['"]/.test(bundleCode), false, `Published dist/${bundleName} must not carry a runtime esbuild dependency`);
}

const html = getEditorHTML();
const bootMatch = html.match(/<script id="__glide_boot__" type="application\/json">([\s\S]*?)<\/script>/);
assert.ok(bootMatch, 'The distribution must include the JSON boot payload');
const boot = JSON.parse(bootMatch[1]);
assert.equal(typeof boot.appBase, 'string');
assert.equal(typeof boot.socketPath, 'string');

const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
assert.ok(script, 'The distribution must contain the served editor script');
new vm.Script(script);

const ast = parse(script);
function extractFunction(name) {
  for (const node of ast.program.body) {
    if (node.type === 'FunctionDeclaration' && node.id?.name === name) {
      return script.slice(node.start, node.end);
    }
  }
  throw new Error(`Missing bundled helper function: ${name}`);
}

const createSourceMappingSrc = extractFunction('createSourceMapping');
const createMutationTransportSrc = extractFunction('createMutationTransport');
const fileVersionsSrc = ['normalizePathSlash', 'sameSourceFile', 'getFileDigest'].map(extractFunction).join('\n');
const start = script.indexOf('if (!sourceTransport) sourceTransport =');
assert.ok(start >= 0, 'The distribution must use the shared mutation transport');
const transport = script.slice(start, script.indexOf('socket.send =', start));

vm.runInNewContext(`
  ${createSourceMappingSrc}
  ${createMutationTransportSrc}
  ${fileVersionsSrc}
  const sourceMapping = createSourceMapping();
  let sourceTransport = null;
  const sent = [];
  const socket = { sendRaw: value => sent.push(JSON.parse(value)) };
  const fileDigests = new Map([['App.tsx', 'before']]), sourceFileAliases = new Map();
  const currentFile = 'App.tsx';
  let sequence = 0;
  const crypto = { randomUUID: () => String(++sequence) };
  const showToast = (kind, error) => { throw new Error(error); };
  let pendingBatch = null;
  const updateStagingBarUI = () => {};
  ${transport}
  sourceTransport.connected();
  const edit = { type: 'edit', file: 'App.tsx', line: 1, column: 5, change: { type: 'text', value: 'New' } };
  sourceTransport.send(JSON.stringify(edit));
  sourceTransport.send(JSON.stringify(edit));
  assert.equal(sent.length, 1);
  sourceTransport.disconnected();
  sourceTransport.connected();
  assert.equal(JSON.stringify(sent[0]), JSON.stringify(sent[1]));
  sourceTransport.accept({ type: 'status', transactionId: 'edit:1', success: true, selectionRemaps: [
    { oldSourceId: 'App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'after', newCoordinates: { line: 2, column: 7 } },
  ] });
  assert.equal(sent.length, 3);
  assert.equal(sent[2].edits[0].line, 2);
  assert.equal(sent[2].edits[0].column, 7);
  assert.equal(sent[2].edits[0].expectedDigest, 'after');
`, { assert });
console.log('PASS: bundled editor parses; served transport serializes, retries, and remaps queued edits.');
