import { afterEach, expect, test } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadTailwindTheme } from '../../packages/core/src/tailwind-theme.js';
import { findThemeStylesheet, findVariableStylesheet, writeV4Theme } from '../../packages/core/src/theme-writer.js';
import { HistoryStore } from '../../packages/server/src/history-manager.js';
import { MutationService, contentDigest, type MutationOperation, type ThemeChange } from '../../packages/server/src/mutation-service.js';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const styled = `@import "tailwindcss";

/* brand */
@theme {
  --color-ink: #111111; /* keep */
  --font-sans: Georgia, serif;
  --font-weight-normal: 400;
}
`;

function project(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-theme-write-'));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
  return root;
}

test('a v4 theme edit keeps comments and formatting, and undo restores the stylesheet', async () => {
  const edited = writeV4Theme(styled, { kind: 'color', name: 'ink', value: '#0ea5e9' });
  expect(edited).toBe(styled.replace('#111111', '#0ea5e9'));
  const added = writeV4Theme(edited, { kind: 'color', name: 'brand-500', value: 'oklch(62.8% 0.2577 29.23)' });
  expect(added).toBe(edited.replace('  --font-weight-normal: 400;\n', '  --font-weight-normal: 400;\n  --color-brand-500: oklch(62.8% 0.2577 29.23);\n'));
  const font = writeV4Theme(added, { kind: 'font', name: 'sans', value: '"Newsreader", serif' });
  expect(font).toContain('--font-sans: "Newsreader", serif;');
  expect(font).toContain('/* brand */');
  expect(font).toContain('/* keep */');
  expect(font).toContain('--font-weight-normal: 400;');

  const odd = '@import "tailwindcss";\n@theme {\n   --color-ink: #111;\n}\n';
  expect(writeV4Theme(odd, { kind: 'color', name: 'brand', value: 'red' })).toBe(odd.replace('   --color-ink: #111;\n', '   --color-ink: #111;\n   --color-brand: red;\n'));

  const later = '@import "tailwindcss";\n@theme {\n  --color-ink: #111;\n}\n@theme {\n  --color-ink: #222;\n}\n';
  const replaced = writeV4Theme(later, { kind: 'color', name: 'ink', value: '#333' });
  expect(replaced).toContain('--color-ink: #111;');
  expect(replaced).toContain('--color-ink: #333;');
  expect(replaced).not.toContain('#222');

  const root = project({ 'src/app.css': styled });
  const file = path.join(root, 'src', 'app.css');
  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Theme', diffs }) });
  const run = (id: string, change: ThemeChange, digest: string) => service.execute(id, [{
    operationId: id, filePath: 'src/app.css', expectedDigest: digest, line: 1, column: 1, change,
  } satisfies MutationOperation]);

  const first = await run('edit', { type: 'theme', kind: 'color', name: 'ink', value: '#0ea5e9' }, contentDigest(styled));
  expect(first.error).toBeUndefined();
  expect(fs.readFileSync(file, 'utf8')).toBe(edited);
  const second = await run('add', { type: 'theme', kind: 'color', name: 'brand-500', value: '#0ea5e9' }, contentDigest(edited));
  expect(second.success).toBe(true);
  const withToken = fs.readFileSync(file, 'utf8');
  expect(withToken).toContain('--color-brand-500: #0ea5e9;');
  expect(withToken).toContain('/* keep */');
  const theme = loadTailwindTheme(root);
  expect(theme.colors.get('brand-500')).toBe('#0ea5e9');
  expect(theme.projectColors.has('brand-500')).toBe(true);

  const undone = await service.restoreHistory('undo-add', store, 'undo');
  expect(undone.success).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(edited);
  expect(loadTailwindTheme(root).colors.has('brand-500')).toBe(false);
  expect((await service.restoreHistory('undo-edit', store, 'undo')).success).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(styled);

  const bareRoot = project({ 'src/app.css': '@import "tailwindcss";\n/* stay */\n' });
  const bareFile = path.join(bareRoot, 'src', 'app.css');
  const bareStore = new HistoryStore();
  const bare = new MutationService(bareRoot, { onPersist: diffs => bareStore.push({ description: 'Theme', diffs }) });
  const created = await bare.execute('create', [{
    operationId: 'create', filePath: 'src/app.css', expectedDigest: contentDigest('@import "tailwindcss";\n/* stay */\n'),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'brand-500', value: '#0ea5e9' },
  }]);
  expect(created.success).toBe(true);
  expect(fs.readFileSync(bareFile, 'utf8')).toBe('@import "tailwindcss";\n/* stay */\n\n@theme {\n  --color-brand-500: #0ea5e9;\n}\n');
  expect((await bare.restoreHistory('undo-create', bareStore, 'undo')).success).toBe(true);
  expect(fs.readFileSync(bareFile, 'utf8')).toBe('@import "tailwindcss";\n/* stay */\n');
});

