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
    for (const { local, type } of path.node.specifiers) {
      if (type === 'ImportSpecifier') continue;
      for (const reference of path.scope.getBinding(local.name)?.referencePaths ?? []) uses.push({ specifier, ...readUse(reference) });
    }
  } });
  return uses;
}

function readUse(reference: NodePath): Omit<ModuleClassUse, 'specifier'> {
  const member = reference.parentPath!;
  const className = t.isMemberExpression(member.node) && member.node.object === reference.node ? memberName(member.node) : undefined;
  let always = true;
  for (let path = member; path.parentPath && !path.isFunction() && !path.isStatement(); path = path.parentPath) {
    const parent = path.parentPath;
    if (t.isJSXAttribute(parent.node)) {
      const element = t.isJSXIdentifier(parent.node.name, { name: 'className' }) ? parent.parentPath!.parent as t.JSXElement : undefined;
      return { className, element, always, path: reference };
    }
    always &&= joins(parent.node);
  }
  return { className, always: false, path: reference };
}

function memberName({ computed, property }: t.MemberExpression): string | undefined {
  if (t.isStringLiteral(property)) return property.value;
  return !computed && t.isIdentifier(property) ? property.name : undefined;
}

/** Whether every class in here is on the element, whatever the props are. */
function joins(node: t.Node): boolean {
  return t.isJSXExpressionContainer(node) || t.isTemplateLiteral(node) || t.isArrayExpression(node) || t.isBinaryExpression(node, { operator: '+' })
    || t.isTSNonNullExpression(node) || t.isTSAsExpression(node) || (t.isCallExpression(node) && t.isIdentifier(node.callee) && CLASS_HELPERS.has(node.callee.name));
}

/** The one CSS Modules class that the element always has, why there is no such class, or null for an element without any. */
export function moduleClassOf(ast: t.File, element: t.JSXElement): ModuleClass | { reason: string } | null {
  const own = moduleClassUses(ast).filter(use => use.element === element), [use] = own;
  if (!use) return null;
  if (own.length > 1) return { reason: 'This element has more than one CSS Modules class' };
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
  const all = moduleClassUses(parseTSX(source, { filePath })).filter(use => isSheet(use.specifier));
  return {
    uses: new Set(all.filter(use => use.className === className).map(use => use.element).filter(Boolean)).size,
    more: all.some(use => !use.className || (use.className === className && !use.element)),
  };
}
