import { expect, test } from 'vitest';
import { activeCvaScopes, activeVariants, forwardsClassName } from '../../packages/ast-writer/src/edit-scope.js';
import { transformJSXBatch, transformJSXTransaction } from '../../packages/ast-writer/src/writer.js';
import type { ExternalSymbolResolver } from '../../packages/core/src/mutation-scope.js';

/** 1-based line and column of the element starting at `marker`. */
function at(source: string, marker: string): [number, number] {
  const before = source.slice(0, source.indexOf(marker)).split('\n');
  return [before.length, before[before.length - 1].length + 1];
}

function edit(source: string, marker: string, change: Record<string, unknown>): string {
  const [line, column] = at(source, marker);
  return transformJSXBatch(source, [{ line, column, change } as any]).code;
}

const BUTTON = `import { cva } from "class-variance-authority"
import { cn } from "@/lib/utils"

const buttonVariants = cva("inline-flex items-center rounded-md", {
  variants: {
    variant: {
      default: "bg-primary text-white",
      ghost: "",
    },
    size: {
      default: "h-9 px-4",
      sm: "h-8 px-3",
      icon: "size-9",
    },
  },
  compoundVariants: [{ variant: "ghost", size: "sm", class: "underline" }],
  defaultVariants: { variant: "default", size: "default" },
})

export function Button({ className, variant, size, ...props }: any) {
  return <button className={cn(buttonVariants({ variant, size, className }))} {...props} />
}
`;

test('className forwarding follows cn, props.className and spreads of the props', () => {
  expect(forwardsClassName(BUTTON, ...at(BUTTON, '<button'))).toBe(true);
  const cases: [string, boolean][] = [
    ['({ className }: any) => <div className={`p-2 ${className}`} />', true],
    ['(props: any) => <div className={props.className} />', true],
    ['(props: any) => <Button size="lg" {...props} />', true],
    ['({ className, ...rest }: any) => <div {...rest} />', false],
    ['(props: any) => <section className="p-8" />', false],
    ['(props: any) => <div {...props} className="p-8" />', false],
    ['(props: any) => { const { className } = props; return <div className={className} />; }', true],
    ['({ title }: any) => <div className={title} />', false],
  ];
  for (const [component, expected] of cases) {
    const source = `export const C = ${component};\n`;
    const marker = source.match(/<(div|section|Button)/)![0];
    expect([component, forwardsClassName(source, ...at(source, marker))]).toEqual([component, expected]);
  }
});

test('active variants come from the props, falling back to defaultVariants', () => {
  const [line, column] = at(BUTTON, '<button');
  expect(activeVariants(BUTTON, line, column, { size: 'sm' })).toEqual([
    { group: 'variant', option: 'default', definition: 'buttonVariants', shared: false },
    { group: 'size', option: 'sm', definition: 'buttonVariants', shared: false },
  ]);
  // An empty option can still take a class; an unknown value names no option.
  expect(activeVariants(BUTTON, line, column, { variant: 'ghost', size: 'xl' })).toEqual([
    { group: 'variant', option: 'ghost', definition: 'buttonVariants', shared: false },
  ]);
  const exported = BUTTON.replace('const buttonVariants', 'export const buttonVariants');
  expect(activeVariants(exported, line, column, {})[0].shared).toBe(true);
});

test('a variant edit changes only that option', () => {
  const variant = (group: string, option: string) => ({ variant: { group, option } });
  expect(edit(BUTTON, '<button', { type: 'class', property: 'paddingInline', value: '8px', ...variant('size', 'sm') }))
    .toBe(BUTTON.replace('sm: "h-8 px-3"', 'sm: "h-8 px-2"'));
  expect(edit(BUTTON, '<button', { type: 'class', property: 'height', value: '40px', ...variant('size', 'icon') }))
    .toBe(BUTTON.replace('icon: "size-9"', 'icon: "w-9 h-10"'));
  expect(edit(BUTTON, '<button', { type: 'class', property: 'marginTop', value: '4px', ...variant('size', 'sm') }))
    .toBe(BUTTON.replace('sm: "h-8 px-3"', 'sm: "h-8 px-3 mt-1"'));
  // The base sets the radius; the variant follows the base, so it may override it.
  expect(edit(BUTTON, '<button', { type: 'class', property: 'borderTopLeftRadius', value: '2px', ...variant('size', 'sm') }))
    .toContain('sm: "h-8 px-3 rounded-tl-[2px]"');
  // An exported definition changes for every user of the option, which the scope says.
  const exported = BUTTON.replace('const buttonVariants', 'export const buttonVariants');
  expect(edit(exported, '<button', { type: 'class', property: 'height', value: '40px', ...variant('size', 'default') }))
    .toContain('default: "h-10 px-4"');
});

test('a variant edit is refused when a class outside the option may win', () => {
  const change = (property: string, group: string, option: string) => ({ type: 'class', property, value: '16px', variant: { group, option } });
  expect(() => edit(BUTTON, '<button', change('padding', 'size', 'xl')))
    .toThrow('The `size` variant has no "xl" class string.');
  const compound = BUTTON.replace('class: "underline"', 'class: "px-6"');
  expect(() => edit(compound, '<button', change('paddingInline', 'size', 'sm')))
    .toThrow('The padding inline is also set by a compound variant.');
  const local = BUTTON.replace('cn(buttonVariants({ variant, size, className }))', 'cn(buttonVariants({ variant, size }), "px-1", className)');
  expect(() => edit(local, '<button', change('paddingInline', 'size', 'sm')))
    .toThrow('The padding inline is also set by `px-1` on this element.');
  expect(() => edit('export const A = () => <div className="p-2" />;\n', '<div', change('padding', 'size', 'sm')))
    .toThrow('Variant edits need a cva className.');
});