test('a var() color is edited at :root, and .dark is its own value', () => {
  const css = `@import "tailwindcss";
@theme {
  --color-primary: var(--primary);
}
:root { --primary: #111111; }
.dark { --primary: #eeeeee; }
`;
  const edited = writeV4Theme(css, { kind: 'color', name: 'primary', value: '#0ea5e9' });
  expect(edited).toContain('--color-primary: var(--primary)');
  expect(edited).toContain('--primary: #0ea5e9');
  expect(edited).toContain('--primary: #eeeeee');
  expect(edited).not.toContain('#111111');
  const dark = writeV4Theme(css, { kind: 'color', name: 'primary', value: '#0369a1', mode: 'dark' });
  expect(dark).toContain('--primary: #111111');
  expect(dark).toContain('--primary: #0369a1');
  expect(dark).not.toContain('#eeeeee');
  expect(() => writeV4Theme(css.replace('.dark { --primary: #eeeeee; }\n', ''), { kind: 'color', name: 'primary', value: '#0369a1', mode: 'dark' })).toThrow(/no \.dark value/);
});

test('multi-stylesheet v4 @theme and :root/.dark variables resolve and edit cleanly across files', async () => {
  const indexCss = '@import "tailwindcss";\n@import "./tokens.css";\n@import "./theme.css";\n';
  const themeCss = '@theme {\n  --color-primary: var(--primary);\n}\n';
  const tokensCss = ':root { --primary: #111111; }\n.dark { --primary: #eeeeee; }\n';
  const root = project({
    'src/index.css': indexCss,
    'src/theme.css': themeCss,
    'src/tokens.css': tokensCss,
  });
  expect(path.basename(findThemeStylesheet(root, 'color', 'primary')!)).toBe('theme.css');
  expect(path.basename(findVariableStylesheet(root, '--primary', false)!)).toBe('tokens.css');
  expect(path.basename(findVariableStylesheet(root, '--primary', true)!)).toBe('tokens.css');

  const store = new HistoryStore();
  const service = new MutationService(root, { onPersist: diffs => store.push({ description: 'Theme', diffs }) });
  const light = await service.execute('split-light', [{
    operationId: 'split-light', filePath: 'src/theme.css', expectedDigest: contentDigest(themeCss),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'primary', value: '#0ea5e9' },
  }]);
  expect(light.error).toBeUndefined();
  expect(fs.readFileSync(path.join(root, 'src/theme.css'), 'utf8')).toBe(themeCss);
  expect(fs.readFileSync(path.join(root, 'src/tokens.css'), 'utf8')).toContain('--primary: #0ea5e9;');

  const dark = await service.execute('split-dark', [{
    operationId: 'split-dark', filePath: 'src/theme.css', expectedDigest: contentDigest(themeCss),
    line: 1, column: 1, change: { type: 'theme', kind: 'color', name: 'primary', value: '#0369a1', mode: 'dark' },
  }]);
  expect(dark.error).toBeUndefined();
  expect(fs.readFileSync(path.join(root, 'src/tokens.css'), 'utf8')).toContain('.dark { --primary: #0369a1; }');

  expect((await service.restoreHistory('undo-split-dark', store, 'undo')).success).toBe(true);
  expect((await service.restoreHistory('undo-split-light', store, 'undo')).success).toBe(true);
  expect(fs.readFileSync(path.join(root, 'src/tokens.css'), 'utf8')).toBe(tokensCss);
});

