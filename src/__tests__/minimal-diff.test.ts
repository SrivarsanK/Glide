import * as t from '@babel/types';
import { describe, expect, test } from 'vitest';
import { transformJSXBatch, updateClassName, updateJSXText } from '../../packages/ast-writer/src/writer.js';
import { originalOf, parseEditable, printEdited } from '../../packages/ast-writer/src/splice.js';

/** Apply one change to the element starting at `marker`. */
function edit(source: string, marker: string, change: Record<string, unknown>) {
  const index = source.indexOf(marker);
  const before = source.slice(0, index).split(/\r?\n/);
  return transformJSXBatch(source, [{ line: before.length, column: before[before.length - 1].length + 1, change } as any]);
}

const COMPONENT = `import { cn } from "@/lib/utils"

export function Card({ title }: { title: string }) {
  return (
    <section
      id="card"
      className="flex p-2"
      style={{ color: "red" }}
    >
      <h2 className="text-lg">
        Hello
      </h2>
      <p>{title}</p>
    </section>
  )
}
`;

const withSemicolons = COMPONENT.replace('"@/lib/utils"\n', '"@/lib/utils";\n').replace('  )\n}', '  );\n}');

describe.each([
  ['without semicolons, LF', COMPONENT],
  ['with semicolons, LF', withSemicolons],
  ['without semicolons, CRLF', COMPONENT.replace(/\n/g, '\r\n')],
  ['with semicolons, CRLF', withSemicolons.replace(/\n/g, '\r\n')],
])('a component in return (...) %s', (_, source) => {
  test.each([
    ['a class', '<section', { type: 'class', property: 'padding', value: '16px' }, 'className="flex p-2"', 'className="flex p-4"'],
    ['a new className', '<p>', { type: 'class', property: 'padding', value: '16px' }, '<p>', '<p className="p-4">'],
    ['a style value', '<section', { type: 'style', value: { color: 'blue' } }, '{{ color: "red" }}', '{{ color: "blue" }}'],
    ['a new style property', '<section', { type: 'style', value: { width: '30px' } }, '{{ color: "red" }}', '{{ color: "red", width: "30px" }}'],
    ['a new style attribute', '<h2', { type: 'style', value: { color: 'blue' } }, '<h2 className="text-lg">', '<h2 className="text-lg" style={{ color: "blue" }}>'],
    ['an inline class edit', '<h2', { type: 'class', property: 'width', value: '30px', authoringRepresentation: 'inline' }, '<h2 className="text-lg">', '<h2 className="text-lg" style={{ width: "30px" }}>'],
    ['text', '<h2', { type: 'text', value: 'Hi there' }, 'Hello', 'Hi there'],
    ['text with markup', '<h2', { type: 'text', value: 'a < b' }, 'Hello', '{"a < b"}'],
  ])('editing %s changes only that text', (_, marker, change, from, to) => {
    expect(edit(source, marker, change).code).toBe(source.replace(from, to));
  });

  test.each([
    ['duplicating', { type: 'duplicate' }, 2],
    ['deleting', { type: 'delete' }, 0],
  ])('%s an element changes only its parent, not the return around it', (_, change, headings) => {
    const outside = (code: string) => [code.slice(0, code.indexOf('<section')), code.slice(code.lastIndexOf('</section>'))];
    const code = edit(source, '<h2', change).code;
    expect(outside(code)).toEqual(outside(source));
    expect(code.match(/<h2 className="text-lg">/g) ?? []).toHaveLength(headings);
  });

  test('several edits in one transaction each change only their own text', () => {
    const lines = source.split(/\r?\n/);
    const at = (marker: string) => {
      const line = lines.findIndex(text => text.includes(marker));
      return { line: line + 1, column: lines[line].indexOf(marker) + 1 };
    };
    const { code } = transformJSXBatch(source, [
      { ...at('<section'), change: { type: 'class', property: 'padding', value: '16px' } },
      { ...at('<h2'), change: { type: 'text', value: 'Hi there' } },
      { ...at('<p>'), change: { type: 'style', value: { color: 'blue' } } },
    ] as any);
    expect(code).toBe(source.replace('flex p-2', 'flex p-4').replace('Hello', 'Hi there').replace('<p>', '<p style={{ color: "blue" }}>'));
  });

  test('the legacy single-edit functions leave the return statement alone', () => {
    const line = source.split(/\r?\n/).findIndex(text => text.includes('<h2')) + 1;
    expect(updateClassName(source, line, 7, 'padding', '8px')).toBe(source.replace('"text-lg"', '"text-lg p-2"'));
    expect(updateJSXText(source, line, 7, 'Hi there')).toBe(source.replace('Hello', 'Hi there'));
  });
});