test('Slice 1 Must-Flow enforces enclosing React component params[0], immutability, chained rest exclusions, and hop bounds', () => {
  const cases: Array<[string, string, boolean, string?]> = [
    // forwardRef & memo wrappers: params[0] props accepted, params[1] ref rejected.
    ['const C = forwardRef((props: any, ref: any) => <div ref={ref} className={props.className} />);', '<div', true],
    ['const C = React.memo(React.forwardRef((props: any, ref: any) => <div ref={ref} {...props} />));', '<div', true],
    ['const C = forwardRef((_props: any, ref: any) => <div className={ref} />);', '<div', false],
    ['const C = forwardRef((_props: any, { className }: any) => <div className={className} />);', '<div', false],
    ['export default function ({ className }: any) { return <div className={className} />; }', '<div', true],

    // Non-component callbacks and lowercase helpers never masquerade as component props.
    ['const C = ({ items }: any) => <ul>{items.map((item: any) => <li className={item.className} />)}</ul>;', '<li', false],
    ['const C = ({ items }: any) => <ul>{items.map((props: any) => <li className={props.className} />)}</ul>;', '<li', false],
    ['const C = (props: any) => { const renderRow = (row: any) => <div className={row.className} />; return renderRow(props); };', '<div', false],

    // Exact property name rules.
    ['const C = (props: any) => <div className={props.headerClass} />;', '<div', false],
    ['const C = ({ headerClass: className }: any) => <div className={className} />;', '<div', false],
    ['const C = ({ className: headerClass }: any) => <div className={headerClass} />;', '<div', true],

    // Class expression passthroughs vs dynamic/object/conditional/partial template rejections.
    ['const C = ({ className }: any) => <div className={`p-2 ${className}`} />;', '<div', true],
    ['const C = ({ className }: any) => <div className={`${className} p-2`} />;', '<div', true],
    ['const C = ({ className }: any) => <div className={`bg-${className}`} />;', '<div', false],
    ['const C = ({ className }: any) => <div className={`${className}-lg`} />;', '<div', false],
    ['const C = ({ className }: any) => <div className={["p-2", className] as any} />;', '<div', true],
    ['const C = ({ className }: any) => <div className={cn({ className })} />;', '<div', false],
    ['const C = ({ className }: any) => <div className={cn({ "bg-red-500": className })} />;', '<div', false],
    ['const C = (props: any) => <div className={cn(...props)} />;', '<div', false],
    ['const C = ({ className }: any) => <div className={customCls(className)} />;', '<div', false],
    ['const C = ({ active, className }: any) => <div className={active && className} />;', '<div', false],
    ['const C = ({ className }: any) => <div className={className || "p-2"} />;', '<div', false],
    ['const C = ({ className }: any) => <div className={className ?? ""} />;', '<div', false],
    ['const C = ({ active, className }: any) => <div className={active ? className : "p-2"} />;', '<div', false],

    // Binding kind, AssignmentPattern defaults, nested destructuring, computed rest keys, chained rest aliases.
    ['const C = (props: any) => { var cls = props.className; return <div className={cls} />; };', '<div', false],
    ['const C = (props: any) => { let cls = props.className; return <div className={cls} />; };', '<div', false],
    ['const C = (props: any) => { var { className } = props; return <div className={className} />; };', '<div', false],
    ['const C = ({ className = "p-2", ...rest }: any = {}) => <div className={className} {...rest} />;', '<div', true],
    ['const C = ({ className = "p-2", ...rest }: any = {}) => <div {...rest} />;', '<div', false],
    ['const C = ({ a: { className } }: any) => <div className={className} />;', '<div', false],
    ['const C = (props: any) => { const { a: { className } } = props; return <div className={className} />; };', '<div', false],
    ['const C = (props: any) => <div className={props.a.className} />;', '<div', false],
    ['const C = ({ [key]: x, ...rest }: any) => <div data-x={x} {...rest} />;', '<div', false],
    ['const C = ({ className, ...rest }: any) => { const r2 = rest; return <div data-c={className} {...r2} />; };', '<div', false],
    ['const C = ({ id, ...rest }: any) => { const r2 = rest; return <div data-i={id} {...r2} />; };', '<div', true],
    ['const C = ({ id, ...rest }: any) => { const { className, ...r2 } = rest; return <div data-c={className} {...r2} />; };', '<div', false],
    ['const C = (props: any) => { const { id, ...r1 } = props; const { role, ...r2 } = r1; return <div data-i={id} data-r={role} {...r2} />; };', '<div', true],

    // Bug 2: cva forwarding respects rest-omitted spreads and whole-props spreads.
    ['const C = ({ className, ...rest }: any) => <div className={bv({ className, ...rest })} />;', '<div', true],
    ['const C = (props: any) => <div className={bv({ ...props })} />;', '<div', true],
    ['const C = ({ className }: any, extra: any) => <div className={bv({ className, ...extra })} />;', '<div', false],
    ['const C = ({ className, ...rest }: any) => <div className={bv({ ...rest })} />;', '<div', false],

    // In-place props mutations (direct & aliased, Reflect, destructuring, for-of) and later overriding attributes/spreads.
    ['const C = (props: any) => { props.className = "x"; return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { (props as any).className = "x"; return <div {...props} />; };', '<div', false],
    ['const C = (props: any) => { delete props.className; return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { Object.assign(props, { className: "x" }); return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { Reflect.set(props, "className", "x"); return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { Reflect.deleteProperty(props, "className"); return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { [props.className] = ["x"]; return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { ({ a: props.className } = src); return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { for (props.className of list) {} return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { [(props.className as any)] = ["x"]; return <div className={props.className} />; };', '<div', false],
    ['const C = (props: any) => { const p = props; p.className = "x"; return <div className={props.className} />; };', '<div', false],
    ['const C = ({ className }: any, extra: any) => <div className={className} {...extra} />;', '<div', false],
    ['const C = ({ className }: any) => <div className={className} className="p-4" />;', '<div', false],
    ['const C = ({ className, ...rest }: any) => <div className={className} {...rest} />;', '<div', true],

    // Bounded def-use chain (maxHops = 6) and Q1 componentName fallback/disambiguation.
    ['const C = (p: any) => { const a = p.className; const b = a; const c = b; const d = c; const e = d; return <div className={e} />; };', '<div', true],
    ['const C = (p: any) => { const a = p.className; const b = a; const c = b; const d = c; const e = d; const f = e; const g = f; const h = g; return <div className={h} />; };', '<div', false],
    ['function Outer({ className }: any) { function Inner({ title }: any) { return <div data-t={title} className={className} />; } return <Inner />; }', '<div', false, 'Inner'],
    ['function Outer({ className }: any) { function Inner({ title }: any) { return <div data-t={title} className={className} />; } return <Inner />; }', '<div', true, 'Outer'],
    ['function Outer({ className }: any) { function Inner({ title }: any) { return <div data-t={title} className={className} />; } return <Inner />; }', '<div', false, 'Card'],
    ['function Outer({ title }: any) { function Inner({ className }: any) { return <div data-t={title} className={className} />; } return <Inner />; }', '<div', false, 'Card'],
    ['function Card({ className }: any) { return <div className={className} />; }', '<div', true, 'Button'],
  ];

  for (const [decl, marker, expected, componentName] of cases) {
    const source = `import React, { forwardRef } from "react";\nimport { cva } from "class-variance-authority";\nconst cn = (...a: any[]) => a.join(" ");\nconst bv = cva("base", { variants: { size: { sm: "text-sm" } } });\nconst customCls = (...a: any[]) => a.join(" ");\nconst key = "type";\nconst src: any = {};\nconst list: any[] = [];\n${decl}\n`;
    const [line, col] = at(source, marker);
    expect([decl, componentName, forwardsClassName(source, line, col, 'C.tsx', componentName)])
      .toEqual([decl, componentName, expected]);
  }
});

