/**
 * Component tree builder — parses JSX AST into a tree for the layers panel.
 * Handles local component definition resolution for unified nesting.
 */

import _traverse, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { parseTSX } from './tsx-parser.js';
import { computeNodeHash, findAstroFrontmatterEnd, stampHTMLTemplate } from './utils.js';
import parseDOMModule from 'html-dom-parser';
import { isOptionalCompilerError, loadVueCompilerSfc } from './optional-compiler.js';

interface TreeDomNode {
  type?: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  startIndex?: number | null;
  endIndex?: number | null;
  children?: TreeDomNode[];
}
type ParseDOMFn = (html: string, options?: { withStartIndices?: boolean; withEndIndices?: boolean }) => TreeDomNode[];
type TraverseFn = typeof _traverse.default;

const traverse = ((_traverse as unknown as { default?: TraverseFn }).default ?? _traverse) as unknown as TraverseFn;
const parseDOM = ((parseDOMModule as unknown as { default?: ParseDOMFn }).default ?? parseDOMModule) as ParseDOMFn;

export function buildComponentTree(code: string, filepath?: string): import('./types.js').ComponentTreeNode[] {
  const isHTML = filepath?.endsWith('.html');
  const isVue = filepath?.endsWith('.vue');
  const isSvelte = filepath?.endsWith('.svelte');
  const isAstro = filepath?.endsWith('.astro');

  if (isHTML || isVue || isSvelte || isAstro) {
    let templateContent = code;
    let templateStart = 0;
    const stamps: { pos: number; text: string }[] = [];
    if (filepath) {
      templateContent = stampHTMLTemplate(code, filepath, undefined, stamps);
    }
    /** The offset in `code` of one in the stamped template. */
    const sourceOffset = (index: number): number => {
      let removed = 0;
      for (const stamp of stamps) {
        const past = templateStart + index - stamp.pos - removed;
        if (past <= 0) break;
        removed += Math.min(past, stamp.text.length);
      }
      return templateStart + index - removed;
    };
    if (isVue) {
      const compiler = loadVueCompilerSfc({ resolveFrom: filepath });
      try {
        const parsed = compiler.parse(templateContent);
        templateContent = parsed.descriptor.template?.content || '';
        templateStart = parsed.descriptor.template?.loc.start.offset ?? 0;
      } catch (e) {
        if (isOptionalCompilerError(e)) throw e;
        console.error('[Glide] Vue SFC parse error:', e);
      }
    } else if (isAstro) {
      // Mask frontmatter block (--- ... ---) so HTML DOM parser receives clean markup
      const fmEnd = findAstroFrontmatterEnd(templateContent);
      if (fmEnd > 0) templateContent = templateContent.slice(0, fmEnd).replace(/[^\n]/g, ' ') + templateContent.slice(fmEnd);
    }

    const dom = parseDOM(templateContent, { withStartIndices: true, withEndIndices: true });

    function convertNodes(nodes: TreeDomNode[]): import('./types.js').ComponentTreeNode[] {
      const result: import('./types.js').ComponentTreeNode[] = [];
      for (const node of nodes) {
        if (node.type === 'tag' && node.name) {
          // Skip script and style tags inside the template (if any)
          if (['script', 'style', 'template'].includes(node.name.toLowerCase())) {
            if (node.children) {
              result.push(...convertNodes(node.children));
            }
            continue;
          }

          let id = node.attribs?.['data-gl-source'] || '';
          if (!id) {
            // A component tag has no stamp. Line 0 keeps it from being taken for a source position.
            id = `line:0:col:0:${Math.random().toString(36).substring(7)}`;
          }

          const name = node.name;
          const className = node.attribs?.['class'] || node.attribs?.['className'] || '';

          let text = '';
          if (node.children) {
            const parts: string[] = [];
            for (const child of node.children) {
              if (child.type === 'text') {
                const val = child.data?.trim();
                if (val) parts.push(val);
              }
            }
            text = parts.join(' ');
          }

          let alt = '';
          let src = '';
          let imageLabel = '';
          if (name.toLowerCase() === 'img') {
            alt = node.attribs?.['alt'] || '';
            src = node.attribs?.['src'] || '';
            let fileName = '';
            if (src) {
              const clean = src.split('?')[0].split('#')[0];
              fileName = clean.substring(Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\')) + 1);
            }
            imageLabel = alt || fileName || 'Image';
          }

          const treeNode: import('./types.js').ComponentTreeNode = {
            id,
            // From the source itself: the stamps added above hold the line, and authored text can look like one.
            hash: computeNodeHash(code.slice(sourceOffset(node.startIndex!), sourceOffset(node.endIndex! + 1))),
            name,
            children: convertNodes(node.children || []),
            ...(className ? { className } : {}),
            ...(text ? { text } : {}),
            ...(alt ? { alt } : {}),
            ...(src ? { src } : {}),
            ...(imageLabel ? { imageLabel } : {})
          };

          result.push(treeNode);
        } else if (node.children) {
          result.push(...convertNodes(node.children));
        }
      }
      return result;
    }

    return convertNodes(dom);
  }

  let ast: t.File;
  try {
    ast = parseTSX(code, { filePath: filepath });
  } catch (e) {
    console.warn(`[Glide] AST parse warning for ${filepath || 'file'}:`, e instanceof Error ? e.message : String(e));
    return [];
  }
  const roots: import('./types.js').ComponentTreeNode[] = [];
  const nodeMap = new Map<t.JSXElement | t.JSXFragment, import('./types.js').ComponentTreeNode>();

  traverse(ast, {
    JSXElement(path: NodePath<t.JSXElement>) {
      processNode(path);
    },
    JSXFragment(path: NodePath<t.JSXFragment>) {
      processNode(path);
    }
  });

  function processNode(path: NodePath<t.JSXElement | t.JSXFragment>) {
    const node = path.node;
    const isFragment = t.isJSXFragment(node);
    let id = '';
    if (!isFragment) {
      const glAttr = node.openingElement.attributes.find((attr): attr is t.JSXAttribute =>
        t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: 'data-gl-source' })
      );
      if (t.isStringLiteral(glAttr?.value)) id = glAttr.value.value;
    }
    if (!id) {
      const loc = node.loc;
      if (loc) {
        const start = node.start;
        const end = node.end;
        let hash = 'nohash';
        if (start != null && end != null) {
          const slice = code.slice(start, end);
          hash = computeNodeHash(slice);
        }
        id = `line:${loc.start.line}:col:${loc.start.column}:${hash}`;
      } else {
        id = Math.random().toString(36).substring(7);
      }
    }

    let name = isFragment ? 'Fragment' : 'div';
    if (!isFragment) {
      const nameNode = node.openingElement.name;
      if (t.isJSXIdentifier(nameNode)) {
        name = nameNode.name;
      } else if (t.isJSXMemberExpression(nameNode)) {
        let part: t.JSXIdentifier | t.JSXMemberExpression = nameNode;
        const nameParts: string[] = [];
        while (part) {
          if (t.isJSXMemberExpression(part)) {
            nameParts.unshift(part.property.name);
            part = part.object;
          } else {
            nameParts.unshift(part.name);
            break;
          }
        }
        name = nameParts.join('.');
      }
    }

    let className = '';
    if (!isFragment) {
      node.openingElement.attributes.forEach(attr => {
        if (t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name, { name: 'className' })) {
          if (t.isStringLiteral(attr.value)) {
            className = attr.value.value;
          }
        }
      });
    }

    let text = '';
    if (node.children) {
      const parts: string[] = [];
      node.children.forEach(child => {
        if (t.isJSXText(child)) {
          const val = child.value.trim();
          if (val) parts.push(val);
        } else if (t.isJSXExpressionContainer(child)) {
          if (t.isStringLiteral(child.expression)) {
            const val = child.expression.value.trim();
            if (val) parts.push(val);
          } else if (t.isTemplateLiteral(child.expression) && child.expression.quasis) {
            const val = child.expression.quasis.map(q => q.value.raw).join('').trim();
            if (val) parts.push(val);
          }
        }
      });
      text = parts.join(' ');
    }

    let alt = '';
    let src = '';
    let imageLabel = '';
    if (!isFragment && name.toLowerCase() === 'img') {
      node.openingElement.attributes.forEach(attr => {
        if (t.isJSXAttribute(attr) && t.isJSXIdentifier(attr.name)) {
          if (attr.name.name === 'alt' && t.isStringLiteral(attr.value)) {
            alt = attr.value.value;
          } else if (attr.name.name === 'src' && t.isStringLiteral(attr.value)) {
            src = attr.value.value;
          }
        }
      });
      let fileName = '';
      if (src) {
        const clean = src.split('?')[0].split('#')[0];
        fileName = clean.substring(Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\')) + 1);
      }
      imageLabel = alt || fileName || 'Image';
    }

    const treeNode: import('./types.js').ComponentTreeNode = {
      id,
      name,
      children: [],
      ...(className ? { className } : {}),
      ...(text ? { text } : {}),
      ...(alt ? { alt } : {}),
      ...(src ? { src } : {}),
      ...(imageLabel ? { imageLabel } : {})
    };

    nodeMap.set(node, treeNode);

    let parentPath: NodePath | null = path.parentPath;
    let jsxParent: t.JSXElement | t.JSXFragment | null = null;
    while (parentPath) {
      if (t.isJSXElement(parentPath.node) || t.isJSXFragment(parentPath.node)) {
        jsxParent = parentPath.node;
        break;
      }
      parentPath = parentPath.parentPath;
    }

    if (jsxParent) {
      const parentTreeNode = nodeMap.get(jsxParent);
      if (parentTreeNode) {
        parentTreeNode.children.push(treeNode);
      } else {
        roots.push(treeNode);
      }
    } else {
      roots.push(treeNode);
    }
  }

  return roots;
}

export function getNestingPath(tree: import('./types.js').ComponentTreeNode[], selectedId: string): string[] {
  function find(nodes: import('./types.js').ComponentTreeNode[], targetId: string): string[] | null {
    for (const node of nodes) {
      if (node.id === targetId) {
        return [node.name];
      }
      const childPath = find(node.children, targetId);
      if (childPath) {
        return [node.name, ...childPath];
      }
    }
    return null;
  }
  return find(tree, selectedId) || [];
}
