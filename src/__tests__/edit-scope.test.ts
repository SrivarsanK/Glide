import { expect, test } from 'vitest';
import { activeVariants, forwardsClassName } from '../../packages/ast-writer/src/edit-scope.js';
import { transformJSXBatch } from '../../packages/ast-writer/src/writer.js';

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
