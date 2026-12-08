/**
 * @srivarsank/babel-plugin — JSX source stamping.
 * Injects data-gl-source="path:line:col" onto every JSX element at dev build time.
 */

import * as nodePath from 'path';
import type { PluginObj } from '@babel/core';

const REACT_NON_DOM = new Set(['Fragment', 'Suspense', 'StrictMode', 'Profiler']);
const R3F_INTRINSICS = new Set(['mesh', 'primitive', 'instancedMesh', 'skinnedMesh', 'bufferAttribute']);

/** Whether a JSX opening element represents a non-DOM React wrapper or custom-reconciler intrinsic. */
export function isSkippedJSXOpeningElement(path: any): boolean {
  const name = path.node.name;
  if (!name) return false;
  if (name.type === 'JSXMemberExpression') {
    const prop = name.property?.type === 'JSXIdentifier' ? name.property.name : '';
    return REACT_NON_DOM.has(prop) || prop === 'Provider' || prop === 'Consumer';
  }
  if (name.type === 'JSXIdentifier') {
    const tag = name.name;
    if (REACT_NON_DOM.has(tag)) return true;
    const binding = path.scope?.getBinding(tag);
    if (binding?.path?.isImportSpecifier?.()) {
      const imported = binding.path.node.imported;
      const importedName = imported?.type === 'Identifier' ? imported.name : imported?.value;
      const source = binding.path.parentPath?.node?.source?.value;
      if (REACT_NON_DOM.has(importedName) && (source === 'react' || source === 'react/jsx-runtime')) {
        return true;
      }
    }
    if (R3F_INTRINSICS.has(tag)) return true;
    // Skip R3F/Three.js lowercase intrinsics while keeping SVG `<fe*Light>` filter primitives stamped.
    if (/^[a-z]/.test(tag) && !tag.startsWith('fe') && /(Geometry|Material|Light|Camera|Helper)$/.test(tag)) {
      return true;
    }
  }
  return false;
}

export default function glideSourceStampingPlugin(babel: any): PluginObj {
  const t = babel.types;

  return {
    name: 'glide-source-stamping',
    visitor: {
      JSXOpeningElement(path, state) {
        const opts = (state.opts ?? {}) as { sourceAttribute?: string; enabled?: boolean; force?: boolean; rootDir?: string };
        if (opts.enabled === false) return;
        if (process.env.NODE_ENV === 'production' && opts.force !== true) return;
        if (isSkippedJSXOpeningElement(path)) return;

        const loc = path.node.loc;
        if (!loc) return;

        const filename = (state as any).filename ?? 'unknown';
        const normalizedFile = filename.replace(/\\/g, '/');
        let stampedPath = normalizedFile;
        if (opts.rootDir && filename !== 'unknown') {
          const rel = nodePath.relative(opts.rootDir, filename).replace(/\\/g, '/');
          if (rel && !rel.startsWith('..') && !nodePath.isAbsolute(rel)) {
            stampedPath = rel;
          }
        }
        const sourceVal = `${stampedPath}:${loc.start.line}:${loc.start.column + 1}`;

        const sourceAttr = opts.sourceAttribute ?? 'data-gl-source';
        // Check if already has data-gl-source
        const hasSourceAttr = path.node.attributes.some(
          (attr: any) =>
            attr.type === 'JSXAttribute' &&
            attr.name.name === sourceAttr
        );

        if (!hasSourceAttr) {
          const attr = t.jsxAttribute(
            t.jsxIdentifier(sourceAttr),
            t.stringLiteral(sourceVal)
          );
          path.node.attributes.push(attr);
        }
      },
    },
  };
}