test('a theme value cannot close the block or use double hyphens or uppercase names', () => {
  const css = '@import "tailwindcss";\n';
  expect(() => writeV4Theme(styled, { kind: 'color', name: 'Brand', value: '#0ea5e9' })).toThrow(/single hyphens/);
  expect(() => writeV4Theme(styled, { kind: 'color', name: 'brand--500', value: '#0ea5e9' })).toThrow(/single hyphens/);
  expect(() => writeV4Theme(styled, { kind: 'font', name: 'weight-normal', value: 'sans-serif' })).toThrow(/single hyphens/);
  expect(() => writeV4Theme(styled, { kind: 'color', name: 'ink', value: '#0ea5e9; } body { color: red' })).toThrow(/color value/);
  expect(() => writeV4Theme(styled, { kind: 'color', name: 'brand', value: 'var(--brand)' })).toThrow(/color value/);
  expect(() => writeV4Theme(styled, { kind: 'font', name: 'display', value: 'sans-serif; } * { color: red' })).toThrow(/not raw CSS/);
  expect(() => writeV4Theme(styled, { kind: 'font', name: 'display', value: 'var(--font)' })).toThrow(/not raw CSS/);
  expect(() => writeV4Theme('body { color: red; }\n', { kind: 'color', name: 'brand', value: '#0ea5e9' })).toThrow(/Tailwind stylesheet/);
  expect(() => writeV4Theme('}', { kind: 'color', name: 'brand', value: '#0ea5e9' })).toThrow(/could not be parsed/);
  expect(writeV4Theme(css, { kind: 'font', name: 'display', value: '"Oswald", sans-serif' })).toContain('--font-display: "Oswald", sans-serif;');

  // Multi-hyphen token names write and read back cleanly
  const multi = writeV4Theme(styled, { kind: 'color', name: 'brand-blue-500', value: '#2563eb' });
  const sidebar = writeV4Theme(multi, { kind: 'color', name: 'sidebar-primary-foreground', value: '#f8fafc' });
  expect(sidebar).toContain('--color-brand-blue-500: #2563eb;');
  expect(sidebar).toContain('--color-sidebar-primary-foreground: #f8fafc;');

  const multiRoot = project({
    'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
    'src/index.css': sidebar,
  });
  const loaded = loadTailwindTheme(multiRoot);
  expect(loaded.colors.get('brand-blue-500')).toBe('#2563eb');
  expect(loaded.colors.get('sidebar-primary-foreground')).toBe('#f8fafc');

  // Alternative dark selectors (html.dark, :root.dark, [data-theme="dark"], [data-mode="dark"])
  for (const selector of ['html.dark', ':root.dark', '[data-theme="dark"]', '[data-mode="dark"]']) {
    const selRoot = project({
      'node_modules/tailwindcss/package.json': JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
      'src/tokens.css': `:root { --primary: #111111; }\n${selector} { --primary: #eeeeee; }\n`,
      'src/theme.css': '@import "tailwindcss";\n@theme {\n  --color-primary: var(--primary);\n}\n',
    });
    expect(findVariableStylesheet(selRoot, '--primary', true)).toContain('tokens.css');
    const updatedDark = writeV4Theme(
      `@import "tailwindcss";\n@theme {\n  --color-primary: var(--primary);\n}\n:root { --primary: #111111; }\n${selector} { --primary: #eeeeee; }\n`,
      { kind: 'color', name: 'primary', value: '#38bdf8', mode: 'dark' },
    );
    expect(updatedDark).toContain(`${selector} { --primary: #38bdf8; }`);
  }

  // Translucent alpha handling on hsl(var(...)) vs hsl(var(...) / <alpha-value>)
  const noSlot = `@import "tailwindcss";\n@theme {\n  --color-brand: hsl(var(--brand));\n}\n:root { --brand: 220 90% 50%; }\n`;
  expect(writeV4Theme(noSlot, { kind: 'color', name: 'brand', value: 'rgba(14, 165, 233, 0.5)' })).toContain('/ 0.5');

  const withSlot = `@import "tailwindcss";\n@theme {\n  --color-brand: hsl(var(--brand) / <alpha-value>);\n}\n:root { --brand: 220 90% 50%; }\n`;
  expect(() => writeV4Theme(withSlot, { kind: 'color', name: 'brand', value: 'rgba(14, 165, 233, 0.5)' })).toThrow(/opaque color/);
});

test('entry-imported theme and variable stylesheets take precedence over unreferenced z-overrides.css', () => {
  const root = project({
    'src/main.tsx': "import './theme.css';\n",
    'src/tokens.css': ':root { --primary: #111111; }\n.dark { --primary: #eeeeee; }\n',
    'src/theme.css': '@import "tailwindcss";\n@import "./tokens.css";\n@theme {\n  --color-primary: var(--primary);\n}\n',
    'src/z-overrides.css': '@theme {\n  --color-primary: var(--primary);\n}\n:root { --primary: #999999; }\n.dark { --primary: #222222; }\n',
  });

  expect(path.basename(findThemeStylesheet(root, 'color', 'primary')!)).toBe('theme.css');
  expect(path.basename(findVariableStylesheet(root, '--primary', false)!)).toBe('tokens.css');
  expect(path.basename(findVariableStylesheet(root, '--primary', true)!)).toBe('tokens.css');
});
