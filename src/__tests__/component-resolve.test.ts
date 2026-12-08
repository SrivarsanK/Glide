import { describe, expect, test, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { resolveComponentDefinition } from '../../packages/core/src/resolve.js';

describe('Component Definition Resolver', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glide-resolve-test-'));
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  test('should resolve local function component in the same file', () => {
    const code = `
      import React from 'react';

      function Header() {
        return <header>Glide</header>;
      }

      export function App() {
        return (
          <div>
            <Header />
          </div>
        );
      }
    `;

    const filepath = path.join(tmpDir, 'App.tsx');
    fs.writeFileSync(filepath, code, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: code,
      filepath,
      componentName: 'Header',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.componentName).toBe('Header');
    expect(result?.file).toBe(path.resolve(filepath));
    expect(result?.line).toBe(4);
    expect(result?.isLocal).toBe(true);
    expect(result?.exportType).toBe('local');
  });

  test('should resolve local const arrow function component in the same file', () => {
    const code = `
      import React from 'react';

      const Badge = ({ text }) => <span>{text}</span>;

      export function App() {
        return <Badge text="New" />;
      }
    `;

    const filepath = path.join(tmpDir, 'App.tsx');
    fs.writeFileSync(filepath, code, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: code,
      filepath,
      componentName: 'Badge',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.line).toBe(4);
    expect(result?.isLocal).toBe(true);
  });

  test('should resolve member expression component (Card.Title) to Card definition', () => {
    const code = `
      const Card = {
        Title: () => <h1>Title</h1>
      };

      export function App() {
        return <Card.Title />;
      }
    `;

    const filepath = path.join(tmpDir, 'App.tsx');
    fs.writeFileSync(filepath, code, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: code,
      filepath,
      componentName: 'Card.Title',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.componentName).toBe('Card.Title');
    expect(result?.line).toBe(2);
    expect(result?.isLocal).toBe(true);
  });

  test('should resolve imported default component to separate file', () => {
    const buttonCode = `
      import React from 'react';

      export default function Button({ children }) {
        return <button>{children}</button>;
      }
    `;

    const appCode = `
      import React from 'react';
      import Button from './Button';

      export function App() {
        return <Button>Click me</Button>;
      }
    `;

    const buttonPath = path.join(tmpDir, 'Button.tsx');
    const appPath = path.join(tmpDir, 'App.tsx');

    fs.writeFileSync(buttonPath, buttonCode, 'utf-8');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: appCode,
      filepath: appPath,
      componentName: 'Button',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.componentName).toBe('Button');
    expect(result?.file).toBe(path.resolve(buttonPath));
    expect(result?.line).toBe(4);
    expect(result?.isLocal).toBe(false);
    expect(result?.exportType).toBe('default');
  });

  test('should resolve imported named component to exact export line', () => {
    const uiCode = `
      import React from 'react';

      export function Avatar() {
        return <img src="avatar.png" />;
      }

      export function Chip() {
        return <span>Chip</span>;
      }
    `;

    const appCode = `
      import React from 'react';
      import { Chip } from './ui';

      export function App() {
        return <Chip />;
      }
    `;

    const uiPath = path.join(tmpDir, 'ui.tsx');
    const appPath = path.join(tmpDir, 'App.tsx');

    fs.writeFileSync(uiPath, uiCode, 'utf-8');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: appCode,
      filepath: appPath,
      componentName: 'Chip',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.componentName).toBe('Chip');
    expect(result?.file).toBe(path.resolve(uiPath));
    expect(result?.line).toBe(8);
    expect(result?.isLocal).toBe(false);
    expect(result?.exportType).toBe('named');
  });

  test('should resolve aliased import (@/components/Banner)', () => {
    const srcDir = path.join(tmpDir, 'src', 'components');
    fs.mkdirSync(srcDir, { recursive: true });

    const bannerCode = `
      export default function Banner() {
        return <div>Banner</div>;
      }
    `;
    const bannerPath = path.join(srcDir, 'Banner.tsx');
    fs.writeFileSync(bannerPath, bannerCode, 'utf-8');

    const appCode = `
      import Banner from '@/components/Banner';

      export function App() {
        return <Banner />;
      }
    `;
    const appPath = path.join(tmpDir, 'src', 'App.tsx');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: appCode,
      filepath: appPath,
      componentName: 'Banner',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.file).toBe(path.resolve(bannerPath));
    expect(result?.line).toBe(2);
  });

  test('should resolve imported Vue SFC component', () => {
    const vueCode = `<template><button>Vue Button</button></template>`;
    const vuePath = path.join(tmpDir, 'VueBtn.vue');
    fs.writeFileSync(vuePath, vueCode, 'utf-8');

    const appCode = `
      import VueBtn from './VueBtn.vue';
      export function App() { return <VueBtn />; }
    `;
    const appPath = path.join(tmpDir, 'App.tsx');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: appCode,
      filepath: appPath,
      componentName: 'VueBtn',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.file).toBe(path.resolve(vuePath));
    expect(result?.line).toBe(1);
    expect(result?.exportType).toBe('sfc');
  });

  test('should fallback to glide-components.json when import is missing', () => {
    const cardPath = path.join(tmpDir, 'Card.tsx');
    fs.writeFileSync(cardPath, `export function Card() { return <div>Card</div>; }`, 'utf-8');

    const registry = {
      projectRoot: tmpDir,
      generatedAt: new Date().toISOString(),
      framework: 'react',
      buckets: [
        {
          name: 'Card',
          file: cardPath,
          exportType: 'named',
          line: 1,
          column: 0,
          elements: [],
          cssFiles: []
        }
      ]
    };

    fs.writeFileSync(path.join(tmpDir, 'glide-components.json'), JSON.stringify(registry), 'utf-8');

    const appCode = `
      export function App() {
        return <Card />;
      }
    `;
    const appPath = path.join(tmpDir, 'App.tsx');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: appCode,
      filepath: appPath,
      componentName: 'Card',
      projectRoot: tmpDir
    });

    expect(result).not.toBeNull();
    expect(result?.file).toBe(path.resolve(cardPath));
    expect(result?.componentName).toBe('Card');
  });

  test('should return null when component cannot be resolved', () => {
    const appCode = `
      export function App() {
        return <NonExistentComponent />;
      }
    `;
    const appPath = path.join(tmpDir, 'App.tsx');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const result = resolveComponentDefinition({
      sourceCode: appCode,
      filepath: appPath,
      componentName: 'NonExistentComponent',
      projectRoot: tmpDir
    });

    expect(result).toBeNull();
  });

  test('resolves TypeScript ESM .js/.jsx import specifiers to .tsx/.ts source files', () => {
    const buttonPath = path.join(tmpDir, 'Button.tsx');
    fs.writeFileSync(buttonPath, 'export function Button() { return <button>Hi</button>; }\n', 'utf-8');
    const utilPath = path.join(tmpDir, 'Icon.ts');
    fs.writeFileSync(utilPath, 'export const Icon = () => null;\n', 'utf-8');
    const appPath = path.join(tmpDir, 'App.tsx');
    const appCode = `
      import { Button } from './Button.js';
      import { Icon } from './Icon.js';
      export function App() { return <div><Button /><Icon /></div>; }
    `;
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const btn = resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Button', projectRoot: tmpDir });
    expect(btn).toMatchObject({ file: path.resolve(buttonPath), isLocal: false, exportType: 'named', line: 1 });
    const icon = resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Icon', projectRoot: tmpDir });
    expect(icon).toMatchObject({ file: path.resolve(utilPath), isLocal: false, exportType: 'named', line: 1 });
  });

  test('ignores inner-scope variable shadowing when resolving imported components', () => {
    const buttonPath = path.join(tmpDir, 'Button.tsx');
    fs.writeFileSync(buttonPath, 'export default function Button() { return <button>Real</button>; }\n', 'utf-8');
    const appPath = path.join(tmpDir, 'App.tsx');
    const appCode = `
      import Button from './Button';
      function unrelatedHelper() {
        const Button = 'shadowed local';
        return Button;
      }
      export function App() {
        return <Button />;
      }
    `;
    fs.writeFileSync(appPath, appCode, 'utf-8');

    const res = resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Button', projectRoot: tmpDir });
    expect(res).toMatchObject({ file: path.resolve(buttonPath), isLocal: false, exportType: 'default', line: 1 });
  });

  test('follows named, aliased, default-reexport, multi-hop, circular, and wildcard barrels', () => {
    const uiDir = path.join(tmpDir, 'src', 'ui');
    const compDir = path.join(tmpDir, 'src', 'components');
    fs.mkdirSync(uiDir, { recursive: true });
    fs.mkdirSync(compDir, { recursive: true });

    const alphaPath = path.join(uiDir, 'Alpha.tsx');
    fs.writeFileSync(alphaPath, 'export function Alpha() { return <div>Alpha</div>; }\n', 'utf-8');

    const buttonPath = path.join(uiDir, 'Button.tsx');
    fs.writeFileSync(
      buttonPath,
      [
        'export default function PrimaryButton() { return <button>Default</button>; }',
        'export function PrimaryBtn() { return <button>Named</button>; }',
        'export class ClassBtn { render() { return <button>Class</button>; } }',
      ].join('\n'),
      'utf-8',
    );

    const uiIndex = path.join(uiDir, 'index.ts');
    fs.writeFileSync(
      uiIndex,
      [
        "export * from './Alpha';",
        "export * from './Button';",
        "export { PrimaryBtn as Button } from './Button';",
        "export { default as DefaultBtn } from './Button';",
        "import DefBtn from './Button';",
        'export { DefBtn as LocalImportDefault };',
      ].join('\n'),
      'utf-8',
    );

    const compIndex = path.join(compDir, 'index.ts');
    fs.writeFileSync(
      compIndex,
      [
        "export { Button, ClassBtn, DefaultBtn, LocalImportDefault } from '../ui';",
        "export { DefaultBtn as default } from '../ui';",
      ].join('\n'),
      'utf-8',
    );

    // Circular barrel files must terminate cleanly.
    const circA = path.join(tmpDir, 'src', 'circA.ts');
    const circB = path.join(tmpDir, 'src', 'circB.ts');
    fs.writeFileSync(circA, "export * from './circB';\n", 'utf-8');
    fs.writeFileSync(circB, "export * from './circA';\n", 'utf-8');

    const appPath = path.join(tmpDir, 'src', 'App.tsx');
    const appCode = [
      "import MainBtn, { Button, ClassBtn, DefaultBtn, LocalImportDefault } from './components';",
      "import { Missing } from './circA';",
      'export function App() {',
      '  return <div><MainBtn /><Button /><ClassBtn /><DefaultBtn /><LocalImportDefault /><Missing /></div>;',
      '}',
    ].join('\n');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Button', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(buttonPath), line: 2, column: 8, exportType: 'named', isLocal: false });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'ClassBtn', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(buttonPath), line: 3, column: 8, exportType: 'named', isLocal: false });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'DefaultBtn', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(buttonPath), line: 1, column: 16, exportType: 'default', isLocal: false });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'MainBtn', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(buttonPath), line: 1, column: 16, exportType: 'default', isLocal: false });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'LocalImportDefault', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(buttonPath), line: 1, column: 16, exportType: 'default', isLocal: false });

    // Wildcard export * resolves second module when first module doesn't export symbol.
    const wildPath = path.join(tmpDir, 'src', 'WildApp.tsx');
    const wildCode = "import { Alpha, PrimaryBtn } from './ui';\nexport function WildApp() { return <><Alpha /><PrimaryBtn /></>; }\n";
    expect(resolveComponentDefinition({ sourceCode: wildCode, filepath: wildPath, componentName: 'PrimaryBtn', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(buttonPath), line: 2, column: 8, exportType: 'named' });

    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Missing', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(circA), line: 1, column: 1 });
  });

  test('reads tsconfig.json extends, references, baseUrl, JSONC comments/trailing commas, and specificity-ordered paths', () => {
    const uiDir = path.join(tmpDir, 'packages', 'ui');
    const hashDir = path.join(tmpDir, 'src', 'comp');
    fs.mkdirSync(uiDir, { recursive: true });
    fs.mkdirSync(hashDir, { recursive: true });

    fs.writeFileSync(path.join(uiDir, 'ExactCard.tsx'), 'export function ExactCard() { return <div />; }\n', 'utf-8');
    fs.writeFileSync(path.join(uiDir, 'Pill.tsx'), 'export function Pill() { return <span />; }\n', 'utf-8');
    fs.writeFileSync(path.join(hashDir, 'Header.tsx'), 'export function Header() { return <header />; }\n', 'utf-8');

    // Root tsconfig delegates via Vite-style project references
    fs.writeFileSync(
      path.join(tmpDir, 'tsconfig.json'),
      [
        '{',
        '  // Root project refs',
        '  "files": [],',
        '  "references": [{ "path": "./tsconfig.app.json" },],',
        '}',
      ].join('\n'),
      'utf-8',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'tsconfig.base.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: './src',
          paths: {
            '#components/*': ['comp/*'],
          },
        },
      }),
      'utf-8',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'tsconfig.app.json'),
      [
        '{',
        '  "extends": "./tsconfig.base.json",',
        '  /* override paths below */',
        '  "compilerOptions": {',
        '    "baseUrl": ".",',
        '    "paths": {',
        '      "@ui/card": ["packages/ui/ExactCard.tsx",],',
        '      "@ui/*": ["packages/ui/*",],',
        '      "#components/*": ["src/comp/*",],',
        '    },',
        '  },',
        '}',
      ].join('\n'),
      'utf-8',
    );

    const appPath = path.join(tmpDir, 'src', 'App.tsx');
    const appCode = [
      "import { ExactCard } from '@ui/card';",
      "import { Pill } from '@ui/Pill';",
      "import { Header } from '#components/Header';",
      'export function App() { return <><ExactCard /><Pill /><Header /></>; }',
    ].join('\n');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'ExactCard', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(uiDir, 'ExactCard.tsx'), line: 1, column: 8 });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Pill', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(uiDir, 'Pill.tsx'), line: 1, column: 8 });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Header', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(hashDir, 'Header.tsx'), line: 1, column: 8 });
  });

  test('returns 1-based columns across local declarations, exports, SFCs, and registry fallbacks', () => {
    const vuePath = path.join(tmpDir, 'Badge.vue');
    fs.writeFileSync(vuePath, '<template><span>Hi</span></template>\n', 'utf-8');
    const cardPath = path.join(tmpDir, 'Card.tsx');
    fs.writeFileSync(cardPath, 'export function Card() { return <div />; }\n', 'utf-8');
    fs.writeFileSync(
      path.join(tmpDir, 'glide-components.json'),
      JSON.stringify({
        projectRoot: tmpDir,
        buckets: [{ name: 'Card', file: cardPath, exportType: 'named', line: 1, column: 0, elements: [], cssFiles: [] }],
      }),
      'utf-8',
    );

    const appPath = path.join(tmpDir, 'App.tsx');
    const appCode = [
      "import Badge from './Badge.vue';",
      '  function LocalBox() { return <div />; }',
      'export function App() { return <><LocalBox /><Badge /><Card /></>; }',
    ].join('\n');
    fs.writeFileSync(appPath, appCode, 'utf-8');

    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'LocalBox', projectRoot: tmpDir }))
      .toMatchObject({ line: 2, column: 3, isLocal: true, exportType: 'local' });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Badge', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(vuePath), line: 1, column: 1, exportType: 'sfc' });
    expect(resolveComponentDefinition({ sourceCode: appCode, filepath: appPath, componentName: 'Card', projectRoot: tmpDir }))
      .toMatchObject({ file: path.resolve(cardPath), line: 1, column: 1, exportType: 'named' });
  });
});