test('transformJSXBatch uses spreadOmitsProp for chained rest exclusions and rejects computed or mutable rests', () => {
  const paddingEdit = { type: 'class', property: 'padding', value: '16px' };

  const chainedStripped = `export function C({ className, ...rest }: any) {
  const { id, ...r2 } = rest;
  return <div data-id={id} className="p-2" {...r2} />;
}\n`;
  expect(edit(chainedStripped, '<div', paddingEdit)).toContain('className="p-4"');

  const computedKey = `export function C({ [k]: x, ...rest }: any) {
  return <div data-x={x} className="p-2" {...rest} />;
}\n`;
  expect(() => edit(computedKey, '<div', paddingEdit)).toThrow('className may come from a spread attribute.');

  const mutatedRest = `export function C({ className, ...rest }: any) {
  rest.role = "button";
  return <div className="p-2" {...rest} />;
}\n`;
  expect(() => edit(mutatedRest, '<div', paddingEdit)).toThrow('className may come from a spread attribute.');

  const mutableLet = `export function C(props: any) {
  let { className, ...rest } = props;
  return <div className="p-2" {...rest} />;
}\n`;
  expect(() => edit(mutableLet, '<div', paddingEdit)).toThrow('className may come from a spread attribute.');
});

test('activeVariants resolves renamed cva call args, defaults, conditionals, and call-site className overrides', () => {
  const renamed = BUTTON.replace(
    'export function Button({ className, variant, size, ...props }: any) {\n  return <button className={cn(buttonVariants({ variant, size, className }))} {...props} />\n}',
    'export function Button({ intent = "ghost", compact, className, ...props }: any) {\n  const s = compact ? "sm" : "default";\n  return <button className={cn(buttonVariants({ variant: intent, size: s, className: "mt-2" }), className)} {...props} />\n}',
  );
  const [line, col] = at(renamed, '<button');

  // Renamed `intent` prop resolves explicitly; dynamic `s` skips guessing defaultVariants.size.
  expect(activeVariants(renamed, line, col, { compact: false }, 'Button.tsx', 'Button')).toEqual([
    { group: 'variant', option: 'ghost', definition: 'buttonVariants', shared: false },
  ]);
  expect(activeVariants(renamed, line, col, { intent: 'default' }, 'Button.tsx', 'Button')).toEqual([
    { group: 'variant', option: 'default', definition: 'buttonVariants', shared: false },
  ]);

  // Call-site literal `className: "mt-2"` is tracked as an own element piece: blocks conflicting variant edit and allows direct element edit.
  expect(() => edit(renamed, '<button', { type: 'class', property: 'marginTop', value: '16px', variant: { group: 'size', option: 'sm' } }))
    .toThrow('The margin top is also set by `mt-2` on this element.');
  expect(edit(renamed, '<button', { type: 'class', property: 'marginTop', value: '16px' }))
    .toContain('className: "mt-4"');
});

test('activeVariants resolves cva call arguments across spreads, computed keys, undefined, null, and dynamic defaults', () => {
  const withButton = (decl: string) => BUTTON.replace(
    'export function Button({ className, variant, size, ...props }: any) {\n  return <button className={cn(buttonVariants({ variant, size, className }))} {...props} />\n}',
    `const k = "variant";\nconst pick = () => "ghost";\n${decl}`,
  );
  const cases: Array<[string, Record<string, unknown>, string[]]> = [
    [
      'export function Button(props: any) { return <button className={cn(buttonVariants({ variant: "ghost", ...props }))} />; }',
      { variant: 'default' },
      ['variant:default', 'size:default'],
    ],
    [
      'export function Button(props: any) { return <button className={cn(buttonVariants({ variant: "ghost", ...props }))} />; }',
      {},
      ['variant:ghost', 'size:default'],
    ],
    [
      'export function Button({ variant }: any, other: any) { return <button className={cn(buttonVariants({ variant: "ghost", ...other }))} />; }',
      { variant: 'default' },
      [],
    ],
    [
      'export function Button() { return <button className={cn(buttonVariants({ [k]: "x" }))} />; }',
      {},
      [],
    ],
    [
      'export function Button(props: any) { return <button className={cn(buttonVariants(props))} />; }',
      { variant: 'ghost', size: 'sm' },
      ['variant:ghost', 'size:sm'],
    ],
    [
      'export function Button() { return <button className={cn(buttonVariants({ variant: undefined }))} />; }',
      {},
      ['variant:default', 'size:default'],
    ],
    [
      'export function Button() { return <button className={cn(buttonVariants({ variant: null }))} />; }',
      {},
      ['size:default'],
    ],
    [
      'export function Button({ intent = pick() }: any) { return <button className={cn(buttonVariants({ variant: intent }))} />; }',
      {},
      ['size:default'],
    ],
    [
      'export function Button({ variant, ...rest }: any) { return <button className={cn(buttonVariants({ variant: "ghost", ...rest }))} />; }',
      { variant: 'default' },
      ['variant:ghost', 'size:default'],
    ],
  ];

  for (const [decl, props, expected] of cases) {
    const source = withButton(decl);
    const [line, col] = at(source, '<button');
    const actual = activeVariants(source, line, col, props, 'Button.tsx', 'Button').map(v => `${v.group}:${v.option}`);
    expect([decl, props, actual]).toEqual([decl, props, expected]);
  }
});