test('tab-indented text and multi-line template classes keep their tabs', () => {
  const source = 'export function A({ extra }: any) {\n\treturn (\n\t\t<div className={`p-2\n\t\t\tflex ${extra}`}>\n\t\t\tHello\n\t\t</div>\n\t)\n}\n';
  expect(edit(source, '<div', { type: 'text', value: 'Bye' }).code).toBe(source.replace('Hello', 'Bye'));
  expect(edit(source, '<div', { type: 'class', property: 'padding', value: '16px' }).code).toBe(source.replace('p-2', 'p-4'));
  expect(edit(source, '<div', { type: 'class', property: 'margin', value: '4px' }).code).toBe(source.replace('`p-2', '`m-1 p-2'));
});

test('new strings follow the quotes the file already uses', () => {
  const source = "export const A = () => {\n  return (\n    <div style={{ color: 'red' }}>\n      x\n    </div>\n  )\n}\n";
  expect(edit(source, '<div', { type: 'style', value: { width: '30px' } }).code)
    .toBe(source.replace("{{ color: 'red' }}", "{{ color: 'red', width: '30px' }}"));
  expect(edit(source, '<div', { type: 'class', property: 'padding', value: '16px' }).code)
    .toBe(source.replace("{{ color: 'red' }}>", "{{ color: 'red' }} className=\"p-4\">"));
});

test('cn arguments are added and removed without touching their neighbours', () => {
  const source = 'export function A({ className }: any) {\n  return (\n    <div\n      className={cn(\n        "flex",\n        "p-2",\n        className\n      )}\n    />\n  )\n}\n';
  expect(edit(source, '<div', { type: 'class', property: 'padding', value: '16px' }).code).toBe(source.replace('"p-2"', '"p-4"'));
  const passedIn = source.replace('        "flex",\n        "p-2",\n', '');
  expect(edit(passedIn, '<div', { type: 'class', property: 'padding', value: '16px' }).code)
    .toBe(passedIn.replace('cn(\n        className', 'cn(\n        "p-4",\n        className'));
  const duplicate = source.replace('"flex",', '"flex p-1",');
  expect(edit(duplicate, '<div', { type: 'class', property: 'padding', value: '16px' }).code)
    .toBe(source.replace('"flex",', '"flex p-4",').replace('        "p-2",\n', ''));
});

test('remaps follow elements moved by a new line', () => {
  const { code, remaps } = edit(COMPONENT, '<section', { type: 'style', value: { color: 'blue' } });
  expect(code).toBe(COMPONENT.replace('"red"', '"blue"'));
  const multiLine = COMPONENT.replace('      style={{ color: "red" }}\n', '');
  const result = edit(multiLine, '<section', { type: 'style', value: { color: 'blue' } });
  expect(result.code).toBe(COMPONENT.replace('"red"', '"blue"'));
  const h2 = result.remaps.find(remap => remap.oldLine === 9);
  expect(h2?.newCoordinates).toEqual({ line: 10, column: 7 });
  expect(remaps.find(remap => remap.oldLine === 10)?.newCoordinates).toEqual({ line: 10, column: 7 });
});

