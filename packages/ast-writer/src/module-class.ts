/** Which class of a CSS Modules file an element has, as in `className={styles.card}`. */

import traverseModule, { type NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { parseTSX } from '@srivarsank/core';
import { hasOverridingSpread } from './element-mutate.js';
import { CLASS_HELPERS } from './prop-flow.js';

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;

const MODULE_FILE = /\.module\.(?:css|scss|sass|less|styl)$/;

export type ModuleClass = { specifier: string; className: string };

interface ModuleClassUse {
  specifier: string;
  /** Missing when code makes the name, as `styles[size]` does. */
  className?: string;
  /** The element with this in its className. Missing when it is used in another way. */
  element?: t.JSXElement;
  /** The element always has it. */
  always: boolean;
  path: NodePath;
}

/** Every use of what the file imports from CSS Modules files. */
function moduleClassUses(ast: t.File): ModuleClassUse[] {
  const uses: ModuleClassUse[] = [];
  traverse(ast, { ImportDeclaration(path: NodePath<t.ImportDeclaration>) {
    const specifier = path.node.source.value;
    if (!MODULE_FILE.test(specifier)) return;
    for (const { local } of path.node.specifiers) {
      for (const reference of path.scope.getBinding(local.name)?.referencePaths ?? []) uses.push({ specifier, ...readUse(reference) });
    }
  } });
  return uses;
}

function readUse(reference: NodePath): Omit<ModuleClassUse, 'specifier'> {
  const member = reference.parentPath!;
  const className = t.isMemberExpression(member.node) && member.node.object === reference.node ? memberName(member.node) : undefined;
  let always = true, before = '', after = '';
  for (let path = member; path.parentPath && !path.isFunction() && !path.isStatement(); path = path.parentPath) {
    const parent = path.parentPath;
    if (t.isJSXAttribute(parent.node)) {
      // Only these separate classes in HTML. A no-break space does not.
      const isLast = (parent.parent as t.JSXOpeningElement).attributes.filter(one => t.isJSXAttribute(one) && t.isJSXIdentifier(one.name, { name: 'className' })).at(-1) === parent.node;
      const element = isLast ? parent.parentPath!.parent as t.JSXElement : undefined;
      return { className, element, always: always && /^(?:.*[ \t\n\f\r])?$/s.test(before) && /^(?:[ \t\n\f\r]|$)/.test(after), path: reference };
    }
    const text = textAround(parent.node, path.node, parent.parentPath?.node);
    always &&= !!text;
    before ||= text?.[0] ?? '';
    after ||= text?.[1] ?? '';
  }
  return { className, always: false, path: reference };
}

function memberName({ computed, property }: t.MemberExpression): string | undefined {
  if (t.isStringLiteral(property)) return property.value;
  return !computed && t.isIdentifier(property) ? property.name : undefined;
}

/** The text right before and after this part of a className, '' where the className starts or ends. Undefined when code decides whether the part is there, or what is next to it. */
function textAround(node: t.Node, part: t.Node, parent?: t.Node): [string, string] | undefined {
  if (t.isJSXExpressionContainer(node) || t.isTSNonNullExpression(node) || t.isTSAsExpression(node)) return ['', ''];
  // A helper puts a space between its classes, and none around them.
  if (t.isCallExpression(node) && t.isIdentifier(node.callee) && CLASS_HELPERS.has(node.callee.name)) return ['', ''];
  // Without a helper, an array is joined with commas.
  if (t.isArrayExpression(node) && (t.isArrayExpression(parent) || t.isCallExpression(parent))) return ['', ''];
  if (t.isTemplateLiteral(node)) {
    const at = node.expressions.indexOf(part as t.Expression), [before, after] = [at, at + 1].map(index => node.quasis[index].value.cooked ?? '');
    return (before || !at) && (after || node.quasis[at + 1].tail) ? [before, after] : undefined;
  }
  if (!t.isBinaryExpression(node, { operator: '+' })) return undefined;
  const first = node.left === part, text = edge(first ? node.right : node.left, first ? 0 : -1);
  if (!text) return undefined;
  return first ? ['', text] : [text, ''];
}

/** The text that an operand of + starts (0) or ends (-1) with, or '' when code decides it. */
function edge(node: t.Node, side: 0 | -1): string {
  if (t.isBinaryExpression(node, { operator: '+' })) return edge(side ? node.right : node.left, side);
  if (t.isTemplateLiteral(node)) return node.quasis.at(side)!.value.cooked ?? '';
  return t.isStringLiteral(node) ? node.value : '';
}

/** The one CSS Modules class that the element always has, why there is no such class, or null for an element without any. */
export function moduleClassOf(ast: t.File, element: t.JSXElement): ModuleClass | { reason: string } | null {
  const own = moduleClassUses(ast).filter(use => use.element === element), use = own.find(one => one.always) ?? own[0];
  if (!use) return null;
  if (own.some(one => one.specifier !== use.specifier || one.className !== use.className)) return { reason: 'This element has more than one CSS Modules class' };
  if (!use.always || !use.className) return { reason: 'Code decides which CSS Modules class this element has' };
  if (hasOverridingSpread(element.openingElement, 'className', use.path.scope)) return { reason: 'A spread can replace the className of this element' };
  return { specifier: use.specifier, className: use.className };
}

export function moduleClassAt(source: string, line: number, column: number, filePath?: string): ReturnType<typeof moduleClassOf> {
  const ast = parseTSX(source, { filePath });
  let element: t.JSXElement | undefined;
  t.traverseFast(ast, node => {
    if (t.isJSXElement(node) && node.loc?.start.line === line && node.loc.start.column === column - 1) element = node;
  });
  if (!element) throw new Error(`NODE_NOT_FOUND: No JSX element exists at ${line}:${column}.`);
  return moduleClassOf(ast, element);
}

/** How many elements of the file have the class. With `more`, other uses cannot be read, so there can be more elements. */
export function countModuleClass(source: string, isSheet: (specifier: string) => boolean, className: string, filePath?: string): { uses: number; more: boolean } {
  const ast = parseTSX(source, { filePath }), all = moduleClassUses(ast).filter(use => isSheet(use.specifier));
  // `export … from`, `require()` and `import()` name the stylesheet too, and what happens with it then cannot be read.
  let named = 0;
  t.traverseFast(ast, node => {
    if ((t.isStringLiteral(node) && isSheet(node.value)) || (t.isTemplateElement(node) && isSheet(node.value.cooked ?? ''))) named++;
    if (t.isImportDeclaration(node) && isSheet(node.source.value)) named--;
  });
  return {
    uses: new Set(all.filter(use => use.element && use.className === className).map(use => use.element)).size,
    more: named > 0 || all.some(use => !use.className || (use.className === className && !use.element)),
  };
}
