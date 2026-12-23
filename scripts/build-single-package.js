import { build } from 'esbuild';
import { spawn } from 'child_process';
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const distDir = path.join(projectRoot, 'dist');

// Clean dist directory
if (fs.existsSync(distDir)) {
  fs.rmSync(distDir, { recursive: true, force: true });
}
fs.mkdirSync(distDir, { recursive: true });

const externals = [
  '@babel/core',
  '@babel/generator',
  '@babel/parser',
  '@babel/traverse',
  '@babel/types',

  '@vue/compiler-sfc',
  'chokidar',
  'html-dom-parser',
  'recast',
  'svelte',
  'ws',
  'postcss',
  'vite',
  'fs',
  'path',
  'http',
  'child_process',
  'events',
  'util',
  'url',
  'module',
  'os'
];

const esmBanner = `
import { createRequire as __createRequire } from 'module';
import { fileURLToPath as __fileURLToPath } from 'url';
import { dirname as __dirnameFunc } from 'path';
const require = __createRequire(import.meta.url);
const __filename = __fileURLToPath(import.meta.url);
const __dirname = __dirnameFunc(__filename);
`;

// ── Pre-build all internal packages (dependency order) ───────────────────────
// esbuild bundles @srivarsank/* from packages/*/dist/
// Those dist/ dirs must exist before esbuild runs, so compile all packages with tsc first.
// A level only imports packages from earlier levels (checked against the source imports,
// which list more than the package.json files do), so each level compiles in parallel.

const buildLevels = [
  ['core', 'babel-plugin'],
  ['ast-writer', 'adapters/vue', 'adapters/svelte', 'adapters/astro', 'overlay'],
  ['server'],
  ['vite-plugin', 'cli'],
];
const internalPackages = buildLevels.flat();

const require = createRequire(import.meta.url);
const tsPkgPath = require.resolve('typescript/package.json');
const tsPkg = JSON.parse(fs.readFileSync(tsPkgPath, 'utf8'));
const tscBin = path.resolve(path.dirname(tsPkgPath), tsPkg.bin.tsc);

