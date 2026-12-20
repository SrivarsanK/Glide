// A test that searches the editor's or the bridge's source text passes while the text is there,
// whether or not the feature works: mutation runs broke escaping, native paste, Layers hide/lock,
// sticky selectors, and jump to definition with every such test still green.
// Run the code instead (editor-script.ts picks functions and listeners from the served script),
// or check layout in a browser suite. These counts only go down: never raise one to pass.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const allowed: Record<string, number> = {
  'animation-layer.test.ts': 1,
  'artboards.test.ts': 1,
  'assets.test.ts': 7,
  'bridge.test.ts': 10,
  'canvas-selection-regressions.test.ts': 14,
  'cli.test.ts': 1,
  'code-panel.test.ts': 6,
  'edit-scope-flow.test.ts': 7,
  'editor-navigation.test.ts': 2,
  'effects.test.ts': 4,
  'frame-queries.test.ts': 2,
  'live-preview.test.ts': 9,
  'overlay.test.ts': 59,
  'package-updates.test.ts': 2,
  'previews.test.ts': 4,
  'server-security.test.ts': 1,
  'shapes.test.ts': 13,
  'test-app-regressions.test.ts': 11,
  'window-messages.test.ts': 2,
};

const servedSource = /\b(?:getEditorHTML|buildBridgeScript|buildGlideBridgeInlineScript)\(|readFileSync\([^)]*packages/;

/** Assertions that search text derived from served editor or bridge source, or from package sources. */
function sourceTextAssertions(code: string): number {
  // Declarations and later assignments, each with its whole (possibly multiline) right-hand side.
  const assignments = [...code.matchAll(/(?:\b(?:const|let|var)\s+|^\s*|[;{]\s*)(\w+)(?:\s*:[^=;\n]+)?\s*=(?![=>])\s*([^;]*)/gm)];
  const derived = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [, name, value] of assignments) {
      if (derived.has(name)) continue;
      if (servedSource.test(value) || [...derived].some(other => new RegExp(`\\b${other}\\b`).test(value))) {
        derived.add(name);
        grew = true;
      }
    }
  }
  const subject = [...derived].map(name => `${name}\\b`).concat(servedSource.source).join('|');
  // expect(text).toContain(...), or the same search spelled expect(text.includes(...)).toBe(true).
  const search = `(?:\\s*\\.\\s*(?:includes|indexOf|lastIndexOf|match|search)\\(|[^;]*?\\)\\s*\\.(?:not\\.)?(?:toContain|toMatch)\\()`;
  return [...code.matchAll(new RegExp(`expect\\(\\s*(?:${subject})${search}`, 'g'))].length;
}

test('the count follows served text through slices, assignments, and multiline initializers, and ignores code that a writer produced', () => {
  expect(sourceTextAssertions(`const html = getEditorHTML();
const css = html.slice(html.indexOf('<style>'));
expect(css).toContain('position: sticky;');
expect(getEditorHTML()).not.toMatch(/sendStyleChange/);
expect(css.indexOf('top: 0;')).toBeGreaterThan(-1);`)).toBe(3);
  expect(sourceTextAssertions(`let rendered = '';
beforeEach(() => { rendered = getEditorHTML(); });
const css = String(
  rendered
);
expect(rendered).toMatch(/sticky/);
expect(css).toContain('position: sticky;');`)).toBe(2);
  expect(sourceTextAssertions(`const code = transformJSXBatch(app, edits).code;
expect(code).toContain('className="p-4"');`)).toBe(0);
});

test('tests do not add assertions on served source text', () => {
  const dir = new URL('./', import.meta.url);
  const self = new URL(import.meta.url).pathname.split('/').pop();
  // Recursive, like Vitest's src/__tests__/**/*.test.ts; nested files are keyed by their relative path.
  const files = readdirSync(dir, { recursive: true }).map(name => String(name).replaceAll('\\', '/'));
  const counts = Object.fromEntries(files.filter(name => name.endsWith('.test.ts') && name !== self)
    .map(name => [name, sourceTextAssertions(readFileSync(new URL(name, dir), 'utf8'))] as const)
    .filter(([, count]) => count > 0));
  expect(counts, 'Run the code instead of searching its text (see AGENTS.md); if you removed some, lower the table').toEqual(allowed);
});
