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

vm.runInNewContext(`
  ${['createSourceMapping', 'createMutationTransport', 'createEditorTransport'].map(extractFunction).join('\n')}
  let socket, sent, listeners, reconnect, sequence = 0;
  class WebSocket {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 1;
    constructor() { socket = this; sent = []; listeners = {}; }
    addEventListener(type, listener) { listeners[type] = listener; }
    send(value) { sent.push(JSON.parse(value)); }
  }
  const setTimeout = callback => { reconnect = callback; };
  const receive = message => listeners.message({ data: JSON.stringify(message) });
  const transport = createEditorTransport({
    mapping: createSourceMapping(), digest: () => 'before', currentFile: () => 'App.tsx', id: () => 'edit:' + ++sequence,
    error: error => { throw new Error(error); }, prepareEdit: edit => edit, received: message => transport.accept(message),
    connecting() {}, opened() {}, closed() {}, failed() {},
  });
  transport.connect();
  listeners.open();
  receive({ type: 'authenticated' });
  const edit = { type: 'edit', file: 'App.tsx', line: 1, column: 5, change: { type: 'text', value: 'New' } };
  transport.send(edit);
  transport.send(edit);
  assert.equal(sent.length, 2);
  const [, first] = sent;
  socket.readyState = 3;
  listeners.close();
  reconnect();
  listeners.open();
  receive({ type: 'authenticated' });
  assert.equal(JSON.stringify(sent[1]), JSON.stringify(first));
  receive({ type: 'status', transactionId: 'edit:1', success: true, selectionRemaps: [
    { oldSourceId: 'App.tsx:1:5', oldHash: 'aaaaaaaa', newHash: 'bbbbbbbb', newDigest: 'after', newCoordinates: { line: 2, column: 7 } },
  ] });
  assert.equal(sent.length, 3);
  // It names the version it was made on, and the server follows it from there.
  assert.deepEqual([sent[2].edits[0].line, sent[2].edits[0].column, sent[2].edits[0].expectedDigest], [1, 5, 'before']);
`, { assert, crypto });
console.log('PASS: bundled editor parses; served transport serializes and retries queued edits, each on the version it was made on.');
