import * as t from '@babel/types';
import traverseModule, { type Binding, type NodePath, type Scope } from '@babel/traverse';
import { drawnShape, parseTSXExpression, type DrawnShape, type ShapeAttrs } from '@srivarsank/core';
import { checkAttributeValue, isEditableAttribute, setAttribute } from './props.js';

export interface StructuralChange {
  type: string;
  source?: string;
  sources?: string[];
  parentId?: string;
  siblingId?: string;
  position?: 'before' | 'after';
  newIndex?: number;
  action?: string;
  elementType?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  detached?: boolean;
  workspaceId?: string;
  tagName?: string;
  /** Attributes a retag sets (or removes with null) before checking the new tag, in one transaction. */
  attributes?: Record<string, string | true | null>;
  /** False when the user clicked instead of dragging, so the size is only a default. */
  drawn?: boolean;
  /** Line direction. Horizontal and vertical lines are a 1px edge; a diagonal is svg. */
  axis?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  sides?: number;
  inner?: number;
  /** Pen points in the viewBox, `x,y` pairs separated by spaces. */
  anchors?: string;
  /** The component name an `extract` change creates. */
  name?: string;
  /** One JSX element (or JSX fragment of elements) an `insert-markup` change adds to the target. */
  markup?: string;
  /** Where `insert-markup` puts the markup relative to the target: inside (default) or after it as siblings. */
  placement?: 'inside' | 'after';
  /** A page link writes the cross-document rule when this is `dissolve`. */
  pageTransition?: 'dissolve' | 'none';
}

export const structuralKinds = new Set(['delete', 'duplicate', 'paste', 'insert', 'group', 'ungroup', 'reorder', 'reparent', 'arrange', 'detach', 'attach', 'workspace-position', 'retag', 'extract', 'insert-markup']);

export const RETAG_TARGETS = new Set(['div', 'section', 'header', 'footer', 'nav', 'main', 'article', 'aside', 'ul', 'ol', 'li', 'a', 'button',
  'p', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'figure', 'figcaption']);
const SVG_INSERT_TAGS = new Set([
  'svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse',
  'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'mask', 'title', 'desc',
]);
const SVG_MARKUP_ATTRS = new Set([
  'viewBox', 'xmlns', 'width', 'height', 'fill', 'fillRule', 'fillOpacity',
  'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'strokeDasharray',
  'strokeDashoffset', 'strokeMiterlimit', 'strokeOpacity', 'opacity',
  'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'd',
  'transform', 'preserveAspectRatio', 'offset', 'stopColor', 'stopOpacity',
  'gradientUnits', 'gradientTransform', 'clipRule', 'clipPath', 'mask', 'vectorEffect',
]);
const SVG_PATH_D_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\sEe]+$/;
const SVG_TRANSFORM_RE = /^(?:\s*(?:translate|scale|rotate|skewX|skewY|matrix)\s*\(\s*[0-9.,+\-\sEe]+\s*\)\s*)+$/;
const LOCAL_URL_REF_RE = /^url\(\s*#[A-Za-z][\w-]*\s*\)$/;
// What inserted markup may contain: HTML content elements plus safe SVG elements.
const INSERT_TAGS = new Set([...RETAG_TARGETS, 'img', 'strong', 'em', 'small', 'b', 'i', 'br', 'hr', 'blockquote', 'pre', 'code', ...SVG_INSERT_TAGS]);
// Flow content a paragraph cannot hold (it takes phrasing content only).
const BLOCK_TAGS = new Set(['div', 'section', 'header', 'footer', 'nav', 'main', 'article', 'aside', 'ul', 'ol', 'li', 'p',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'figure', 'figcaption', 'form', 'table', 'pre', 'blockquote', 'dl', 'dt', 'dd',
  'hr', 'address', 'fieldset', 'details', 'dialog', 'menu', 'hgroup', 'search']);
const INTERACTIVE_TAGS = new Set(['a', 'button', 'input', 'select', 'textarea', 'label']);

/** What a retag needs to know about an element, read from JSX or from a template. Ancestors are nearest first. */
export interface RetagSurroundings {
  ancestors: string[];
  childTags: string[];
  descendants: { tag: string | null; focusable: boolean }[];
  /** An attribute's literal value, true when it has none or is computed, null when absent. */
  attribute: (name: string) => string | true | null;
}

/** The HTML validity checks for changing `from` into `to` that the source alone can decide. */
export function checkRetag(from: string, to: string, { ancestors, childTags, descendants, attribute }: RetagSurroundings) {
  if ((to === 'a' || to === 'button') && ancestors.some(tag => tag === 'a' || tag === 'button')) {
    throw new Error(`UNSUPPORTED_OPERATION: A <${to}> cannot sit inside a link or button.`);
  }
  if ((to === 'a' || to === 'button') && descendants.some(item => INTERACTIVE_TAGS.has(item.tag ?? '') || item.focusable)) {
    throw new Error(`UNSUPPORTED_OPERATION: A <${to}> cannot contain links, buttons or form fields.`);
  }
  if (to === 'li' && !['ul', 'ol'].includes(ancestors[0] ?? '')) throw new Error('UNSUPPORTED_OPERATION: A list item must sit directly in a <ul> or <ol>.');
  if (from === 'li' && ['ul', 'ol'].includes(ancestors[0] ?? '')) throw new Error('UNSUPPORTED_OPERATION: A list holds list items; change the list first.');
  if ((from === 'ul' || from === 'ol') && to !== 'ul' && to !== 'ol' && childTags.includes('li')) {
    throw new Error('UNSUPPORTED_OPERATION: Its list items need a list; change them first.');
  }
  if (to === 'p' && descendants.some(item => BLOCK_TAGS.has(item.tag ?? ''))) throw new Error('UNSUPPORTED_OPERATION: A paragraph cannot contain block elements.');
  if (BLOCK_TAGS.has(to) && ancestors.includes('p')) throw new Error(`UNSUPPORTED_OPERATION: A <${to}> cannot sit inside a paragraph.`);
  // Attributes that only mean something on the old tag are removed first, so nothing is dropped silently.
  for (const [tag, names] of [['a', ['href', 'target', 'rel']], ['button', ['type']]] as const) {
    const left = from === tag && to !== tag ? names.find(name => attribute(name) !== null) : undefined;
    if (left) throw new Error(`UNSUPPORTED_OPERATION: Remove ${left} first; it only applies to <${tag}>.`);
  }
  const type = to === 'button' ? attribute('type') : null;
  if (type !== null && type !== 'button') throw new Error('UNSUPPORTED_OPERATION: Remove type first; a button here gets type="button".');
}
const tagOf = (node: t.Node): string | null => t.isJSXElement(node) && t.isJSXIdentifier(node.openingElement.name) ? node.openingElement.name.name : null;
/** Whether a binding is declared inside the extracted markup itself (such as a callback parameter). */
const isInside = (inner: NodePath | null | undefined, outer: NodePath) => !!inner?.findParent(q => q === outer);
const attributeOf = (node: t.JSXElement, name: string) => node.openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name }));