test('Bug 1: cva call-site className edits refuse unstripped later spreads without throwing in read paths', () => {
  const withButton = (decl: string) => BUTTON.replace(
    'export function Button({ className, variant, size, ...props }: any) {\n  return <button className={cn(buttonVariants({ variant, size, className }))} {...props} />\n}',
    decl,
  );
  const blocked = withButton(
    'export function Button({ variant, ...rest }: any) {\n  return <button className={cn(buttonVariants({ variant, className: "mt-2", ...rest }))} />\n}',
  );
  expect(() => activeVariants(blocked, ...at(blocked, '<button'), { variant: 'ghost' }, 'Button.tsx', 'Button')).not.toThrow();
  expect(() => edit(blocked, '<button', { type: 'class', property: 'marginTop', value: '16px' }))
    .toThrow('UNSUPPORTED_OPERATION: className may come from a spread attribute.');

  const blockedClassKey = withButton(
    'export function Button({ variant, ...rest }: any) {\n  return <button className={cn(buttonVariants({ variant, class: "mt-2", ...rest }))} />\n}',
  );
  expect(() => edit(blockedClassKey, '<button', { type: 'class', property: 'marginTop', value: '16px' }))
    .toThrow('UNSUPPORTED_OPERATION: className may come from a spread attribute.');

  const allowed = withButton(
    'export function Button({ variant, className, ...rest }: any) {\n  return <button className={cn(buttonVariants({ variant, className: "mt-2", ...rest }))} />\n}',
  );
  expect(edit(allowed, '<button', { type: 'class', property: 'marginTop', value: '16px' }))
    .toContain('className: "mt-4"');
});

test('Slice 2A: activeCvaScopes emits cva-base only when shared/exported, supports aliased cva, and blocks read-only externals', () => {
  const [line, col] = at(BUTTON, '<button');
  // Single-use local cva has no separate cva-base scope (base already edits under Every <Button>).
  expect(activeCvaScopes(BUTTON, line, col, { size: 'sm' }).map(s => s.target.kind)).toEqual(['cva-variant', 'cva-variant']);

  // Separate `export { buttonVariants }` marks shared = true and emits cva-base alongside cva-variant.
  const sepExport = BUTTON.replace('export function Button', 'export { buttonVariants };\nexport function Button');
  expect(activeCvaScopes(sepExport, at(sepExport, '<button')[0], at(sepExport, '<button')[1], { size: 'sm' })).toEqual([
    { target: { kind: 'cva-base', definition: 'buttonVariants' }, definition: 'buttonVariants', shared: true },
    { target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'variant', option: 'default' }, definition: 'buttonVariants', shared: true },
    { target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'sm' }, definition: 'buttonVariants', shared: true },
  ]);

  // Cross-file imported cva (with aliased `import { cva as makeCva }`, separate `export { base as bv }`, and `export default`).
  const buttonTsx = `import { cn } from "@/lib/utils";
import { bv as btnVars } from "./button-variants";
import defaultVars from "./default-variants";

export function Button({ className, variant, size, ...props }: any) {
  return <button className={cn(btnVars({ variant, size, className }), defaultVars({ tone: "solid" }))} {...props} />;
}
`;
  const buttonVariantsTs = `import { cva as makeCva } from "class-variance-authority";
const base = makeCva("inline-flex items-center rounded-md", {
  variants: {
    variant: { default: "bg-primary text-white", ghost: "" },
    size: { default: "h-9 px-4", sm: "h-8 px-3" },
  },
  defaultVariants: { variant: "default", size: "default" },
});
export { base as bv };
`;
  const defaultVariantsTs = `import { cva } from "class-variance-authority";
export default cva("font-medium", {
  variants: { tone: { solid: "opacity-100" } },
});
`;

  const resolver: ExternalSymbolResolver = (specifier, importedName) => {
    if (specifier === './button-variants' && importedName === 'bv') {
      return { kind: 'resolved', file: '/repo/src/button-variants.ts', exportName: 'bv', source: buttonVariantsTs, chainFiles: ['/repo/src/index.ts'] };
    }
    if (specifier === './default-variants' && importedName === 'default') {
      return { kind: 'resolved', file: '/repo/src/default-variants.ts', exportName: 'default', source: defaultVariantsTs };
    }
    if (specifier === '@acme/ui') {
      return { kind: 'blocked', reason: 'Imported from "@acme/ui" (read-only)' };
    }
    return null;
  };

  expect(forwardsClassName(buttonTsx, ...at(buttonTsx, '<button'), '/repo/src/Button.tsx', 'Button', resolver)).toBe(true);
  const scopes = activeCvaScopes(buttonTsx, ...at(buttonTsx, '<button'), { size: 'sm' }, {
    filePath: '/repo/src/Button.tsx',
    componentName: 'Button',
    resolveExternalSymbol: resolver,
  });
  expect(scopes).toEqual([
    { target: { kind: 'cva-base', definition: 'btnVars' }, definition: 'btnVars', externalFile: '/repo/src/button-variants.ts', chainFiles: ['/repo/src/index.ts'], shared: true },
    { target: { kind: 'cva-variant', definition: 'btnVars', group: 'variant', option: 'default' }, definition: 'btnVars', externalFile: '/repo/src/button-variants.ts', chainFiles: ['/repo/src/index.ts'], shared: true },
    { target: { kind: 'cva-variant', definition: 'btnVars', group: 'size', option: 'sm' }, definition: 'btnVars', externalFile: '/repo/src/button-variants.ts', chainFiles: ['/repo/src/index.ts'], shared: true },
    { target: { kind: 'cva-base', definition: 'defaultVars' }, definition: 'defaultVars', externalFile: '/repo/src/default-variants.ts', shared: true },
    { target: { kind: 'cva-variant', definition: 'defaultVars', group: 'tone', option: 'solid' }, definition: 'defaultVars', externalFile: '/repo/src/default-variants.ts', shared: true },
  ]);

  const blockedButton = `import { extVars } from "@acme/ui";
export function ExtBtn() { return <button className={extVars({ size: "sm" })} />; }
`;
  expect(activeCvaScopes(blockedButton, ...at(blockedButton, '<button'), {}, {
    filePath: '/repo/src/ExtBtn.tsx',
    resolveExternalSymbol: resolver,
  })).toEqual([
    { target: { kind: 'cva-base', definition: 'extVars' }, definition: 'extVars', shared: true, disabledReason: 'Imported from "@acme/ui" (read-only)' },
  ]);
  expect(() => transformJSXBatch(blockedButton, [{
    ...(() => { const [l, c] = at(blockedButton, '<button'); return { line: l, column: c }; })(),
    change: { type: 'class', property: 'padding', value: '16px', classTarget: { kind: 'cva-base', definition: 'extVars' } } as any,
  }], { filePath: '/repo/src/ExtBtn.tsx', resolveExternalSymbol: resolver }))
    .toThrow('UNSUPPORTED_OPERATION: Imported from "@acme/ui" (read-only)');
});

