import vm from 'node:vm';
import { describe, expect, test } from 'vitest';
import { DEFAULT_CONFIG } from '../../packages/core/src/index.js';
import { getEditorScript } from '../../packages/overlay/src/editor-bundle.js';
import { getEditorHTML } from '../../packages/overlay/src/editor-html.js';
import { parsedMarkup, run } from './editor-script.js';

function bootFromServedHTML(
  config = DEFAULT_CONFIG,
  sessionToken = '',
  options: { hosted?: boolean; projectKey?: string } = {},
) {
  const html = getEditorHTML(config, sessionToken, options);
  const raw = html.match(/<script id="__glide_boot__" type="application\/json">([\s\S]*?)<\/script>/)?.[1] ?? '';
  const dom = parsedMarkup(html);
  const parsed = run('JSON.parse(raw)', { raw }) as Record<string, unknown>;
  const scriptCount = dom.filter(el => el.name === 'script').length;
  const injectedTags = dom.filter(el => el.name === 'img').length;
  return { parsed, scriptCount, injectedTags };
}

describe('editor bundle and JSON boot config (Stage 1 Step 2a)', () => {
  test('bundles editor/main.ts into a valid classic script without static imports, exports, or raw closing script tags', () => {
    const script = getEditorScript();
    expect(() => new vm.Script(script)).not.toThrow();
    expect(script).not.toMatch(/<\/script/i);
    expect(script).not.toMatch(/^\s*(?:import|export)\s/m);
  });

  test('isolates per-session tokens and config in __glide_boot__ JSON and escapes hostile script breakouts', () => {
    const hostileToken = 'tok"</script><img src=x onerror=alert(1)>&\u2028\u2029';
    const resultA = bootFromServedHTML(
      { ...DEFAULT_CONFIG, sourceAttribute: 'data-gl-src</script>', targetPort: 4321 },
      hostileToken,
      { hosted: true, projectKey: 'abcdef1234' },
    );
    const resultB = bootFromServedHTML(DEFAULT_CONFIG, 'other-token-999', { hosted: false });

    // Real HTML parser sees zero injected tags and exact expected <script> count (lucide + boot + inline editor).
    expect(resultA.injectedTags).toBe(0);
    expect(resultA.scriptCount).toBe(3);
    expect(resultA.parsed).toEqual({
      artboardLayoutKey: 'glide_artboards:abcdef1234',
      layerWorkspaceKey: 'glide_layer_workspace_v1:abcdef1234',
      appBase: '',
      socketPath: '/__glide/ws',
      sessionToken: hostileToken,
      defaultViewport: {
        width: DEFAULT_CONFIG.defaultViewport.width,
        height: DEFAULT_CONFIG.defaultViewport.height,
      },
      frameAttributes: {
        source: 'data-gl-src</script>',
        selected: DEFAULT_CONFIG.selectedAttribute,
        hover: DEFAULT_CONFIG.hoverAttribute,
      },
      targetPort: 4321,
      localOnly: true,
      hosted: true,
      loadingStatus: 'Loading app...',
    });

    expect(resultB.parsed.sessionToken).toBe('other-token-999');
    expect(resultB.parsed.hosted).toBe(false);
    expect(resultB.parsed.appBase).toBe('/__glide_proxy__');
    expect(resultB.parsed.socketPath).toBe('');

    // Session tokens never leak into the shared static editor script body.
    const staticScript = getEditorScript();
    expect(staticScript).not.toContain(hostileToken);
    expect(staticScript).not.toContain('other-token-999');
  });
});
