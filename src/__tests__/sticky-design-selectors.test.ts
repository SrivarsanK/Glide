import { describe, expect, it } from 'vitest';
import { getEditorHTML } from '@srivarsank/overlay';

describe('Design panel sticky selectors', () => {
  it('pins Breakpoint, State, Format, and edit-scope controls at the top with an opaque panel background', () => {
    const html = getEditorHTML();
    expect(html).toContain('.design-controls-sticky');
    expect(html).toContain('position: sticky;');
    expect(html).toContain('top: 0;');
    expect(html).toContain('z-index: 5;');
    expect(html).toContain('background: var(--bg-panel);');

    const start = html.indexOf('<div class="design-controls-sticky">');
    expect(start).toBeGreaterThan(-1);
    const section = html.slice(start, start + 1200);
    expect(section).toContain('id="edit-breakpoint"');
    expect(section).toContain('id="edit-pseudo-state"');
    expect(section).toContain('id="edit-representation"');
    expect(section).toContain('id="edit-scope-row"');
  });
});