test('Slice 2A: ClassTarget cva-base and cva-variant splice external files cleanly, fold multi-ops, and enforce overlap guards', () => {
  const variantsTs = `import { cva } from "class-variance-authority"

export const buttonVariants = cva("inline-flex items-center px-2", {
  variants: {
    variant: {
      default: "bg-primary text-white",
      ghost: "",
    },
    size: {
      default: "h-9 px-4",
      sm: "h-8 px-3",
    },
  },
  compoundVariants: [{ variant: "ghost", size: "sm", class: "underline" }],
  defaultVariants: { variant: "default", size: "default" },
})
`;
  const buttonTsx = `import { cn } from "@/lib/utils"
import { buttonVariants } from "./button-variants"

export function Button({ className, variant, size, active, ...props }: any) {
  return <button className={cn(buttonVariants({ variant, size, className }), active && "border-red-500")} {...props} />
}
`;
  const resolver: ExternalSymbolResolver = (specifier, importedName) =>
    specifier === './button-variants' && importedName === 'buttonVariants'
      ? { kind: 'resolved', file: '/repo/src/button-variants.ts', exportName: 'buttonVariants', source: variantsTs }
      : null;

  const [bLine, bCol] = at(buttonTsx, '<button');

  // 1. Fold element margin + cross-file cva-base borderRadius + cva-variant paddingInline in one transaction.
  const combined = transformJSXBatch(buttonTsx, [
    { line: bLine, column: bCol, change: { type: 'class', property: 'marginTop', value: '8px', classTarget: { kind: 'element' } } },
    { line: bLine, column: bCol, change: { type: 'class', property: 'borderRadius', value: '8px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } } },
    { line: bLine, column: bCol, change: { type: 'class', property: 'paddingInline', value: '24px', classTarget: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'sm' } } },
  ], { filePath: '/repo/src/Button.tsx', resolveExternalSymbol: resolver });

  expect(combined.code).toContain('mt-2');
  expect(combined.code).toContain('buttonVariants({');
  expect(combined.externalEdits).toHaveLength(1);
  expect(combined.externalEdits![0].file).toBe('/repo/src/button-variants.ts');
  expect(combined.externalEdits![0].code).toContain('cva("inline-flex items-center px-2 rounded-[8px]"');
  expect(combined.externalEdits![0].code).toContain('sm: "h-8 px-6"');

  // 2. Two edits to the SAME external file fold onto one AST buffer without losing either change.
  const foldedExt = transformJSXBatch(buttonTsx, [
    { line: bLine, column: bCol, change: { type: 'class', property: 'borderRadius', value: '8px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } } },
    { line: bLine, column: bCol, change: { type: 'class', property: 'height', value: '40px', classTarget: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'default' } } },
  ], { filePath: '/repo/src/Button.tsx', resolveExternalSymbol: resolver });
  expect(foldedExt.code).toBe(buttonTsx);
  expect(foldedExt.externalEdits).toHaveLength(1);
  expect(foldedExt.externalEdits![0].code).toContain('rounded-[8px]');
  expect(foldedExt.externalEdits![0].code).toContain('default: "h-10 px-4"');

  // 3. cva-base refuses when overridden by a variant, conditional, or element-level class; inline styles refused on cva scope.
  expect(() => transformJSXBatch(buttonTsx, [{
    line: bLine,
    column: bCol,
    change: { type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
  }], { filePath: '/repo/src/Button.tsx', resolveExternalSymbol: resolver }))
    .toThrow('by the `size` variant');

  expect(() => transformJSXBatch(buttonTsx, [{
    line: bLine,
    column: bCol,
    change: { type: 'class', property: 'borderColor', value: '#000000', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
  }], { filePath: '/repo/src/Button.tsx', resolveExternalSymbol: resolver }))
    .toThrow('when `active`');

  const withElClass = buttonTsx.replace('active && "border-red-500"', '"py-8"');
  expect(() => transformJSXBatch(withElClass, [{
    line: bLine,
    column: bCol,
    change: { type: 'class', property: 'paddingBlock', value: '16px', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
  }], { filePath: '/repo/src/Button.tsx', resolveExternalSymbol: resolver }))
    .toThrow('by `py-8` on this element');

  expect(() => transformJSXBatch(buttonTsx, [{
    line: bLine,
    column: bCol,
    change: { type: 'class', property: 'padding', value: '16px', authoringRepresentation: 'inline', classTarget: { kind: 'cva-base', definition: 'buttonVariants' } },
  }], { filePath: '/repo/src/Button.tsx', resolveExternalSymbol: resolver }))
    .toThrow('Inline styles cannot target a cva scope.');
});

test('CodeRabbit AST hardening: spread-disabled scopes, shadowed variants, repeated calls, cross-cva base overlap, non-const export, shadowed cva, and helper blocking', () => {
  // Minor #3: activeCvaScopes disables cva scopes when blockedBySpread holds, while activeVariants keeps reporting rendered options.
  const spreadCase = BUTTON.replace(
    'export function Button({ className, variant, size, ...props }: any) {\n  return <button className={cn(buttonVariants({ variant, size, className }))} {...props} />\n}',
    'export function Button({ variant, ...rest }: any) {\n  return <button className={cn(buttonVariants({ variant, className: "mt-2", ...rest }))} />\n}',
  );
  expect(activeCvaScopes(spreadCase, ...at(spreadCase, '<button'), { variant: 'ghost' }, { filePath: 'Button.tsx', componentName: 'Button' }))
    .toEqual([
      {
        target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'variant', option: 'ghost' },
        definition: 'buttonVariants',
        shared: false,
        disabledReason: 'className may come from a spread attribute',
      },
      {
        target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'default' },
        definition: 'buttonVariants',
        shared: false,
        disabledReason: 'className may come from a spread attribute',
      },
    ]);
  expect(activeVariants(spreadCase, ...at(spreadCase, '<button'), { variant: 'ghost' }, 'Button.tsx', 'Button').map(v => `${v.group}:${v.option}`))
    .toEqual(['variant:ghost', 'size:default']);

  const barePropsCase = BUTTON.replace(
    'export function Button({ className, variant, size, ...props }: any) {\n  return <button className={cn(buttonVariants({ variant, size, className }))} {...props} />\n}',
    'export function Button(props: any) {\n  return <button className={cn(buttonVariants(props))} />\n}',
  );
  const bareScopes = activeCvaScopes(barePropsCase, ...at(barePropsCase, '<button'), { size: 'sm' }, { filePath: 'Button.tsx', componentName: 'Button' });
  expect(bareScopes).toEqual([
    {
      target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'variant', option: 'default' },
      definition: 'buttonVariants',
      shared: false,
      disabledReason: 'className may come from a spread attribute',
    },
    {
      target: { kind: 'cva-variant', definition: 'buttonVariants', group: 'size', option: 'sm' },
      definition: 'buttonVariants',
      shared: false,
      disabledReason: 'className may come from a spread attribute',
    },
  ]);
  expect(activeVariants(barePropsCase, ...at(barePropsCase, '<button'), { size: 'sm' }, 'Button.tsx', 'Button').map(v => `${v.group}:${v.option}`))
    .toEqual(['variant:default', 'size:sm']);

  // Minor #4: spread or duplicate key shadows earlier variant option; unshadowed later option remains editable.
  const shadowedVariantSrc = `import { cva } from "class-variance-authority"
const overrides = { sm: "px-9" }
const bv = cva("rounded", {
  variants: {
    size: {
      sm: "px-2",
      ...overrides,
      lg: "px-6",
    },
  },
})
export function Button({ size }: any) {
  return <button className={bv({ size })} />
}
`;
  expect(activeCvaScopes(shadowedVariantSrc, ...at(shadowedVariantSrc, '<button'), { size: 'sm' })).toEqual([]);
  expect(() => edit(shadowedVariantSrc, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' },
  })).toThrow('The `size` variant has no "sm" class string.');
  expect(edit(shadowedVariantSrc, '<button', {
    type: 'class', property: 'paddingInline', value: '32px', classTarget: { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'lg' },
  })).toContain('lg: "px-8"');

  const duplicateVariantSrc = `import { cva } from "class-variance-authority"
const bv = cva("rounded", {
  variants: { size: { sm: "px-2", sm: "px-4" } },
  defaultVariants: { size: "sm" },
})
export function Button() { return <button className={bv({})} /> }
`;
  const dupEdited = edit(duplicateVariantSrc, '<button', {
    type: 'class', property: 'paddingInline', value: '32px', classTarget: { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' },
  });
  expect(dupEdited).toContain('sm: "px-2", sm: "px-8"');

  // Minor #6: repeated calls to the same cva definition still evaluate optionsOf on subsequent calls while emitting cva-base once.
  const repeatedCallsSrc = `import { cva } from "class-variance-authority"
import { cn } from "@/lib/utils"
export const bv = cva("rounded", { variants: { size: { sm: "px-2", lg: "px-6" } } })
export function Button() { return <button className={cn(bv({ size: "sm" }), bv({ size: "lg" }))} /> }
`;
  expect(activeCvaScopes(repeatedCallsSrc, ...at(repeatedCallsSrc, '<button'), {}).map(s => s.target)).toEqual([
    { kind: 'cva-base', definition: 'bv' },
    { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' },
    { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'lg' },
  ]);

  // Minor #7: base class on a DIFFERENT cva definition still blocks overlapping variant edit.
  const crossBaseOverlap = `import { cva } from "class-variance-authority"
import { cn } from "@/lib/utils"
const firstVars = cva("rounded", { variants: { size: { sm: "px-2" } } })
const secondVars = cva("px-8")
export function Button() { return <button className={cn(firstVars({ size: "sm" }), secondVars())} /> }
`;
  expect(() => edit(crossBaseOverlap, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-variant', definition: 'firstVars', group: 'size', option: 'sm' },
  })).toThrow('by `px-8` on this element');

  // Minor #8: mutable `export let bv = cva(...); bv = ...` is ignored by findExportedCvaInAst.
  const mutableExportSrc = `import { cva } from "class-variance-authority"
export let bv = cva("p-2", { variants: { size: { sm: "h-8" } } })
bv = cva("p-8", { variants: { size: { sm: "h-12" } } })
`;
  const consumerTsx = `import { bv } from "./vars"
export function Card() { return <div className={bv({ size: "sm" })} /> }
`;
  const mutableResolver: ExternalSymbolResolver = (spec, imp) =>
    spec === './vars' && imp === 'bv' ? { kind: 'resolved', file: '/repo/src/vars.ts', exportName: 'bv', source: mutableExportSrc } : null;
  expect(activeCvaScopes(consumerTsx, ...at(consumerTsx, '<div'), {}, {
    filePath: '/repo/src/Card.tsx', resolveExternalSymbol: mutableResolver,
  })).toEqual([]);

  // Minor #9: shadowed local parameter `cva` inside the component must not break module-level `cva(...)` recognition.
  const shadowedCvaParam = `import { cva } from "class-variance-authority"
const bv = cva("rounded", { variants: { size: { sm: "h-8" } } })
export function Badge({ cva, size }: any) { return <span className={bv({ size })} /> }
`;
  expect(activeCvaScopes(shadowedCvaParam, ...at(shadowedCvaParam, '<span'), { size: 'sm' }, {
    filePath: 'Badge.tsx', componentName: 'Badge',
  }).map(s => s.target)).toEqual([{ kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' }]);

  // Minor #10: CLASS_HELPERS imported from a package is not surfaced as a disabled CVA; legacy variant selector ignores unrelated blocked helpers.
  const helperPlusBlocked = `import { clsx } from "clsx"
import { cva } from "class-variance-authority"
import { getTone } from "theme-helpers"
const localVars = cva("rounded", { variants: { size: { sm: "h-8 px-2" } } })
export function Tag() { return <span className={clsx("mt-2", localVars({ size: "sm" }), getTone())} /> }
`;
  const pkgResolver: ExternalSymbolResolver = (spec) => {
    if (spec === 'clsx') return { kind: 'blocked', reason: 'Imported from "clsx" (read-only)' };
    if (spec === 'theme-helpers') return { kind: 'blocked', reason: 'Imported from "theme-helpers" (read-only)' };
    return null;
  };
  const helperScopes = activeCvaScopes(helperPlusBlocked, ...at(helperPlusBlocked, '<span'), {}, {
    filePath: '/repo/src/Tag.tsx', resolveExternalSymbol: pkgResolver,
  });
  expect(helperScopes.some(s => s.definition === 'clsx')).toBe(false);
  expect(helperScopes).toContainEqual({
    target: { kind: 'cva-variant', definition: 'localVars', group: 'size', option: 'sm' },
    definition: 'localVars',
    shared: false,
  });
  const legacyVariantEdited = transformJSXBatch(helperPlusBlocked, [{
    ...(() => { const [l, c] = at(helperPlusBlocked, '<span'); return { line: l, column: c }; })(),
    change: { type: 'class', property: 'paddingInline', value: '16px', variant: { group: 'size', option: 'sm' } },
  }], { filePath: '/repo/src/Tag.tsx', resolveExternalSymbol: pkgResolver });
  expect(legacyVariantEdited.code).toContain('sm: "h-8 px-4"');

  // Major #2 + Minor #5 direct ast-writer check: transformJSXTransaction shares primary AST across files and passes fromFile cleanly.
  const themeTsx = `import { cva } from "class-variance-authority"
export const themeVars = cva("rounded px-2", { variants: { size: { sm: "h-8" } } })
export function ThemePanel() { return <section className="p-2" /> }
`;
  const consumerFile = `import { themeVars } from "./Theme"
export function Consumer() { return <button className={themeVars({ size: "sm" })} /> }
`;
  const seenAnchorFiles: string[] = [];
  const sharedResolver: ExternalSymbolResolver = (spec, imp, fromFile) => {
    if (fromFile) seenAnchorFiles.push(`${fromFile}:${spec}:${imp}`);
    return spec === './Theme' && imp === 'themeVars'
      ? { kind: 'resolved', file: '/repo/src/Theme.tsx', exportName: 'themeVars', source: themeTsx }
      : null;
  };
  const [btnL, btnC] = at(consumerFile, '<button');
  const [secL, secC] = at(themeTsx, '<section');
  const txRes = transformJSXTransaction([
    {
      filePath: '/repo/src/Consumer.tsx',
      source: consumerFile,
      operations: [{ line: btnL, column: btnC, change: { type: 'class', property: 'paddingTop', value: '12px', classTarget: { kind: 'cva-base', definition: 'themeVars' } } }],
      resolveExternalSymbol: sharedResolver,
    },
    {
      filePath: '/repo/src/Theme.tsx',
      source: themeTsx,
      operations: [{ line: secL, column: secC, change: { type: 'class', property: 'padding', value: '16px' } }],
    },
  ]);
  expect(seenAnchorFiles).toContain('/repo/src/Consumer.tsx:./Theme:themeVars');
  expect(txRes.externalEdits).toEqual([]);
  expect(txRes.sideEffects).toEqual([{ sourceFile: '/repo/src/Consumer.tsx', targetFile: '/repo/src/Theme.tsx' }]);
  const printedTheme = txRes.files.find(f => f.filePath === '/repo/src/Theme.tsx')!;
  expect(printedTheme.code).toContain('cva("rounded px-2 pt-3"');
  expect(printedTheme.code).toContain('className="p-4"');
});

test('R2 AST hardening: nested CVA identity isolation, legacy multi-def ambiguity, numeric/duplicate keys, unconditional upgrades, JSX spread disabling, lexical scope shadowing, multi-call conflict, target validation, and viewTransitionName isolation', () => {
  // R2-Major-2: Legacy variant selector matching >1 CVA definition throws ambiguity error; explicit definition edits only target.
  const dualDefSrc = `import { cva } from "class-variance-authority"
import { cn } from "@/lib/utils"
const firstVars = cva("rounded", { variants: { size: { sm: "px-2" } } })
const secondVars = cva("font-bold", { variants: { size: { sm: "px-2" } } })
export function Dual() { return <button className={cn(firstVars({ size: "sm" }), secondVars({ size: "sm" }))} /> }
`;
  expect(() => edit(dualDefSrc, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', variant: { group: 'size', option: 'sm' },
  })).toThrow('matches more than one cva definition');
  const dualOnlyFirst = edit(dualDefSrc.replace('secondVars = cva("font-bold", { variants: { size: { sm: "px-2" } } })', 'secondVars = cva("font-bold", { variants: { size: { sm: "h-8" } } })'), '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-variant', definition: 'firstVars', group: 'size', option: 'sm' },
  });
  expect(dualOnlyFirst).toContain('sm: "px-4"');
  expect(dualOnlyFirst).toContain('sm: "h-8"');

  // R2-Major-3: Nested inner `const bv` inside exported `outer` (imported as `bv`) stays distinct from selected `outer`.
  const nestedSameNameVars = `import { cva } from "class-variance-authority"
const bv = cva("px-2")
export const outer = cva([bv(), "rounded"])
`;
  const outerCaller = `import { outer as bv } from "./vars"
export function OuterBtn() { return <button className={bv()} /> }
`;
  const nestedSameResolver: ExternalSymbolResolver = (spec, imp) =>
    spec === './vars' && imp === 'outer'
      ? { kind: 'resolved', file: '/repo/src/vars.ts', exportName: 'outer', source: nestedSameNameVars }
      : null;
  const [oLine, oCol] = at(outerCaller, '<button');
  expect(() => transformJSXBatch(outerCaller, [{
    line: oLine, column: oCol,
    change: { type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-base', definition: 'bv' } },
  }], { filePath: '/repo/src/OuterBtn.tsx', resolveExternalSymbol: nestedSameResolver })).toThrow('by `px-2` on this element');
  const radiusEdited = transformJSXBatch(outerCaller, [{
    line: oLine, column: oCol,
    change: { type: 'class', property: 'borderRadius', value: '8px', classTarget: { kind: 'cva-base', definition: 'bv' } },
  }], { filePath: '/repo/src/OuterBtn.tsx', resolveExternalSymbol: nestedSameResolver });
  expect(radiusEdited.externalEdits![0].code).toContain('const bv = cva("px-2")');
  expect(radiusEdited.externalEdits![0].code).toContain('export const outer = cva([bv(), "rounded-[8px]"])');

  // R2-Minor-1: Static numeric literal key `0` does not clear unrelated option `sm`.
  const numericKeySrc = `import { cva } from "class-variance-authority"
const bv = cva("rounded", { variants: { size: { sm: "px-2", 0: "h-8" } } })
export function NumBtn() { return <button className={bv({ size: "sm" })} /> }
`;
  expect(activeCvaScopes(numericKeySrc, ...at(numericKeySrc, '<button'), {}).map(s => s.target))
    .toEqual([{ kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' }]);
  expect(edit(numericKeySrc, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' },
  })).toContain('sm: "px-4"');

  // R2-Minor-2: Overwritten `variants` object properties do not block edits with dead classes, while spread-shadowed ones do.
  const dupVariantsConfigSrc = `import { cva } from "class-variance-authority"
export const bv = cva("rounded", {
  variants: { size: { sm: "px-8" } },
  variants: { size: { sm: "m-2" } },
})
export function DupCfg({ size }: any) { return <button className={bv({ size })} /> }
`;
  expect(edit(dupVariantsConfigSrc, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-base', definition: 'bv' },
  })).toContain('rounded px-4');
  const spreadShadowSrc = `import { cva } from "class-variance-authority"
const extra = { lg: "px-9" }
export const bv = cva("rounded", { variants: { size: { sm: "px-8", ...extra } } })
export function SpreadCfg({ size }: any) { return <button className={bv({ size })} /> }
`;
  expect(() => edit(spreadShadowSrc, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-base', definition: 'bv' },
  })).toThrow('by the `size` variant');

  // R2-Minor-3: Conditional call before unconditional call to same CVA still exposes and edits shared base.
  const condThenUncond = `import { cva } from "class-variance-authority"
import { cn } from "@/lib/utils"
export const bv = cva("rounded")
export function MixedCond({ active }: any) { return <button className={cn(active && bv(), bv())} /> }
`;
  expect(activeCvaScopes(condThenUncond, ...at(condThenUncond, '<button'), {}).map(s => s.target))
    .toEqual([{ kind: 'cva-base', definition: 'bv' }]);
  expect(edit(condThenUncond, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-base', definition: 'bv' },
  })).toContain('cva("rounded px-4")');

  // R2-Minor-4: Later JSX spread disables CVA scopes; earlier JSX spread leaves them enabled.
  const trailingSpread = `import { cva } from "class-variance-authority"
const bv = cva("rounded", { variants: { size: { sm: "h-8" } } })
export function Trailing(attrs: any) { return <button className={bv({ size: "sm" })} {...attrs} /> }
`;
  expect(activeCvaScopes(trailingSpread, ...at(trailingSpread, '<button'), {})).toEqual([
    { target: { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' }, definition: 'bv', shared: false, disabledReason: 'className may come from a spread attribute' },
  ]);
  const leadingSpread = `import { cva } from "class-variance-authority"
const bv = cva("rounded", { variants: { size: { sm: "h-8" } } })
export function Leading(attrs: any) { return <button {...attrs} className={bv({ size: "sm" })} /> }
`;
  expect(activeCvaScopes(leadingSpread, ...at(leadingSpread, '<button'), {})).toEqual([
    { target: { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' }, definition: 'bv', shared: false },
  ]);

  // R2-Minor-5: Inner callback parameter shadowing `bv` does not leak shadowed variant call sites.
  const shadowedCallback = `import { cva } from "class-variance-authority"
import { cn } from "@/lib/utils"
const bv = cva("rounded", { variants: { size: { sm: "h-8", lg: "h-10" } } })
export function Mapped({ items }: any) {
  return <button className={cn(bv({ size: "sm" }), items.map((bv: any) => bv({ size: "lg" })))} />
}
`;
  expect(activeCvaScopes(shadowedCallback, ...at(shadowedCallback, '<button'), {}).map(s => s.target))
    .toEqual([{ kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' }]);

  // R2-Minor-6: Separate calls rendering two options of same group catch `!important` conflicts between them.
  const multiCallImportant = `import { cva } from "class-variance-authority"
import { clsx } from "clsx"
const bv = cva("rounded", { variants: { size: { sm: "px-2", lg: "!px-8" } } })
export function DualCall() { return <button className={clsx(bv({ size: "sm" }), bv({ size: "lg" }))} /> }
`;
  expect(() => edit(multiCallImportant, '<button', {
    type: 'class', property: 'paddingInline', value: '16px', classTarget: { kind: 'cva-variant', definition: 'bv', group: 'size', option: 'sm' },
  })).toThrow('by the `size` variant');

  // R2-Minor-7: Operations that do not consume Tailwind classTarget reject when targeting a CVA scope.
  const targetValidationSrc = `import { cva } from "class-variance-authority"
const bv = cva("rounded")
export function TargetVal() { return <button className={bv()}>Hi</button> }
`;
  for (const badChange of [
    { type: 'style', value: { paddingTop: '16px' }, classTarget: { kind: 'cva-base', definition: 'bv' } },
    { type: 'layout', value: { display: 'flex' }, classTarget: { kind: 'cva-base', definition: 'bv' } },
    { type: 'position', value: { position: 'relative', left: '4px' }, classTarget: { kind: 'cva-base', definition: 'bv' } },
  ]) {
    expect(() => edit(targetValidationSrc, '<button', badChange)).toThrow('UNSUPPORTED_OPERATION');
  }

  // R2-Minor-8: Clearing viewTransitionName on cva-base preserves element's inline `style={{ viewTransitionName: "hero" }}`.
  const vtIsolatedSrc = `import { cva } from "class-variance-authority"
const bv = cva("rounded [view-transition-name:hero]")
export function VtBtn() { return <button className={bv()} style={{ viewTransitionName: "hero" }}>Go</button> }
`;
  const vtEdited = edit(vtIsolatedSrc, '<button', {
    type: 'class', property: 'viewTransitionName', value: '', classTarget: { kind: 'cva-base', definition: 'bv' },
  });
  expect(vtEdited).toContain('cva("rounded")');
  expect(vtEdited).toContain('style={{ viewTransitionName: "hero" }}');
});