// Runs a Node CLI directly: npx adds about a second to every call on Windows.
function runNode(bin, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd, stdio: 'inherit', windowsHide: true });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${path.basename(bin)} ${args.join(' ')} exited with ${code}`)));
  });
}

// ── Resolve @srivarsank/* from this checkout ─────────────────────────────────
// Through node_modules, a git worktree (which has none of its own) would reach the
// main checkout's links and silently build main's packages. So esbuild gets an alias
// and TypeScript a paths mapping, both pointing at this checkout's packages/*.

const workspacePackages = new Map(internalPackages.map(pkg => {
  const pkgDir = path.join(projectRoot, 'packages', pkg);
  const manifest = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  return [manifest.name, { pkg, pkgDir, main: path.join(pkgDir, manifest.main), types: path.join(pkgDir, manifest.types) }];
}));

// An alias, unlike a path returned by a plugin, still reads each package.json "type".
const workspaceAlias = Object.fromEntries([...workspacePackages].map(([name, pkg]) => [name, pkg.main]));

// Plugins see imports before the alias does: let known names through, refuse the rest.
const workspaceGuardPlugin = {
  name: 'workspace-guard',
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^@srivarsank\// }, args => {
      if (workspacePackages.has(args.path)) return undefined;
      return { errors: [{ text: `${args.path} is not in internalPackages, so it cannot be bundled from this checkout` }] };
    });
  },
};

// tsc reads a generated tsconfig beside the real one, so the
// rest of it (relative paths, @types lookup) resolves exactly as before.
const workspacePaths = Object.fromEntries([...workspacePackages].map(([name, pkg]) => [name, [pkg.types]]));
const workspaceTsconfigs = new Set();

function workspaceTsconfig(projectDir) {
  const file = path.join(projectDir, 'tsconfig.workspace.json');
  fs.writeFileSync(file, JSON.stringify({ extends: './tsconfig.json', compilerOptions: { paths: workspacePaths } }, null, 2));
  workspaceTsconfigs.add(file);
  return file;
}

async function runBuild() {
  for (const level of buildLevels) {
    await Promise.all(level.map(pkg => {
      const pkgDir = path.join(projectRoot, 'packages', pkg);
      if (!fs.existsSync(path.join(pkgDir, 'tsconfig.json'))) {
        console.log(`Skipping ${pkg} (no tsconfig.json)`);
        return;
      }
      console.log(`Building packages/${pkg} with tsc...`);
      // tsc does not remove output for deleted source files.
      fs.rmSync(path.join(pkgDir, 'dist'), { recursive: true, force: true });
      return runNode(tscBin, ['-p', workspaceTsconfig(pkgDir)], pkgDir);
    }));
  }

  console.log('Bundling editor browser script with esbuild...');
  const { getEditorScript } = await import(pathToFileURL(path.join(projectRoot, 'packages/overlay/dist/editor-bundle.js')).href);
  const prebundledEditorScript = getEditorScript();
  const editorBundlePlugin = {
    name: 'prebundled-editor-script',
    setup(pluginBuild) {
      pluginBuild.onLoad({ filter: /packages[\\/]overlay[\\/]dist[\\/]editor-bundle\.js$/ }, () => ({
        contents: `export function getEditorScript() { return ${JSON.stringify(prebundledEditorScript)}; }\n`,
        loader: 'js',
      }));
    },
  };

  console.log('Bundling ESM Javascript files with esbuild...');

  // 1. Library entry point
  await build({
    entryPoints: [path.join(projectRoot, 'src/index.ts')],
    outfile: path.join(distDir, 'index.js'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: {
      js: esmBanner,
    },
    external: externals,
    alias: workspaceAlias,
    plugins: [workspaceGuardPlugin, editorBundlePlugin],
  });

  // 2. CLI entry point
  await build({
    entryPoints: [path.join(projectRoot, 'packages/cli/src/index.ts')],
    outfile: path.join(distDir, 'cli.js'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: {
      js: esmBanner,
    },
    external: externals,
    alias: workspaceAlias,
    plugins: [workspaceGuardPlugin, editorBundlePlugin],
  });

  // Strip shebang from the bundled code and prepend a single shebang at the top
  const cliPath = path.join(distDir, 'cli.js');
  let cliContent = fs.readFileSync(cliPath, 'utf8');
  cliContent = cliContent.split('\n').filter(line => !line.trim().startsWith('#!/usr/bin/env node')).join('\n');
  fs.writeFileSync(cliPath, `#!/usr/bin/env node\n${cliContent}`, 'utf8');

  // 3. Vite plugin entry point
  await build({
    entryPoints: [path.join(projectRoot, 'packages/vite-plugin/src/index.ts')],
    outfile: path.join(distDir, 'vite-plugin.js'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: {
      js: esmBanner,
    },
    external: externals,
    alias: workspaceAlias,
    plugins: [workspaceGuardPlugin, editorBundlePlugin],
  });

  // 4. Babel plugin entry point
  await build({
    entryPoints: [path.join(projectRoot, 'packages/babel-plugin/src/index.ts')],
    outfile: path.join(distDir, 'babel-plugin.js'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: {
      js: esmBanner,
    },
    external: externals,
    alias: workspaceAlias,
    plugins: [workspaceGuardPlugin],
  });

  // Emit published typings directly from TypeScript (tsgo): copy the already-compiled
  // workspace declarations into dist/types/ and rewrite internal @srivarsank/* specifiers
  // to relative paths so published .d.ts files are self-contained without a second bundler pass.
  console.log('Emitting published typings with tsc...');
  await runNode(tscBin, ['-p', workspaceTsconfig(projectRoot), '--emitDeclarationOnly', '--declarationMap', 'false'], projectRoot);

  const distTypesDir = path.join(distDir, 'types');
  const publishedTypeTargets = new Map();
  function copyDeclarations(srcDir, destDir) {
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const srcPath = path.join(srcDir, entry.name);
      const destPath = path.join(destDir, entry.name);
      if (entry.isDirectory()) {
        copyDeclarations(srcPath, destPath);
      } else if (entry.name.endsWith('.d.ts')) {
        fs.mkdirSync(destDir, { recursive: true });
        const stripped = fs.readFileSync(srcPath, 'utf8').replace(/^\/\/# sourceMappingURL=.*(?:\r?\n)?/m, '');
        fs.writeFileSync(destPath, stripped, 'utf8');
      }
    }
  }
  for (const [name, info] of workspacePackages) {
    const destPkgDir = path.join(distTypesDir, info.pkg);
    copyDeclarations(path.join(info.pkgDir, 'dist'), destPkgDir);
    publishedTypeTargets.set(name, path.join(destPkgDir, 'index.js'));
  }

  fs.writeFileSync(path.join(distDir, 'vite-plugin.d.ts'), "export * from './types/vite-plugin/index.js';\n", 'utf8');
  fs.writeFileSync(path.join(distDir, 'babel-plugin.d.ts'), "export { default } from './types/babel-plugin/index.js';\n", 'utf8');
  fs.writeFileSync(path.join(distDir, 'cli.d.ts'), "export * from './types/cli/index.js';\n", 'utf8');

  function collectDtsFiles(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) collectDtsFiles(full, out);
      else if (entry.name.endsWith('.d.ts')) out.push(full);
    }
    return out;
  }

  const internalSpecifier = /((?:\bfrom\s+|\bimport\s*\(\s*))(['"])(@srivarsank\/[^'"]+)\2/g;
  for (const dtsFile of collectDtsFiles(distDir)) {
    const fileDir = path.dirname(dtsFile);
    const original = fs.readFileSync(dtsFile, 'utf8');
    const rewritten = original.replace(internalSpecifier, (match, prefix, quote, pkgName) => {
      const target = publishedTypeTargets.get(pkgName);
      if (!target) {
        throw new Error(`Unmapped internal package specifier ${pkgName} in ${path.relative(projectRoot, dtsFile)}`);
      }
      let rel = path.relative(fileDir, target).split(path.sep).join('/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      return `${prefix}${quote}${rel}${quote}`;
    });
    if (rewritten !== original) fs.writeFileSync(dtsFile, rewritten, 'utf8');
    if (/(?:\bfrom\s+|\bimport\s*\(\s*)['"]@srivarsank\//.test(rewritten)) {
      throw new Error(`Unresolved @srivarsank/ specifier remained in ${path.relative(projectRoot, dtsFile)}`);
    }
  }

  // 5. Package runtime skills, bundled editor assets (brandkit fonts, Lucide UMD, Inter subset), and synchronize .agents/skills/
  const serverAssetsDir = path.join(projectRoot, 'packages/server/assets');
  const distAssetsDir = path.join(distDir, 'assets');
  const distFontsDir = path.join(distAssetsDir, 'fonts');
  fs.mkdirSync(distFontsDir, { recursive: true });
  if (fs.existsSync(serverAssetsDir)) {
    fs.cpSync(serverAssetsDir, distAssetsDir, { recursive: true });
  }
  fs.copyFileSync(require.resolve('lucide/dist/umd/lucide.min.js'), path.join(distAssetsDir, 'lucide.js'));
  fs.copyFileSync(require.resolve('lucide/LICENSE'), path.join(distAssetsDir, 'LICENSE-lucide.txt'));
  for (const weight of [300, 400, 500, 600, 700]) {
    fs.copyFileSync(
      require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff2`),
      path.join(distFontsDir, `inter-${weight}.woff2`),
    );
  }
  fs.copyFileSync(require.resolve('@fontsource/inter/LICENSE'), path.join(distFontsDir, 'LICENSE-inter.txt'));
  console.log('Copied editor assets (brandkit fonts, lucide.js, Inter latin subset, and licenses) to dist/assets/');

  console.log('Packaging AI agent skills...');
  const skillsSrcDir = path.join(projectRoot, 'skills');
  const distSkillsDir = path.join(distDir, 'skills');
  const agentSkillsDir = path.join(projectRoot, '.agents', 'skills');

  if (fs.existsSync(skillsSrcDir)) {
    const excludeEvals = src => path.basename(src) !== 'evals';
    fs.cpSync(skillsSrcDir, distSkillsDir, { recursive: true, filter: excludeEvals });
    console.log('Copied skills to dist/skills/');

    // Keep workspace .agents/skills in sync without removing local-only files.
    for (const skill of ['glide', 'glide-component-segregator', 'glide-setup']) {
      const src = path.join(skillsSrcDir, skill);
      const dst = path.join(agentSkillsDir, skill);
      if (fs.existsSync(src)) {
        fs.mkdirSync(dst, { recursive: true });
        fs.cpSync(src, dst, { recursive: true, filter: excludeEvals });
      }
    }
    console.log('Synchronized skills to .agents/skills/');
  }

  console.log('Build completed successfully!');
}

runBuild()
  .finally(() => {
    for (const file of workspaceTsconfigs) fs.rmSync(file, { force: true });
  })
  .catch(err => {
    console.error('Build failed:', err);
    process.exit(1);
  });
