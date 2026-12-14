import { describe, expect, test } from 'vitest';
import { listVueElements, updateVueSFCStyle, updateVueSFCText } from '../../packages/adapters/vue/src/index.js';

// Exact Card.vue sample from docs/guides/vue-starter.md
const card = `<script setup lang="ts">
defineProps({
  title: {
    type: String,
    default: 'Glide + Vue Starter',
  },
});
</script>

<template>
  <section class="card">
    <h1 class="title">Glide + Vue Starter</h1>
    <p class="muted">Select this card in Glide to change it visually.</p>
    <button class="cta" type="button">Get Started</button>
  </section>
</template>

<style scoped>
.card {
  padding: 16px;
}
</style>
`;

describe('Vue starter guide examples (docs/guides/vue-starter.md)', () => {
  const btn = listVueElements(card).find(e => card.split('\n')[e.line - 1]?.includes('<button'));
  const id = `src/components/Card.vue:${btn!.line}:${btn!.column}`;

  test('literal text edit matches guide diff', () => {
    const out = updateVueSFCText(card, id, 'Start Building');
    expect(out).toContain('<button class="cta" type="button">Start Building</button>');
    // script/style untouched
    expect(out.split('\n').slice(0, 9).join('\n')).toBe(card.split('\n').slice(0, 9).join('\n'));
    expect(out).toContain('.card {\n  padding: 16px;\n}');
  });

  test('padding-top style edit matches guide diff (single property, appended last)', () => {
    const out = updateVueSFCStyle(card, id, { paddingTop: '12px' });
    expect(out).toContain('<button class="cta" type="button" style="padding-top: 12px">Get Started</button>');
  });

  test('v-pre text edit is not refused (guide note)', () => {
    const withPre = card.replace('<button class="cta" type="button">', '<button v-pre class="cta" type="button">');
    const out = updateVueSFCText(withPre, id, 'Start Building');
    expect(out).toContain('Start Building');
  });

  test('v-text text edit is refused (guide boundary)', () => {
    const withVText = card.replace('<button class="cta" type="button">', '<button v-text="label" class="cta" type="button">');
    expect(() => updateVueSFCText(withVText, id, 'Start Building')).toThrow('UNSUPPORTED_OPERATION');
  });
});