type TraverseFn = typeof traverseModule.default;
const traverse = ((traverseModule as unknown as { default?: TraverseFn }).default ?? traverseModule) as unknown as TraverseFn;

function jsxAttributes(attrs: ShapeAttrs = {}): t.JSXAttribute[] {
  return Object.entries(attrs).map(([name, value]) => t.jsxAttribute(t.jsxIdentifier(name), t.stringLiteral(value)));
}

function jsxShape(shape: DrawnShape): t.JSXElement {
  const children = (shape.children ?? []).map(child => t.jsxElement(
    t.jsxOpeningElement(t.jsxIdentifier(child.tag), jsxAttributes(child.attrs), true), null, [], true));
  return t.jsxElement(
    t.jsxOpeningElement(t.jsxIdentifier(shape.tag), jsxAttributes(shape.attrs), children.length === 0),
    children.length ? t.jsxClosingElement(t.jsxIdentifier(shape.tag)) : null,
    children, children.length === 0);
}

function inlineStyles(node: t.JSXElement, styles: Record<string, string>): void {
  node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression(
    Object.entries(styles).map(([key, value]) => t.objectProperty(t.identifier(key), t.stringLiteral(value)))))));
}
const workspaceAttributes = ['data-gl-workspace-id', 'data-gl-workspace-x', 'data-gl-workspace-y'];

// A group's wrapper keeps how its parent flows children (display at every breakpoint, direction, gap,
// alignment, spacing), so they stay where they were; Ungroup drops it again.
const layoutUtility = /^!?(?:(?:inline-)?(?:flex|grid|block|table)|inline|contents|flow-root|list-item|hidden|table-(?:caption|cell|column(?:-group)?|footer-group|header-group|row(?:-group)?)|flex-(?:row|col)(?:-reverse)?|flex-(?:wrap|wrap-reverse|nowrap)|gap(?:-[xy])?-\S+|items-\S+|-?space-[xy]-\S+)!?$/;
const layoutClass = (token: string) => layoutUtility.test(token.slice(token.lastIndexOf(':') + 1));
/** A className written as "…" or {"…"}; null when it is computed. */
const staticClass = (item: t.JSXAttribute) => t.isStringLiteral(item.value) ? item.value.value
  : t.isJSXExpressionContainer(item.value) && t.isStringLiteral(item.value.expression) ? item.value.expression.value : null;
const layoutKeys = ['display', 'flexDirection', 'flexWrap', 'flexFlow', 'gap', 'rowGap', 'columnGap', 'alignItems', 'placeItems'];
const styleKey = (item: t.Node) => !t.isObjectProperty(item) || item.computed ? null
  : t.isIdentifier(item.key) ? item.key.name : t.isStringLiteral(item.key) ? item.key.value : null;
/** A layout declaration with a written value, which a group's wrapper can copy. */
function layoutProperty(item: t.Node): item is t.ObjectProperty {
  const key = styleKey(item);
  if (!key || !layoutKeys.includes(key)) return false;
  const value = (item as t.ObjectProperty).value;
  return t.isStringLiteral(value) || (key !== 'display' && t.isNumericLiteral(value));
}
function groupLayout(parent: t.JSXElement | t.JSXFragment): t.JSXAttribute[] {
  if (!t.isJSXElement(parent)) return [];
  // Classes and inline style decide the layout together, and inline style wins. When a spread may add or
  // replace either, or either holds a computed layout value, the page's layout is unknown: copy neither.
  if (parent.openingElement.attributes.some(item => t.isJSXSpreadAttribute(item))) return [];
  const className = attributeOf(parent, 'className'), style = attributeOf(parent, 'style');
  const classText = className ? staticClass(className) : '';
  const object = style && t.isJSXExpressionContainer(style.value) && t.isObjectExpression(style.value.expression) ? style.value.expression : null;
  // `all` resets every property, display included, so the written layout may not be the one in effect.
  const styleRead = !style || (!!object && object.properties.every(item => {
    const key = styleKey(item);
    return key !== null && key !== 'all' && (!layoutKeys.includes(key) || layoutProperty(item));
  }));
  if (classText === null || !styleRead) return [];
  const classes = classText.split(/\s+/).filter(layoutClass);
  const properties = object ? object.properties.filter(layoutProperty).map(item => t.cloneNode(item)) : [];
  return [
    ...(classes.length ? [t.jsxAttribute(t.jsxIdentifier('className'), t.stringLiteral(classes.join(' ')))] : []),
    ...(properties.length ? [t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression(properties)))] : []),
  ];
}
const layoutOnly = (item: t.JSXAttribute | t.JSXSpreadAttribute) => t.isJSXAttribute(item) && (
  (t.isJSXIdentifier(item.name, { name: 'className' }) && staticClass(item) !== null && staticClass(item)!.split(/\s+/).filter(Boolean).every(layoutClass))
  || (t.isJSXIdentifier(item.name, { name: 'style' }) && t.isJSXExpressionContainer(item.value) && t.isObjectExpression(item.value.expression)
    && item.value.expression.properties.every(layoutProperty)));

