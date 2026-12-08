import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadTailwindTheme } from '../../packages/core/src/tailwind-theme.js';
import { parseColor } from '../../packages/core/src/tailwind-tokens.js';
import { v3ColorVariable, writeV3Theme } from '../../packages/ast-writer/src/theme-config.js';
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

test('a shadcn token is edited at its :root variable', async () => {
  const css = ':root { --brand: 262 83% 58%; }\n.dark { --brand: 210 40% 98%; }\n';
  const source = "module.exports = { theme: { extend: { colors: { brand: 'hsl(var(--brand) / <alpha-value>)' } } } };\n";
  const root = project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }),
    'node_modules/tailwindcss/loadConfig.js': 'module.exports = file => require(file);',
    'node_modules/tailwindcss/resolveConfig.js': `module.exports = config => ({ theme: {
      colors: { ...(config.theme && config.theme.extend && config.theme.extend.colors) },
    } });`,
    'tailwind.config.cjs': source,
    'src/app.css': css,
  });
  const configFile = path.join(root, 'tailwind.config.cjs');
  const cssFile = path.join(root, 'src/app.css');
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Theme', diffs }) });
  const wrote = await service.execute('shadcn', [{
    operationId: 'shadcn', filePath: 'tailwind.config.cjs', expectedDigest: contentDigest(source),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'brand', value: '#0ea5e9' },
  }]);
  expect(wrote.error).toBeUndefined();
  expect(fs.readFileSync(configFile, 'utf8')).toBe(source);
  const edited = fs.readFileSync(cssFile, 'utf8');
  expect(edited).not.toContain('262 83% 58%');
  expect(edited).toContain('210 40% 98%');
  fs.utimesSync(cssFile, new Date(), new Date(Date.now() + 5000));
  const theme = loadTailwindTheme(root);
  const got = parseColor(theme.colors.get('brand') || '')!;
  const want = parseColor('#0ea5e9')!;
  expect(Math.abs(got.r - want.r)).toBeLessThanOrEqual(1);
  expect(Math.abs(got.g - want.g)).toBeLessThanOrEqual(1);
  expect(Math.abs(got.b - want.b)).toBeLessThanOrEqual(1);
  expect(theme.darkColors?.get('brand')).toBe('hsl(210 40% 98%)');
  const dark = await service.execute('shadcn-dark', [{
    operationId: 'shadcn-dark', filePath: 'tailwind.config.cjs', expectedDigest: contentDigest(source),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'brand', value: '#0369a1', mode: 'dark' },
  }]);
  expect(dark.error).toBeUndefined();
  expect(fs.readFileSync(configFile, 'utf8')).toBe(source);
  const afterDark = fs.readFileSync(cssFile, 'utf8');
  expect(afterDark).not.toContain('210 40% 98%');
  expect(afterDark).not.toContain('262 83% 58%');
  fs.utimesSync(cssFile, new Date(), new Date(Date.now() + 10000));
  const darkened = loadTailwindTheme(root);
  const darkGot = parseColor(darkened.darkColors?.get('brand') || '')!;
  const darkWant = parseColor('#0369a1')!;
  expect(Math.abs(darkGot.r - darkWant.r)).toBeLessThanOrEqual(1);
  expect(Math.abs(darkGot.g - darkWant.g)).toBeLessThanOrEqual(1);
  expect(Math.abs(darkGot.b - darkWant.b)).toBeLessThanOrEqual(1);
  const lightStill = parseColor(darkened.colors.get('brand') || '')!;
  expect(Math.abs(lightStill.r - want.r)).toBeLessThanOrEqual(1);
  expect((await service.restoreHistory('shadcn-undo-dark', store, 'undo')).success).toBe(true);
  expect((await service.restoreHistory('shadcn-undo', store, 'undo')).success).toBe(true);
  expect(fs.readFileSync(cssFile, 'utf8')).toBe(css);
  expect(fs.readFileSync(configFile, 'utf8')).toBe(source);
});

test('a v3 fontFamily array can be edited, spread arrays are refused, and theme.colors variables are detected', () => {
  const withArray = "module.exports = { theme: { extend: { fontFamily: { display: ['Inter', 'sans-serif'] } } } };\n";
  const updated = writeV3Theme(withArray, { kind: 'font', name: 'display', value: '"Oswald", "Helvetica Neue", sans-serif' });
  expect(updated).toMatch(/display:\s*\[['"]Oswald['"],\s*['"]Helvetica Neue['"],\s*['"]sans-serif['"]\]/);

  const withSpread = "module.exports = { theme: { extend: { fontFamily: { sans: ['Inter', ...defaultTheme.fontFamily.sans] } } } };\n";
  expect(() => writeV3Theme(withSpread, { kind: 'font', name: 'sans', value: 'Inter, sans-serif' })).toThrow(/static list of names/);

  const baseColors = "module.exports = { theme: { colors: { brand: 'hsl(var(--brand) / <alpha-value>)' } } };\n";
  expect(v3ColorVariable(baseColors, 'brand')).toEqual({ variable: '--brand', channels: true, hasAlphaSlot: true });
});

test('a v3 shadcn token whose :root variable lives in a secondary stylesheet edits that stylesheet', async () => {
  const indexCss = '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n';
  const tokensCss = ':root { --brand: 262 83% 58%; }\n.dark { --brand: 210 40% 98%; }\n';
  const source = "module.exports = { theme: { extend: { colors: { brand: 'hsl(var(--brand) / <alpha-value>)' } } } };\n";
  const root = project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '3.4.17' }),
    'node_modules/tailwindcss/loadConfig.js': 'module.exports = file => require(file);',
    'node_modules/tailwindcss/resolveConfig.js': 'module.exports = config => ({ theme: { colors: { ...(config.theme && config.theme.extend && config.theme.extend.colors) } } });',
    'tailwind.config.cjs': source,
    'src/index.css': indexCss,
    'src/tokens.css': tokensCss,
  });
  const service = new MutationService(root);
  const res = await service.execute('split-v3', [{
    operationId: 'split-v3', filePath: 'tailwind.config.cjs', expectedDigest: contentDigest(source),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'brand', value: '#0ea5e9' },
  }]);
  expect(res.error).toBeUndefined();
  expect(fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')).toBe(indexCss);
  expect(fs.readFileSync(path.join(root, 'src/tokens.css'), 'utf8')).not.toContain('262 83% 58%');
});

test('reads and writes multi-level nested v3 token objects and DEFAULT entries', () => {
  const nested = `module.exports = {
  theme: {
    extend: {
      colors: {
        sidebar: {
          primary: {
            DEFAULT: '#111111',
            foreground: 'var(--sidebar-fg)',
          },
        },
      },
    },
  },
};
`;
  expect(v3ColorVariable(nested, 'sidebar-primary-foreground')).toEqual({
    variable: '--sidebar-fg',
    channels: false,
    hasAlphaSlot: false,
  });
  const updatedFg = writeV3Theme(nested, { kind: 'color', name: 'sidebar-primary-foreground', value: '#e2e8f0' });
  expect(updatedFg).toContain("foreground: '#e2e8f0'");
  const updatedDefault = writeV3Theme(updatedFg, { kind: 'color', name: 'sidebar-primary', value: '#0284c7' });
  expect(updatedDefault).toContain("DEFAULT: '#0284c7'");
});
