import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadTailwindTheme } from '../../packages/core/src/tailwind-theme.js';
import { writeV3Theme } from '../../packages/ast-writer/src/theme-config.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService, contentDigest } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const config = `/** keep */
module.exports = {
  content: ['./src/**/*.js'],
  theme: {
    extend: {
      colors: { ink: '#111111', brand: { 500: '#0369a1' } },
      fontFamily: { quote: 'Newsreader' },
    },
  },
};
`;

function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-v3-theme-'));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

test('a v3 theme edit changes extend and undo restores the config', async () => {
  const edited = writeV3Theme(config, { kind: 'color', name: 'ink', value: '#0ea5e9' });
  expect(edited).toContain("ink: '#0ea5e9'");
  expect(edited).toContain('/** keep */');
  expect(edited).toContain('content:');
  const added = writeV3Theme(edited, { kind: 'color', name: 'brand-500', value: '#0ea5e9' });
  expect(added).toContain('500:');
  expect(added).toContain('#0ea5e9');
  expect(added).not.toMatch(/['"]brand-500['"]/);
  const font = writeV3Theme(added, { kind: 'font', name: 'display', value: '"Oswald", sans-serif' });
  expect(font).toContain('display:');
  expect(font).toContain('Oswald');
  expect(font).toContain("quote: 'Newsreader'");

  const bare = 'module.exports = { content: ["./src/**/*.js"] };\n';
  const created = writeV3Theme(bare, { kind: 'color', name: 'brand', value: '#0ea5e9' });
  expect(created).toContain('theme:');
  expect(created).toContain('extend:');
  expect(created).toContain('brand:');
  expect(created).toContain('#0ea5e9');
  expect(created).toContain('content:');

  const typed = 'import type { Config } from "tailwindcss";\nexport default {\n  theme: { extend: { colors: { ink: "#111111" } } },\n} satisfies Config;\n';
  expect(writeV3Theme(typed, { kind: 'color', name: 'ink', value: 'red' })).toContain('red');
  expect(writeV3Theme(typed, { kind: 'color', name: 'ink', value: 'red' })).toContain('satisfies Config');

  expect(() => writeV3Theme('module.exports = { ...shared, theme: { extend: { colors: {} } } };\n', { kind: 'color', name: 'ink', value: '#0ea5e9' })).toThrow(/spreads another object/);
  expect(() => writeV3Theme('module.exports = shared;\n', { kind: 'color', name: 'ink', value: '#0ea5e9' })).toThrow(/static Tailwind config/);
  expect(() => writeV3Theme('export default defineConfig({ theme: { extend: {} } });\n', { kind: 'color', name: 'ink', value: '#0ea5e9' })).toThrow(/static Tailwind config/);

  const root = project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }),
    'node_modules/tailwindcss/loadConfig.js': 'module.exports = file => require(file);',
    'node_modules/tailwindcss/resolveConfig.js': `module.exports = config => ({ theme: {
      colors: { ...(config.theme && config.theme.extend && config.theme.extend.colors) },
      fontFamily: { ...(config.theme && config.theme.extend && config.theme.extend.fontFamily) },
    } });`,
    'tailwind.config.cjs': config,
  });
  const file = path.join(root, 'tailwind.config.cjs');
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Theme', diffs }) });
  const wrote = await service.execute('v3-edit', [{
    operationId: 'v3-edit', filePath: 'tailwind.config.cjs', expectedDigest: contentDigest(config),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'ink', value: '#0ea5e9' },
  }]);
  expect(wrote.error).toBeUndefined();
  expect(fs.readFileSync(file, 'utf8')).toContain('#0ea5e9');
  fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  expect(loadTailwindTheme(root).colors.get('ink')).toBe('#0ea5e9');
  expect((await service.restoreHistory('v3-undo', store, 'undo')).success).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(config);
});