test('splices attribute removal, boolean shorthand, retag, delete, duplicate, and extract near template literals without full-file reprint', () => {
  const unsetStyleSource = [
    'import { cn } from "@/lib/utils"',
    '',
    'export function Panel({ extra }: { extra: string }) {',
    '  return (',
    '    <section id="panel" style={{ color: "red" }}>',
    '      <div className={`p-2 ${extra}`}>Hi</div>',
    '    </section>',
    '  )',
    '}',
    '',
  ].join('\n');
  const unsetResult = edit(unsetStyleSource, '<section', { type: 'style', value: { color: '' } });
  expect(unsetResult.code).toBe(unsetStyleSource.replace(' style={{ color: "red" }}', ''));

  const attrSource = 'export function Btn() {\n  return (\n    <button id="hero" disabled="disabled">\n      Go\n    </button>\n  )\n}\n';
  expect(edit(attrSource, '<button', { type: 'attribute', property: 'id', value: null }).code)
    .toBe(attrSource.replace(' id="hero"', ''));
  expect(edit(attrSource, '<button', { type: 'attribute', property: 'disabled', value: true }).code)
    .toBe(attrSource.replace('disabled="disabled"', 'disabled'));

  const multilineTplSource = [
    'export function Card({ extra }: { extra: string }) {',
    '  return (',
    '    <div>',
    '      <p className={`p-2',
    '        ${extra}`}>Body</p>',
    '      <span>Note</span>',
    '    </div>',
    '  )',
    '}',
    '',
  ].join('\n');
  expect(edit(multilineTplSource, '<div>', { type: 'retag', tagName: 'section' }).code)
    .toBe(multilineTplSource.replace('<div>', '<section>').replace('</div>', '</section>'));
  expect(edit(multilineTplSource, '<span>Note', { type: 'delete' }).code)
    .toBe(multilineTplSource.replace('      <span>Note</span>\n', ''));
  const dupSpan = edit(multilineTplSource, '<span>Note', { type: 'duplicate' }).code;
  expect(dupSpan).not.toContain(';');
  expect(dupSpan).toContain('className={`p-2\n        ${extra}`}');
  expect((dupSpan.match(/<span>Note<\/span>/g) ?? [])).toHaveLength(2);

  const extractSource = [
    "import { Icon } from '@/icons'",
    '',
    'export function Page() {',
    '  return (',
    '    <main>',
    '      <article className="card"><Icon /><h2>Title</h2></article>',
    '    </main>',
    '  )',
    '}',
    '',
  ].join('\n');
  const extracted = edit(extractSource, '<article', { type: 'extract', name: 'FeatureCard' }).code;
  expect(extracted).toContain("import { Icon } from '@/icons'\n");
  expect(extracted).toContain('<main>\n      <FeatureCard />\n    </main>\n  )\n}');
  expect(extracted).toMatch(/function FeatureCard\(\) \{\s*return <article className="card">/);
});

test('inserting the first child into a tab-indented empty multi-line element preserves tabs', () => {
  const tabbed = 'export function Box() {\n\treturn (\n\t\t<div>\n\t\t</div>\n\t)\n}\n';
  const inserted = edit(tabbed, '<div>', { type: 'insert', elementType: 'rectangle', width: 40, height: 20, authoringRepresentation: 'tailwind' }).code;
  expect(inserted).toBe('export function Box() {\n\treturn (\n\t\t<div>\n\t\t\t<div className="w-10 h-5 bg-[#38bdf8]"></div>\n\t\t</div>\n\t)\n}\n');
});

test('a change that cannot be written on its own, or that reads back as something else, is refused', () => {
  const source = 'first()\nconst second = <b />\n';
  const refused = (change: (body: any[]) => void) => {
    const ast = parseEditable(source);
    change(ast.program.body);
    return () => printEdited(source, ast);
  };
  expect(refused(body => body.reverse())).toThrow('UNSUPPORTED_OPERATION: Glide cannot write this change');
  const renamed = (name: string) => refused(body => { body[1].declarations[0].init.openingElement.name.name = name; });
  expect(renamed('b c')).toThrow('INVALID_OUTPUT: The edited source does not match');
  expect(renamed('b <')).toThrow('INVALID_OUTPUT: The edited source could not be parsed.');
  expect(renamed('i')().code).toBe('first()\nconst second = <i />\n');
});

describe('code that an edit adds or moves', () => {
  const inside = (markup: string) => edit('const App = () => <main />\n', '<main', { type: 'insert-markup', placement: 'inside', markup }).code;

  test('pasted markup keeps its entities, quotes and comments as written', () => {
    const markup = '<p title="A &quot;b&quot;">5 &lt; 6 &amp; &nbsp;{/* note */}</p>';
    expect(inside(markup)).toBe(`const App = () => <main>${markup}</main>\n`);
  });

  test('pasted markup over several lines gets the indentation of its new place', () => {
    const source = 'const App = () => (\n\t<main>\n\t\t<i>1</i>\n\t</main>\n)\n';
    expect(edit(source, '<main', { type: 'insert-markup', placement: 'inside', markup: '<ul>\n  <li>\n    One\n  </li>\n\n  <li>Two</li>\n</ul>' }).code)
      .toBe('const App = () => (\n\t<main>\n\t\t<i>1</i>\n\t\t<ul>\n\t\t\t<li>\n\t\t\t\tOne\n\t\t\t</li>\n\n\t\t\t<li>Two</li>\n\t\t</ul>\n\t</main>\n)\n');
  });

  test('an extracted element keeps its text, and the component it came from is not printed again', () => {
    expect(edit('const App = () => { return <main><b>A &nbsp; B</b></main> }', '<b>', { type: 'extract', name: 'Bold' }).code)
      .toBe('function Bold() {\n  return <b>A &nbsp; B</b>;\n}\n\nconst App = () => { return <main><Bold /></main> }');
  });

  test('a moved element and the lines around it keep their tabs and line endings', () => {
    const lines = ['const App = () => (', '\t<main>', '\t\t<i>1</i>', '\t\t<b', '\t\t\tid="b"', '\t\t>2 &nbsp;</b>', '\t</main>', ')', ''];
    expect(edit(lines.join('\r\n'), '<b', { type: 'arrange', action: 'back' }).code)
      .toBe(['const App = () => (', '\t<main>', '\t\t<b', '\t\t\tid="b"', '\t\t>2 &nbsp;</b><i>1</i>', '\t\t', '\t</main>', ')', ''].join('\r\n'));
  });

  test('an element that starts after another one on its line moves with the indentation of its closing tag', () => {
    const lines = ['const App = () => (', '  <main>', '    <pre>', 'x', '</pre><p>', '      One', '    </p>', '    <i>2</i>', '  </main>', ')', ''];
    expect(edit(lines.join('\n'), '<p>', { type: 'arrange', action: 'front' }).code)
      .toBe(['const App = () => (', '  <main>', '    <pre>', 'x', '</pre>', '    <i>2</i><p>', '      One', '    </p>', '  </main>', ')', ''].join('\n'));
  });

  test('an element that moves into another one gets the indentation of its new place, and its blank lines stay empty', () => {
    const lines = ['const App = () => (', '  <main>', '    <p>', '      One', '', '      Two', '    </p>', '    <div>', '      <section>', '        <i>1</i>', '      </section>', '    </div>', '  </main>', ')', ''];
    expect(edit(lines.join('\n'), '<p>', { type: 'reparent', parentId: 'App.tsx:9:7' }).code)
      .toBe(['const App = () => (', '  <main>', '    <div>', '      <section>', '        <i>1</i>', '      <p>', '        One', '', '        Two', '      </p></section>', '    </div>', '  </main>', ')', ''].join('\n'));
  });

  test('an element without indentation gets that of its new place, and its blank lines stay empty', () => {
    expect(edit('const App = () => <main><p>\n  One\n\n  Two\n</p></main>\n', '<p>', { type: 'extract', name: 'Part' }).code)
      .toBe('function Part() {\n  return (\n    <p>\n      One\n\n      Two\n    </p>\n  );\n}\n\nconst App = () => <main><Part /></main>\n');
  });

  test('preformatted text does not decide the indentation of what comes after it', () => {
    const lines = ['const App = () => (', '  <main>', '    <ul>', '      <li>1</li>', '    </ul>', '    <pre>', 'x', '</pre>', '  </main>', ')', ''];
    expect(edit(lines.join('\n'), '<pre>', { type: 'arrange', action: 'back' }).code)
      .toBe(['const App = () => (', '  <main>', '    <pre>', 'x', '</pre><ul>', '      <li>1</li>', '    </ul>', '    ', '  </main>', ')', ''].join('\n'));
  });

  test('a pasted comment gets the line endings of the file, and a pasted value keeps its own', () => {
    const { code } = edit('const App = () => <main />\r\n', '<main', { type: 'insert-markup', placement: 'inside', markup: '<p title="a\nb">{/* c\nd */}<i /* e\nf */ /></p>' });
    expect(code).toBe('const App = () => <main><p\r\n    title="a\nb">{/* c\r\nd */}<i /* e\r\nf */ /></p></main>\r\n');
  });

  test('a new element is indented the way the file is', () => {
    const source = 'const App = () => (\r\n\t<main>\r\n\t\t<div />\r\n\t</main>\r\n)\r\n';
    expect(edit(source, '<div', { type: 'insert', elementType: 'rectangle', width: 40, height: 20, authoringRepresentation: 'inline' }).code).toBe(source
      .replace('<div />', '<div><div\r\n\t\t\t\tstyle={{\r\n\t\t\t\t\twidth: "40px",\r\n\t\t\t\t\theight: "20px",\r\n\t\t\t\t\tbackgroundColor: "#38bdf8"\r\n\t\t\t\t}}></div></div>'));
  });

  test('a copy keeps its type arguments', () => {
    expect(edit('const App = () => <main><Box<string> a="x" /></main>', '<Box', { type: 'duplicate' }).code)
      .toBe('const App = () => <main><Box<string> a="x" /><Box<string> a="x" /></main>');
  });

  test('a text edit that leaves a part of the text leaves its entities too', () => {
    const source = 'const App = () => <p>A &nbsp; B</p>';
    const ast = parseEditable(source);
    (ast.program.body[0] as any).declarations[0].init.body.children[0].value = 'A \u00a0 C';
    expect(printEdited(source, ast).code).toBe('const App = () => <p>A &nbsp; C</p>');
  });

  // Every line outside the edit has to be there again, as written: comments, tabs, line endings, and text that spans lines.
  const LINES = ['// top', 'const App = () => {', '\tconst note = `one', '  two`; // after', '\treturn (', '\t\t<main>', '\t\t\t{/* first */}', '\t\t\t<section id="a" /* tag */>',
    '\t\t\t\t{/* inside */}', '\t\t\t\t<b title={`x', ' y`}>A</b>', '\t\t\t</section>', '\t\t\t<div /* tail */>', '\t\t\t\t<i>B</i>', '\t\t\t\t<u>C</u>', '\t\t\t</div>',
    '\t\t\t<pre>', '  keep', '    this', '</pre>', '\t\t</main>', '\t) // end', '}', ''];
  test.each<[string, string, Record<string, unknown>]>([
    ['attribute', '<section', { type: 'attribute', property: 'title', value: 'T' }],
    ['retag', '<section', { type: 'retag', tagName: 'article' }],
    ['group', '<i>', { type: 'group', sources: ['App.tsx:14:5', 'App.tsx:15:5'] }],
    ['ungroup', '<div', { type: 'ungroup' }],
    ['arrange', '<section', { type: 'arrange', action: 'front' }],
    ['reorder', '<section', { type: 'reorder', parentId: 'App.tsx:6:3', siblingId: 'App.tsx:13:4', position: 'after' }],
    ['reparent', '<section', { type: 'reparent', parentId: 'App.tsx:13:4' }],
    ['duplicate', '<div', { type: 'duplicate' }],
    ['delete', '<i>', { type: 'delete' }],
    ['extract', '<div', { type: 'extract', name: 'Part' }],
  ])('%s keeps comments, tabs, line endings and texts over several lines', (_name, marker, change) => {
    const source = LINES.join('\r\n'), { code } = edit(source, marker, change);
    expect(code).not.toBe(source);
    expect(code.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    for (const kept of ['// top', '`one\r\n  two`; // after', '{/* first */}', '{/* inside */}', 'title={`x\r\n y`}', '/* tag */', '<pre>\r\n  keep\r\n    this\r\n</pre>', ') // end']) expect(code).toContain(kept);
    if (change.type !== 'ungroup') expect(code).toContain('/* tail */');
  });
});

describe('comments in code that an edit adds', () => {
  const page = (content: string) => `const App = () => (\n  <main>\n${content}  </main>\n)\n`;
  test.each([
    ['before, between and after attributes', '<b /* 1 */ id="x" /* 2 */ title="y" /* 3 */>X</b /* 4 */>', '<b /* 1 */ id="x" /* 2 */ title="y" /* 3 */>X</b /* 4 */>'],
    ['in a tag without attributes', '<b /* 1 */><hr /* 2 */ /></b>', '<b /* 1 */><hr /* 2 */ /></b>'],
    ['before and after the slash of a tag', '<b><hr / /* 1 */>< /* 2 */ / /* 3 */ b>', '<b><hr /* 1 */ /></b /* 3 */ /* 2 */>'],
    ['in the tags of a fragment', '<b>< /* 1 */>x</ /* 2 */></b>', '<b>< /* 1 */>x</ /* 2 */></b>'],
    ['before the name of a tag', '< /* 1 */ b>X</b>', '< /* 1 */ b>X</b>'],
    ['around the value of an attribute', '<b id /* 1 */ = /* 2 */ "x">X</b>', '<b id /* 1 */=/* 2 */ "x">X</b>'],
    ['to the end of a line', '<b // 1\n  id="x" // 2\n>X</b>', '<b /* 1 */ id="x" /* 2 */>X</b>'],
  ])('%s are pasted once', (_name, markup, written) => {
    expect(edit(page(''), '<main', { type: 'insert-markup', placement: 'inside', markup }).code).toBe(page(`    ${written}\n`));
  });

  test.each([
    ['before a property', "{ /* 1 */ color: 'red', /* 2 */ top: 1 }", ['/* 1 */ color: "red",', '/* 2 */ top: 1']],
    ['after the last property', "{ color: 'red', /* 1 */ }", ['color: "red" /* 1 */']],
    ['around a value', "{ color /* 1 */: /* 2 */ 'red' /* 3 */ }", ['color /* 1 */: /* 2 */ "red" /* 3 */']],
    ['on their own line, or at the end of one', "{\n      // 1\n      color: 'red', // 2\n      // 3\n      top: 1, // 4\n    }",
      ['/* 1 */ color: "red" /* 2 */,', '/* 3 */ top: 1 /* 4 */']],
  ])('%s in a style are copied once', (_name, style, lines) => {
    const element = `<p style={${style}}>A</p>`;
    expect(edit(page(`    ${element}\n`), '<p', { type: 'duplicate' }).code)
      .toBe(page(`    ${element}<p\n      style={{\n${lines.map(line => `        ${line}\n`).join('')}      }}>A</p>\n`));
  });

  test('comments on type arguments are copied once', () => {
    const element = '<Box /* 1 */ < /* 2 */ string /* 3 */, number> /* 4 */ a="x" />';
    expect(edit(page(`    ${element}\n`), '<Box', { type: 'duplicate' }).code)
      .toBe(page(`    ${element}<Box/* 1 */ < /* 2 */ string /* 3 */, number> /* 4 */ a="x" />\n`));
  });

  test.each([
    ['<p /* 1 */ />', '<p /* 1 */><b>N</b></p>'],
    ['<p / /* 1 */>', '<p/* 1 */><b>N</b></p>'],
    ['<p // 1\n/>', '<p // 1\n>\n  <b>N</b>\n</p>'],
    ['<p title="//" / >', '<p title="//"><b>N</b></p>'],
  ])('%j gets a child and keeps its comment once', (element, written) => {
    expect(edit(`const App = () => ${element}`, '<p', { type: 'insert-markup', placement: 'inside', markup: '<b>N</b>' }).code).toBe(`const App = () => ${written}`);
  });

  test('a style with nothing but a comment keeps it in the copy', () => {
    expect(edit(page('    <p style={{ /* 1 */ }}>A</p>\n'), '<p', { type: 'duplicate' }).code.match(/\/\* 1 \*\//g)).toHaveLength(2);
  });

  test('a group gets the layout of its parent without the comments on it', () => {
    const source = "const App = () => <main style={{ /* 1 */ display: /* 1 */ 'flex', color: 'red' }}><i>1</i><b>2</b></main>";
    const sources = ['<i', '<b'].map(tag => `App.tsx:1:${source.indexOf(tag) + 1}`);
    const { code } = edit(source, '<i', { type: 'group', sources });
    expect(code.match(/display/g)).toHaveLength(2);
    expect(code.match(/\/\* 1 \*\//g)).toHaveLength(2);
  });

  test('a comment that cannot be written as a block is refused', () => {
    expect(() => edit(page(''), '<main', { type: 'insert-markup', placement: 'inside', markup: '<b // a */ b\n>X</b>' })).toThrow('UNSUPPORTED_OPERATION');
  });
});

describe('writing a changed tree', () => {
  /** Change what the constant in `source` is set to, and write the tree back. */
  function rewrite(source: string, change: (value: any) => void): string {
    const ast = parseEditable(source);
    change((ast.program.body[0] as any).declarations[0].init);
    return printEdited(source, ast).code;
  }
  const attribute = (name: string, value: string) => t.jsxAttribute(t.jsxIdentifier(name), t.stringLiteral(value));
  const property = (name: string, value: string) => t.objectProperty(t.identifier(name), t.stringLiteral(value));
  const element = (...attributes: t.JSXAttribute[]) => t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier('b'), attributes, true), null, []);

  test.each([["const a = [, 'x']", 1], ["const a = ['x', , ]", 0]])('a new item next to the skipped slot in %j is refused', (source, index) => {
    expect(() => rewrite(source, a => { a.elements[index] = t.stringLiteral('z'); })).toThrow('UNSUPPORTED_OPERATION');
  });

  test('a change to the copy does not reach the tree it was made from', () => {
    const ast = parseEditable('const a = <p title={`x`} id="p">A</p>'), before = JSON.stringify(originalOf(ast));
    t.traverseFast(ast, (node: any) => {
      if (node.extra) node.extra.raw = 'changed';
      if (node.type === 'TemplateElement') node.value.raw = 'changed';
    });
    expect(JSON.stringify(originalOf(ast))).toBe(before);
  });

  test.each<[string, string, (value: any) => void, string]>([
    ['a new string gets the quotes of the code, not those of the attributes', 'const a = <p id="a" title="b" style={{ color: \'red\' }} />',
      p => p.openingElement.attributes[2].value.expression.properties.push(property('margin', '0')), 'const a = <p id="a" title="b" style={{ color: \'red\', margin: \'0\' }} />'],
    ['a replaced string keeps its quotes', 'const a = <p id=\'a\' title="b" lang="c" />',
      p => { p.openingElement.attributes[0].value = t.stringLiteral('z'); }, 'const a = <p id=\'z\' title="b" lang="c" />'],
    ['an item is removed and another one added', "const a = ['x', 'y']", a => { a.elements = [a.elements[1], t.stringLiteral('z')]; }, "const a = ['y', 'z']"],
    ['a comment before a value stays there when something new goes around the value', 'const a = <p>{/* 1 */ b}</p>',
      p => { p.children[0].expression = t.logicalExpression('&&', t.booleanLiteral(false), p.children[0].expression); }, 'const a = <p>{/* 1 */ false && b}</p>'],
    ['the first item goes after a comment', "const a = [/* 1 */ /* 2 */]", a => { a.elements = [t.stringLiteral('z')]; }, 'const a = [/* 1 */ /* 2 */ "z"]'],
    ['the first item goes on a line after a comment', 'const a = {\n  // 1\n}', a => { a.properties = [property('b', 'z')]; }, 'const a = {\n  // 1\n  b: "z"\n}'],
    ['the first item goes below a comment that ends its line', 'const a = <p>\n  <i style={{ // 1\n  }} />\n</p>',
      p => { p.children[1].openingElement.attributes[0].value.expression.properties = [property('b', 'z')]; }, 'const a = <p>\n  <i style={{ // 1\n    b: "z"\n  }} />\n</p>'],
    ['an item goes and the comment after it stays', "const a = ['x' /* 1, 2 */, 'y']", a => { a.elements.shift(); }, "const a = [/* 1, 2 */ 'y']"],
    ['an item goes and the comment after its comma stays', "const a = ['x', // 1\n  'y']", a => { a.elements.shift(); }, "const a = [// 1\n  'y']"],
    ['the last item goes and the comment before it stays', "const a = ['x', /* 1 */ 'y' /* 2 */, ]", a => { a.elements.pop(); }, "const a = ['x', /* 1 */ /* 2 */ ]"],
    ['all items are replaced and the comment between them stays', "const a = ['x', /* 1 */ 'y']", a => { a.elements = [t.stringLiteral('z')]; }, "const a = [/* 1 */ 'z']"],
    ['new items take the place of the last one', "const a = [\n  'x', // 1\n  'y', // 2\n]", a => { a.elements.splice(1, 1, t.stringLiteral('z'), t.numericLiteral(5)); }, "const a = [\n  'x', // 1\n  'z',\n  5, // 2\n]"],
    ['the last item goes with its line', "const a = [\n  'x',\n  // 1\n  'y',\n]", a => { a.elements.pop(); }, "const a = [\n  'x',\n  // 1\n]"],
    ['an attribute after another comment goes with the space before it', 'const a = <p /* 1 */ id="a" title="b" />', p => { p.openingElement.attributes.shift(); }, 'const a = <p /* 1 */ title="b" />'],
    ['an attribute after a comment to the end of the line goes', 'const a = <p // 1\n  id="a" title="b" />', p => { p.openingElement.attributes.shift(); }, 'const a = <p // 1\n   title="b" />'],
    ['a skipped slot in a pattern stays when something else changes', 'const a = () => { const [, set] = b(0), [x, , y] = c; return <p id="a" /> }',
      f => { f.body.body[1].argument.openingElement.attributes[0].value.value = 'z'; }, 'const a = () => { const [, set] = b(0), [x, , y] = c; return <p id="z" /> }'],
    ['a skipped slot in an array stays when an item after it changes', "const a = [, 'x', , 'y']", a => { a.elements[3].value = 'z'; }, "const a = [, 'x', , 'z']"],
    ['all items are replaced', "const a = ['x', 'y']", a => { a.elements = [t.stringLiteral('z')]; }, "const a = ['z']"],
    ['children change while others come and go', 'const a = <p><i>1</i><b>2</b><u>3</u></p>',
      p => { const [i, b] = p.children; b.children[0].value = '5'; p.children = [element(), i, element(), b]; }, 'const a = <p><b /><i>1</i><b /><b>5</b></p>'],
    ['children change places and change, and so does their parent', 'const a = <p id="a"><i>1</i><b>2</b></p>',
      p => { p.openingElement.attributes[0].value.value = 'z'; p.children.reverse(); p.children[0].children[0].value = '5'; }, 'const a = <p id="z"><b>5</b><i>1</i></p>'],
    ['a child that goes to the end is indented like the others', 'const a = (\n  <p>\n    <i\n      id="a"\n    />\n    <b />\n  </p>\n)',
      p => { p.children.push(...p.children.splice(1, 1)); }, 'const a = (\n  <p>\n    \n    <b />\n    <i\n      id="a"\n    /></p>\n)'],
    ['children change places around a new blank text', 'const a = <p><i>1</i><b>2</b></p>\r\n',
      p => { p.children = [p.children[1], t.jsxText('\n  '), p.children[0]]; }, 'const a = <p><b>2</b>\r\n  <i>1</i></p>\r\n'],
    ['a new line in a text is written as the file has them', 'const a = <p>x</p>\r\n', p => { p.children[0].value = 'x\n y'; }, 'const a = <p>x\r\n y</p>\r\n'],
    ['a text with an unknown entity is written as a whole', 'const a = <p>&foo; x</p>\r\n', p => { p.children[0].value = '&foo;\n y'; }, 'const a = <p>&foo;\r\n y</p>\r\n'],
    ['a copied text that changed is written with its new value', 'const a = <p><i>x</i></p>',
      p => { const copy = t.cloneNode(p.children[0]); copy.children[0].value = 'y'; p.children.push(copy); }, 'const a = <p><i>x</i><i>y</i></p>'],
    ['a new element with a long tag', 'const a = (\n    <p>\n    </p>\n)', p => p.children.push(element(attribute('className', 'x'.repeat(40)), attribute('title', 'y'.repeat(40)))),
      `const a = (\n    <p>\n    <b\n        className="${'x'.repeat(40)}"\n        title="${'y'.repeat(40)}" /></p>\n)`],
    ['a new element with a short style, in double quotes', "const a = (\n    <p id={'a'}>\n    </p>\n)",
      p => p.children.push(element(t.jsxAttribute(t.jsxIdentifier('style'), t.jsxExpressionContainer(t.objectExpression([property('color', 'red')]))))),
      "const a = (\n    <p id={'a'}>\n    <b\n        style={{\n            color: \"red\"\n        }} /></p>\n)"],
  ])('%s', (_name, source, change, expected) => expect(rewrite(source, change)).toBe(expected));

  test.each<[string, string, (value: any) => void, string]>([
    ['two changes at one place', 'const a = { b }', a => { a.properties[0].key = t.identifier('c'); a.properties[0].value = t.identifier('d'); }, 'UNSUPPORTED_OPERATION'],
    ['a template literal that reads back as another value', 'const a = `x`', a => { a.quasis[0].value = { raw: 'y', cooked: 'z' }; }, 'INVALID_OUTPUT'],
  ])('%s is refused', (_name, source, change, code) => expect(() => rewrite(source, change)).toThrow(code));
});