export function workspaceAttribute(node: t.JSXElement, name: string): string | undefined {
  const attribute = node.openingElement.attributes.find(item => t.isJSXAttribute(item) && t.isJSXIdentifier(item.name, { name }));
  return t.isJSXAttribute(attribute) && t.isStringLiteral(attribute.value) ? attribute.value.value : undefined;
}

export function dormantElement(child: t.Node): t.JSXElement | null {
  return t.isJSXExpressionContainer(child) && t.isLogicalExpression(child.expression, { operator: '&&' })
    && t.isBooleanLiteral(child.expression.left, { value: false }) && t.isJSXElement(child.expression.right)
    && workspaceAttribute(child.expression.right, workspaceAttributes[0]) ? child.expression.right : null;
}

/** Structural edits deliberately require direct JSX children, never inferred runtime instances. */
export function mutateStructure(ast: t.File, target: t.JSXElement, change: StructuralChange,
  resolve: (source: string) => t.JSXElement,
  /** Writes a new element's starting styles in the project's format; inline styles without it. */
  applyStyles: (node: t.JSXElement, styles: Record<string, string>) => void = inlineStyles,
  source?: string): void {
  function slotOf(node: t.JSXElement) {
    let result: { parent: t.JSXElement | t.JSXFragment; child: t.JSXElement | t.JSXExpressionContainer } | undefined;
    t.traverseFast(ast, item => {
      if (!t.isJSXElement(item) && !t.isJSXFragment(item)) return;
      for (const child of item.children) {
        if (child === node || dormantElement(child) === node) result = { parent: item, child: child as t.JSXElement | t.JSXExpressionContainer };
      }
    });
    if (!result) throw new Error('UNSUPPORTED_OPERATION: Select a direct JSX child; roots and repeated expression instances cannot be changed structurally.');
    return result;
  }
  function parentOf(node: t.JSXElement): t.JSXElement | t.JSXFragment {
    return slotOf(node).parent;
  }
  function sameScope(first: t.JSXElement, second: t.JSXElement): boolean {
    let a: unknown, b: unknown;
    traverse(ast, { JSXElement(p: NodePath<t.JSXElement>) { if (p.node === first) a = p.scope; if (p.node === second) b = p.scope; } });
    return !!a && a === b;
  }
  function coordinates(required = false) {
    if ((change.x === undefined) !== (change.y === undefined) || (required && change.x === undefined)) {
      throw new Error('INVALID_OPERATION: Both canvas coordinates are required.');
    }
    for (const value of [change.x, change.y]) {
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1000000)) {
        throw new Error('INVALID_OPERATION: Invalid canvas coordinates.');
      }
    }
  }
  function setWorkspace(node: t.JSXElement) {
    coordinates(true);
    const id = change.workspaceId || workspaceAttribute(node, workspaceAttributes[0]);
    if (!id || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('INVALID_OPERATION: A stable workspace ID is required.');
    t.traverseFast(ast, item => {
      if (t.isJSXElement(item) && item !== node && workspaceAttribute(item, workspaceAttributes[0]) === id) {
        throw new Error('INVALID_OPERATION: The workspace ID already exists.');
      }
    });
    node.openingElement.attributes = node.openingElement.attributes.filter(item => !t.isJSXAttribute(item)
      || !t.isJSXIdentifier(item.name) || !workspaceAttributes.includes(item.name.name));
    [id, String(change.x), String(change.y)].forEach((value, index) => node.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier(workspaceAttributes[index]), t.stringLiteral(value))));
  }
  function place(node: t.JSXElement) {
    coordinates();
    if (change.x === undefined) return;
    const attributes = node.openingElement.attributes;
    const style = attributes.filter(item => t.isJSXAttribute(item) && t.isJSXIdentifier(item.name, { name: 'style' }));
    if (style.length > 1 || attributes.some(t.isJSXSpreadAttribute)) throw new Error('UNSUPPORTED_OPERATION: Positioning requires unambiguous style props.');
    const properties = Object.entries({ position: 'absolute', left: `${change.x}px`, top: `${change.y}px` })
      .map(([key, value]) => t.objectProperty(t.identifier(key), t.stringLiteral(value)));
    if (!style.length) attributes.push(t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression(properties))));
    else {
      const attribute = style[0] as t.JSXAttribute;
      if (!t.isJSXExpressionContainer(attribute.value) || !t.isObjectExpression(attribute.value.expression)) {
        throw new Error('UNSUPPORTED_OPERATION: Positioning requires an authored style object.');
      }
      const object = attribute.value.expression;
      // Preserve unrelated expressions and spreads, but put explicit placement last.
      object.properties = object.properties.filter(item => !(t.isObjectProperty(item) && !item.computed
        && (t.isIdentifier(item.key) || t.isStringLiteral(item.key))
        && ['position', 'left', 'top'].includes(t.isIdentifier(item.key) ? item.key.name : item.key.value)));
      object.properties.push(...properties);
    }
  }
  function openParent(parent: t.JSXElement) {
    const tag = parent.openingElement.name;
    if (!t.isJSXIdentifier(tag) || /^[A-Z]/.test(tag.name) || ['img', 'input', 'br', 'hr', 'meta', 'link', 'area', 'base', 'embed', 'param', 'source', 'track', 'wbr'].includes(tag.name)) {
      throw new Error('UNSUPPORTED_OPERATION: Choose an authored HTML container as the destination.');
    }
    if (parent.openingElement.attributes.some(attribute => t.isJSXSpreadAttribute(attribute)
      || (t.isJSXAttribute(attribute) && t.isJSXIdentifier(attribute.name)
        && ['children', 'dangerouslySetInnerHTML'].includes(attribute.name.name)))) {
      throw new Error('UNSUPPORTED_OPERATION: Destination children are controlled by props or a spread.');
    }
    parent.openingElement.selfClosing = false;
    parent.closingElement ||= t.jsxClosingElement(t.cloneNode(tag));
  }
  function cloneStatic(node: t.JSXElement, acrossScope = false): t.JSXElement {
    function staticExpression(expression: t.Node): boolean {
      if (t.isStringLiteral(expression) || t.isNumericLiteral(expression) || t.isBooleanLiteral(expression) || t.isNullLiteral(expression)) return true;
      if (t.isUnaryExpression(expression) && ['+', '-'].includes(expression.operator)) return t.isNumericLiteral(expression.argument);
      if (t.isArrayExpression(expression)) return expression.elements.every(item => item === null || staticExpression(item));
      return t.isObjectExpression(expression) && expression.properties.every(item => t.isObjectProperty(item) && !item.computed && !item.shorthand
        && (t.isIdentifier(item.key) || t.isStringLiteral(item.key) || t.isNumericLiteral(item.key)) && staticExpression(item.value));
    }
    t.traverseFast(node, item => {
      if (acrossScope && t.isJSXOpeningElement(item)
        && (!t.isJSXIdentifier(item.name) || /^[A-Z]/.test(item.name.name))) {
        throw new Error('UNSUPPORTED_OPERATION: Moving component references needs verified lexical bindings.');
      }
      if (t.isJSXSpreadAttribute(item) || t.isJSXSpreadChild(item)
        || (t.isJSXAttribute(item) && t.isJSXIdentifier(item.name) && ['id', 'key', 'ref', 'data-gl-source', ...workspaceAttributes].includes(item.name.name))
        || (t.isJSXExpressionContainer(item) && !staticExpression(item.expression))) {
        throw new Error('UNSUPPORTED_OPERATION: Copying dynamic bindings or identity attributes needs an explicit authored boundary.');
      }
    });
    return t.cloneNode(node, true);
  }
  if (change.type === 'extract') {
    // shortcut: the component goes into the same file (one file, one transaction, normal undo); a file of its own needs multi-file undo first.
    const name = change.name || '';
    if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) throw new Error('INVALID_OPERATION: A component name starts with a capital letter and uses only letters and digits, like PricingCard.');
    if (attributeOf(target, 'key')) throw new Error('UNSUPPORTED_OPERATION: This element is a list item (it has a key). Extract the content inside it instead.');
    if (workspaceAttribute(target, workspaceAttributes[0])) {
      throw new Error('UNSUPPORTED_OPERATION: Attach the workspace object before extracting it.');
    }
    let found = false;
    traverse(ast, { JSXElement(p: NodePath<t.JSXElement>) {
      if (p.node !== target) return;
      found = true;
      if (p.parentPath?.isLogicalExpression({ operator: '&&' }) && p.parentPath.parentPath && dormantElement(p.parentPath.parentPath.node) === target) {
        throw new Error('UNSUPPORTED_OPERATION: Attach the workspace object before extracting it.');
      }
      if (p.scope.getProgramParent().hasBinding(name) || p.scope.hasBinding(name)) throw new Error(`INVALID_OPERATION: ${name} is already used in this file.`);
      const enclosingTypeParams = new Set<string>();
      for (let anc: NodePath | null = p.parentPath; anc && !anc.isProgram(); anc = anc.parentPath) {
        const nodeWithParams = anc.node as t.Node & { typeParameters?: t.TSTypeParameterDeclaration | t.TypeParameterDeclaration | null };
        const params = nodeWithParams.typeParameters?.params;
        if (Array.isArray(params)) {
          for (const param of params) {
            if ('name' in param && typeof param.name === 'string') enclosingTypeParams.add(param.name);
          }
        }
      }
      const enclosingNonArrowFn = (pathLike: NodePath) => {
        let owner = pathLike.getFunctionParent();
        while (owner && owner.isArrowFunctionExpression()) owner = owner.getFunctionParent();
        return owner;
      };
      const targetEnclosingFn = enclosingNonArrowFn(p);
      // The markup moves to module level, so it may only use names defined there or globally.
      const checkExtractedIdentifier = (inner: NodePath<t.Identifier | t.JSXIdentifier>) => {
        const id = inner.node.name;
        const isMemberObject = inner.isJSXIdentifier() && inner.parentPath.isJSXMemberExpression() && inner.key === 'object';
        const isElementTag = inner.isJSXIdentifier() && (inner.parentPath.isJSXOpeningElement() || inner.parentPath.isJSXClosingElement());
        const reference = inner.isJSXIdentifier()
          ? isMemberObject || (isElementTag && !/^[a-z]/.test(id))
          : inner.isReferencedIdentifier();
        if (!reference) return;
        const binding = inner.scope.getBinding(id);
        if (!binding && id === 'arguments' && inner.isIdentifier()) {
          const owner = enclosingNonArrowFn(inner);
          if (targetEnclosingFn && (!owner || !isInside(owner, p))) {
            throw new Error('UNSUPPORTED_OPERATION: The markup uses `arguments` from the component around it. Pass the values as props in source, then extract.');
          }
          return;
        }
        if (binding && binding.scope.block !== p.scope.getProgramParent().block && !isInside(binding.path, p)) {
          throw new Error(`UNSUPPORTED_OPERATION: The markup uses \`${id}\` from the component around it. Pass it as a prop in source, then extract.`);
        }
      };
      p.traverse({
        Identifier: checkExtractedIdentifier,
        JSXIdentifier: checkExtractedIdentifier,
        ThisExpression(inner: NodePath<t.ThisExpression>) {
          // An arrow function shares the `this` around it; any other function has its own.
          const owner = enclosingNonArrowFn(inner);
          if (!owner || !isInside(owner, p)) throw new Error('UNSUPPORTED_OPERATION: The markup uses `this` from the component around it. Pass the values as props in source, then extract.');
        },
        Super(inner: NodePath<t.Super>) {
          const owner = enclosingNonArrowFn(inner);
          if (!owner || !isInside(owner, p)) throw new Error('UNSUPPORTED_OPERATION: The markup uses `super` from the component around it. Pass the values as props in source, then extract.');
        },
        TSTypeReference(inner: NodePath<t.TSTypeReference>) {
          if (!enclosingTypeParams.size) return;
          let root: t.TSEntityName = inner.node.typeName;
          while (t.isTSQualifiedName(root)) root = root.left;
          if (!t.isIdentifier(root) || !enclosingTypeParams.has(root.name)) return;
          // Allow shadowing by a generic type parameter declared inside the extracted markup itself.
          for (let anc: NodePath | null = inner.parentPath; anc && anc !== p; anc = anc.parentPath) {
            const nodeWithParams = anc.node as t.Node & { typeParameters?: t.TSTypeParameterDeclaration | t.TypeParameterDeclaration | null };
            const params = nodeWithParams.typeParameters?.params;
            if (Array.isArray(params) && params.some(param => 'name' in param && param.name === root.name)) return;
          }
          throw new Error(`UNSUPPORTED_OPERATION: The markup uses type parameter \`${root.name}\` from the component around it. Pass concrete types in source, then extract.`);
        },
      });
      // Writes count too (`ref={node => { input = node; }}`): reads alone miss assignment targets.
      for (let scope: Scope | undefined = p.scope; scope && scope !== p.scope.getProgramParent(); scope = scope.parent) {
        for (const [id, binding] of Object.entries(scope.bindings as Record<string, Binding>)) {
          if (binding.constantViolations.some((write: NodePath) => isInside(write, p))) {
            throw new Error(`UNSUPPORTED_OPERATION: The markup changes \`${id}\` from the component around it. Move that logic into the markup's own component in source.`);
          }
        }
      }
      const statement = p.findParent(q => Boolean(q.parentPath?.isProgram()));
      if (!statement) throw new Error('UNSUPPORTED_OPERATION: This markup is not inside a module-level component.');
      statement.insertBefore(t.functionDeclaration(t.identifier(name), [], t.blockStatement([t.returnStatement(target)])));
      p.replaceWith(t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(name), [], true), null, [], true));
      p.stop();
    } });
    if (!found) throw new Error('INVALID_TARGET: The element was not found.');
    return;
  }
  if (change.type === 'retag') {
    const from = tagOf(target), to = change.tagName || '';
    if (!from || !/^[a-z]/.test(from)) throw new Error('UNSUPPORTED_OPERATION: Only HTML elements can change their tag; a component decides what it renders.');
    if (!RETAG_TARGETS.has(to)) throw new Error(`UNSUPPORTED_OPERATION: <${to}> is not a tag the editor can switch to.`);
    if (target.openingElement.attributes.some(t.isJSXSpreadAttribute)) throw new Error('UNSUPPORTED_OPERATION: A spread may set attributes the new tag depends on; change the tag in source.');
    // An interaction (B1) changes the tag and its attributes together, so the attributes go first.
    // Defer `target: '_blank'` after `rel` so a caller passing `{ target: '_blank', rel: ... }` cannot wipe `noopener noreferrer`.
    const entries = Object.entries(change.attributes || {});
    const ordered = [
      ...entries.filter(([name, value]) => !(name.toLowerCase() === 'target' && value === '_blank')),
      ...entries.filter(([name, value]) => name.toLowerCase() === 'target' && value === '_blank'),
    ];
    for (const [name, value] of ordered) setAttribute(ast, target, name, value);
    // If `target="_blank"` was already present and `rel` changed without changing `target`, keep `noopener noreferrer`.
    const finalTarget = attributeOf(target, 'target');
    const targetVal = finalTarget && (t.isStringLiteral(finalTarget.value) ? finalTarget.value.value
      : t.isJSXExpressionContainer(finalTarget.value) && t.isStringLiteral(finalTarget.value.expression) ? finalTarget.value.expression.value : null);
    if (targetVal === '_blank' && entries.some(([name]) => name.toLowerCase() === 'rel') && !entries.some(([name, value]) => name.toLowerCase() === 'target' && value === '_blank')) {
      setAttribute(ast, target, 'target', '_blank');
    }
    if (from === to) return;
    const ancestors: string[] = [];
    traverse(ast, { JSXElement(p: NodePath<t.JSXElement>) { if (p.node === target) p.findParent(q => { const tag = tagOf(q.node); if (tag) ancestors.push(tag); return false; }); } });
    const descendants: t.JSXElement[] = [];
    t.traverseFast(target, item => { if (item !== target && t.isJSXElement(item)) descendants.push(item); });
    // Fragments are transparent: their children render as this element's children.
    const rendered = (node: t.JSXElement | t.JSXFragment): string[] => node.children.flatMap(child => t.isJSXFragment(child) ? rendered(child) : tagOf(child) ?? []);
    checkRetag(from, to, { ancestors, childTags: rendered(target),
      descendants: descendants.map(item => ({ tag: tagOf(item), focusable: !!attributeOf(item, 'tabIndex') })),
      attribute: name => {
        const found = attributeOf(target, name);
        return !found ? null : t.isStringLiteral(found.value) ? found.value.value : true;
      } });
    // A button inside a form submits it unless it says otherwise.
    if (to === 'button' && !attributeOf(target, 'type')) target.openingElement.attributes.push(t.jsxAttribute(t.jsxIdentifier('type'), t.stringLiteral('button')));
    (target.openingElement.name as t.JSXIdentifier).name = to;
    if (target.closingElement) (target.closingElement.name as t.JSXIdentifier).name = to;
    return;
  }
  const blank = (child: t.Node | undefined): child is t.JSXText => t.isJSXText(child) && !child.value.trim();
  /** Adds a child to the target beside `siblingId`, or last; on its own line, indented like its siblings, when they are on separate lines. */
  function addChild(child: t.JSXElement | t.JSXExpressionContainer, siblingId?: string, position?: string) {
    const kids = target.children;
    // Without a sibling the child goes last, before the whitespace that indents the closing tag.
    const last = blank(kids[kids.length - 1]) ? kids.length - 1 : kids.length;
    const sibling = siblingId ? resolve(siblingId) : undefined;
    // A sibling inside a fragment or `{…}` renders as a child but is not one in source: its direct child is the boundary.
    const index = sibling ? kids.findIndex(kid => { let found = false; t.traverseFast(kid, node => { if (node === sibling) found = true; }); return found; }) : -1;
    const at = index < 0 ? last : position === 'before' ? index : index + 1;
    const separator = kids.find((item, i) => blank(item) && item.value.includes('\n') && i + 1 < kids.length && !blank(kids[i + 1]));
    const loc = target.loc;
    // An empty parent written over several lines gets its first child on a line of its own, one level deeper.
    if (!separator && loc && loc.start.line !== loc.end.line && kids.every(item => blank(item))) {
      const rawLine = source ? (source.split(/\r?\n/)[loc.start.line - 1] ?? '') : '';
      const indent = source ? /^[ \t]*/.exec(rawLine)![0] : ' '.repeat(loc.start.column);
      const step = source && (indent.startsWith('\t') || (/\r?\n\t/.test(source) && !indent.includes(' '))) ? '\t' : '  ';
      kids.splice(0, kids.length, ...([t.jsxText(`\n${indent}${step}`), child, t.jsxText(`\n${indent}`)] as typeof kids));
    } else if (!separator) kids.splice(at, 0, child);
    else if (blank(kids[at - 1])) kids.splice(at, 0, child, t.jsxText((separator as t.JSXText).value));
    else kids.splice(at, 0, t.jsxText((separator as t.JSXText).value), child);
  }
  /** Inserted markup, held to what the editor writes itself: static HTML/SVG elements and literal, allowlisted attributes; no logic. */
  function agentMarkup(markup: unknown): t.JSXElement[] {
    let node: t.Node | null = null;
    try { node = parseTSXExpression(String(markup ?? '')); } catch { /* reported below */ }
    let elements: t.JSXElement[] = [];
    if (t.isJSXElement(node)) {
      elements = [node];
    } else if (t.isJSXFragment(node)) {
      for (const child of node.children) {
        if (t.isJSXText(child) && !child.value.trim()) continue;
        if (!t.isJSXElement(child)) {
          throw new Error('UNSUPPORTED_OPERATION: Markup is static; write expressions and logic in source.');
        }
        elements.push(child);
      }
    }
    if (!elements.length) throw new Error('INVALID_OPERATION: markup is one JSX element, like <section className="p-8"><h2>Pricing</h2></section>.');
    const ids = new Set<string>();
    // Ids written as id="x" or id={"x"}; anything computed is left alone, not evaluated.
    t.traverseFast(ast, item => {
      if (!t.isJSXAttribute(item) || !t.isJSXIdentifier(item.name, { name: 'id' })) return;
      const value = t.isJSXExpressionContainer(item.value) ? item.value.expression : item.value;
      if (t.isStringLiteral(value)) ids.add(value.value);
    });
    const staticStyle = (value: t.Node | null | undefined) => t.isJSXExpressionContainer(value) && t.isObjectExpression(value.expression)
      && value.expression.properties.every(item => t.isObjectProperty(item) && !item.computed && (t.isIdentifier(item.key) || t.isStringLiteral(item.key))
        && (t.isStringLiteral(item.value) || t.isNumericLiteral(item.value)));
    const stringAttr = (value: t.Node | null | undefined): string | null => {
      if (t.isStringLiteral(value)) return value.value;
      if (t.isJSXExpressionContainer(value) && t.isStringLiteral(value.expression)) return value.expression.value;
      return null;
    };
    const validateElement = (rootElement: t.JSXElement) => {
      t.traverseFast(rootElement, item => {
        if (t.isJSXSpreadAttribute(item) || t.isJSXSpreadChild(item)) throw new Error('UNSUPPORTED_OPERATION: Markup is static; spreads stay in source.');
        // React throws on children of an empty element.
        if (t.isJSXElement(item) && t.isJSXIdentifier(item.openingElement.name) && ['img', 'br', 'hr'].includes(item.openingElement.name.name)
          && item.children.length) {
          throw new Error(`INVALID_OPERATION: <${item.openingElement.name.name}> cannot have children; write it as <${item.openingElement.name.name} />.`);
        }
        if ((t.isJSXElement(item) || t.isJSXFragment(item)) && item.children.some(child => t.isJSXExpressionContainer(child)
          && !t.isJSXEmptyExpression(child.expression) && !t.isStringLiteral(child.expression))) {
          throw new Error('UNSUPPORTED_OPERATION: Markup is static; write expressions and logic in source.');
        }
        if (t.isJSXOpeningElement(item)) {
          if (!t.isJSXIdentifier(item.name) || !INSERT_TAGS.has(item.name.name)) {
            throw new Error(`UNSUPPORTED_OPERATION: <${t.isJSXIdentifier(item.name) ? item.name.name : 'this element'}> is not an element Glide inserts. Use HTML such as section, div, h2, p, a or img; add components in source.`);
          }
          // JSX keeps a repeated attribute, and TypeScript and React reject it.
          const names = item.attributes.flatMap(a => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) ? [a.name.name.toLowerCase()] : []);
          const repeated = names.find((key, i) => names.indexOf(key) !== i);
          if (repeated) throw new Error(`INVALID_OPERATION: <${item.name.name}> sets ${repeated} twice.`);
          // A new tab must not get a handle on this page.
          const named = (key: string) => item.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: key }));
          const tab = named('target'), rel = named('rel');
          const tabVal = stringAttr(tab?.value);
          if (tabVal === '_blank') {
            const relVal = stringAttr(rel?.value) ?? '';
            const tokens = new Set([...relVal.split(/\s+/).filter(Boolean), 'noopener', 'noreferrer']);
            if (rel) rel.value = t.stringLiteral([...tokens].join(' '));
            else item.attributes.push(t.jsxAttribute(t.jsxIdentifier('rel'), t.stringLiteral([...tokens].join(' '))));
          }
        }
        if (t.isJSXAttribute(item)) {
          const name = t.isJSXIdentifier(item.name) ? item.name.name : '';
          const allowed = name === 'className' || name === 'style' || name === 'htmlFor' || isEditableAttribute(name) || SVG_MARKUP_ATTRS.has(name);
          if (!allowed) throw new Error(`UNSUPPORTED_OPERATION: ${name || 'This attribute'} is not an attribute Glide writes. Add it in source.`);
          const textVal = stringAttr(item.value);
          if (name === 'style' ? !staticStyle(item.value) : !(item.value === null || textVal !== null)) {
            throw new Error(`UNSUPPORTED_OPERATION: ${name} must be literal text${name === 'style' ? ' (style is an object of literal values)' : ''}; write expressions in source.`);
          }
          if (textVal !== null && name !== 'className') {
            if (name === 'd') {
              if (!textVal.trim() || textVal.length > 100000 || !SVG_PATH_D_RE.test(textVal)) {
                throw new Error('INVALID_PROP: SVG path data contains unsupported characters.');
              }
            } else if (name === 'xmlns') {
              if (textVal !== 'http://www.w3.org/2000/svg') throw new Error('INVALID_PROP: Only the standard SVG namespace is allowed.');
            } else if (name === 'transform' || name === 'gradientTransform') {
              if (!SVG_TRANSFORM_RE.test(textVal)) throw new Error(`INVALID_PROP: Unsupported SVG ${name} value.`);
            } else if (name === 'clipPath' || name === 'mask') {
              if (!LOCAL_URL_REF_RE.test(textVal)) throw new Error(`INVALID_PROP: ${name} must reference a local #id.`);
            } else if ((name === 'fill' || name === 'stroke') && /url\s*\(/i.test(textVal)) {
              if (!LOCAL_URL_REF_RE.test(textVal)) throw new Error(`INVALID_PROP: ${name} url() must reference a local #id.`);
            } else {
              checkAttributeValue(name, textVal);
            }
          }
          if (name === 'id' && textVal !== null) {
            if (ids.has(textVal)) throw new Error(`INVALID_PROP: The id "${textVal}" is already used in this file.`);
            ids.add(textVal);
          }
        }
      });
    };
    for (const el of elements) validateElement(el);
    return elements;
  }
  if (change.type === 'insert') {
    const shape = drawnShape(change);
    if (shape) {
      openParent(target);
      const inserted = jsxShape(shape);
      if (change.detached) {
        inlineStyles(inserted, shape.styles);
        setWorkspace(inserted);
        addChild(t.jsxExpressionContainer(t.logicalExpression('&&', t.booleanLiteral(false), inserted)));
        return;
      }
      // shortcut: a 1px currentColor edge has no Tailwind utility, so a line stays inline.
      if (shape.inline) inlineStyles(inserted, shape.styles);
      else applyStyles(inserted, shape.styles);
      place(inserted);
      addChild(inserted, change.siblingId, change.position);
      return;
    }
    if (!['rectangle', 'ellipse', 'frame', 'text'].includes(change.elementType || '')) throw new Error('UNSUPPORTED_OPERATION: Unknown inserted element type.');
    const text = change.elementType === 'text';
    const tag = text ? 'span' : 'div';
    const styles: Record<string, string> = {
      width: `${Math.round(change.width || (text ? 120 : 100))}px`, height: `${Math.round(change.height || (text ? 32 : 100))}px`,
      // A frame starts without a fill, so it adds no color the user did not choose.
      ...(text ? { display: 'inline-block' } : change.elementType === 'frame' ? {} : { backgroundColor: '#38bdf8' }),
    };
    for (const size of [change.width, change.height]) {
      if (size !== undefined && (typeof size !== 'number' || !Number.isFinite(size) || size <= 0 || size > 10000)) throw new Error('INVALID_OPERATION: Invalid inserted dimensions.');
    }
    if (change.elementType === 'ellipse') styles.borderRadius = '50%';
    openParent(target);
    const inserted = t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(tag), []), t.jsxClosingElement(t.jsxIdentifier(tag)), text ? [t.jsxText('New text')] : [], false);
    if (change.detached) {
      // The pasteboard previews read inline styles only.
      inlineStyles(inserted, styles);
      setWorkspace(inserted);
      addChild(t.jsxExpressionContainer(t.logicalExpression('&&', t.booleanLiteral(false), inserted)));
      return;
    }
    // In the page, a frame lays out what is drawn into it, and text hugs its content
    // (a fixed height would clip it); drafts above keep a fixed box for the preview.
    const flow: Record<string, string> = change.elementType === 'frame' ? { ...styles, display: 'flex', flexDirection: 'column', gap: '16px' }
      : text ? (change.width && change.drawn !== false ? { display: 'inline-block', width: styles.width } : {}) : styles;
    if (Object.keys(flow).length) applyStyles(inserted, flow);
    place(inserted);
    // Join the layout beside the child nearest the drawn point.
    addChild(inserted, change.siblingId, change.position);
    return;
  }
  if (change.type === 'insert-markup') {
    const items = agentMarkup(change.markup);
    if (change.placement === 'after') {
      const { parent, child } = slotOf(target);
      const index = parent.children.indexOf(child);
      parent.children.splice(index + 1, 0, ...items);
      return;
    }
    openParent(target);
    // A sibling elsewhere would quietly put the markup last instead of where it was asked for.
    if (change.siblingId && !target.children.includes(resolve(change.siblingId))) {
      throw new Error('INVALID_TARGET: The sibling must be a direct child of the element the markup goes into.');
    }
    addChild(items[0], change.siblingId, change.position);
    for (let i = 1; i < items.length; i++) {
      const prevIndex = target.children.indexOf(items[i - 1]);
      target.children.splice(prevIndex + 1, 0, items[i]);
    }
    return;
  }
  if (change.type === 'paste') {
    if (!change.source) throw new Error('INVALID_OPERATION: Paste needs a copied source.');
    const copy = cloneStatic(resolve(change.source), true);
    openParent(target);
    target.children.push(copy);
    return;
  }
  const { parent, child } = slotOf(target);
  const index = parent.children.indexOf(child);
  if (change.type === 'delete') { parent.children.splice(index, 1); return; }
  if (change.type === 'workspace-position') {
    if (child === target) throw new Error('INVALID_TARGET: Select a detached workspace object.');
    setWorkspace(target);
    return;
  }
  if (change.type === 'detach') {
    if (child !== target) throw new Error('INVALID_TARGET: This object is already detached.');
    setWorkspace(target);
    parent.children.splice(index, 1, t.jsxExpressionContainer(t.logicalExpression('&&', t.booleanLiteral(false), target)));
    return;
  }
  if (change.type === 'attach') {
    if (child === target) throw new Error('INVALID_TARGET: Select a detached workspace object.');
    const destination = change.parentId ? resolve(change.parentId) : parent;
    let cycle = destination === target;
    t.traverseFast(target, item => { if (item === destination) cycle = true; });
    if (cycle) throw new Error('INVALID_TARGET: An element cannot move into itself or its descendants.');
    if (destination !== parent && (!t.isJSXElement(destination) || !sameScope(target, destination))) {
      throw new Error('UNSUPPORTED_OPERATION: Attaching across lexical scopes could change authored bindings.');
    }
    if (destination !== parent && t.isJSXElement(destination)) openParent(destination);
    place(target);
    target.openingElement.attributes = target.openingElement.attributes.filter(item => !t.isJSXAttribute(item)
      || !t.isJSXIdentifier(item.name) || !workspaceAttributes.includes(item.name.name));
    if (destination === parent) parent.children.splice(index, 1, target);
    else { parent.children.splice(index, 1); destination.children.push(target); }
    return;
  }
  if (child !== target) throw new Error('UNSUPPORTED_OPERATION: Attach the workspace object before changing its structure.');
  if (change.type === 'duplicate') { parent.children.splice(index + 1, 0, cloneStatic(target)); return; }
  if (change.type === 'ungroup') {
    if (!t.isJSXIdentifier(target.openingElement.name, { name: 'div' }) || !target.openingElement.attributes.every(layoutOnly)) {
      throw new Error('UNSUPPORTED_OPERATION: Ungroup only a wrapper whose props set nothing but its layout.');
    }
    parent.children.splice(index, 1, ...target.children);
    return;
  }
  if (change.type === 'group') {
    if (!change.sources || change.sources.length < 2) throw new Error('INVALID_OPERATION: Group needs at least two source children.');
    const selected = change.sources.map(resolve);
    if (!selected.includes(target)) throw new Error('INVALID_TARGET: The group must include the selected target.');
    if (selected.some(node => slotOf(node).child !== node)) {
      throw new Error('UNSUPPORTED_OPERATION: Attach workspace objects before grouping.');
    }
    if (new Set(selected).size !== selected.length || selected.some(node => parentOf(node) !== parent)) throw new Error('INVALID_TARGET: Group targets must be distinct siblings.');
    const indices = selected.map(node => parent.children.indexOf(node)).sort((a, b) => a - b);
    if (indices.some(i => i < 0)) throw new Error('INVALID_TARGET: Group targets must be direct children.');
    const first = indices[0], last = indices[indices.length - 1];
    const children = parent.children.slice(first, last + 1);
    if (children.some(node => !selected.includes(node as t.JSXElement) && !(t.isJSXText(node) && !node.value.trim()))) {
      throw new Error('UNSUPPORTED_OPERATION: Group only adjacent siblings without interleaved expressions or text.');
    }
    const wrapper = t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier('div'), groupLayout(parent)), t.jsxClosingElement(t.jsxIdentifier('div')), children, false);
    parent.children.splice(first, last - first + 1, wrapper);
    return;
  }
  if (change.type === 'arrange') {
    if (!['front', 'back', 'forward', 'backward'].includes(change.action || '')) throw new Error('INVALID_OPERATION: Unknown arrange action.');
    const siblings = parent.children.filter(t.isJSXElement);
    const at = siblings.indexOf(target);
    const next = change.action === 'front' ? siblings.length - 1 : change.action === 'back' ? 0
      : change.action === 'forward' ? Math.min(at + 1, siblings.length - 1) : Math.max(at - 1, 0);
    if (next === at) return;
    const anchor = siblings[next];
    parent.children.splice(index, 1);
    parent.children.splice(parent.children.indexOf(anchor) + (next > at ? 1 : 0), 0, target);
    return;
  }
  if (change.type === 'reorder' || change.type === 'reparent') {
    if (!change.parentId) throw new Error('INVALID_TARGET: A destination parent is required.');
    const destination = resolve(change.parentId);
    let cycle = destination === target;
    t.traverseFast(target, node => { if (node === destination) cycle = true; });
    if (cycle) throw new Error('INVALID_TARGET: An element cannot move into itself or its descendants.');
    if (destination !== parent && !sameScope(target, destination)) cloneStatic(target, true);
    const sibling = change.siblingId ? resolve(change.siblingId) : null;
    if (sibling && (sibling === target || !destination.children.includes(sibling))) throw new Error('INVALID_TARGET: The sibling must belong to the destination.');
    if (change.position !== undefined && !['before', 'after'].includes(change.position)) throw new Error('INVALID_OPERATION: Invalid sibling position.');
    openParent(destination);
    parent.children.splice(index, 1);
    let next = destination.children.length;
    if (sibling) next = destination.children.indexOf(sibling) + (change.position === 'before' ? 0 : 1);
    else if (change.newIndex !== undefined) {
      const children = destination.children.filter(t.isJSXElement);
      if (!Number.isInteger(change.newIndex) || change.newIndex < 0 || change.newIndex > children.length) throw new Error('INVALID_TARGET: Invalid destination index.');
      next = change.newIndex === children.length ? destination.children.length : destination.children.indexOf(children[change.newIndex]);
    }
    destination.children.splice(next, 0, target);
    return;
  }
  throw new Error('UNSUPPORTED_OPERATION: Unknown structural operation.');
}
