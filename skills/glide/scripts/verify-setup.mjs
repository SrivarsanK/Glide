#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';

const projectRoot = process.cwd();
const pkgJsonPath = path.join(projectRoot, 'package.json');

console.log(`[Glide Setup Verifier] Checking project at: ${projectRoot}`);

if (!fs.existsSync(pkgJsonPath)) {
  console.error('❌ No package.json found. Run inside a frontend project root.');
  process.exit(1);
}

// Check Node.js version (>= 22.22.0)
const nodeVersion = process.versions.node;
const [major = 0, minor = 0] = nodeVersion.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 22)) {
  console.warn(`⚠️ Node.js ${nodeVersion} detected. Glide requires Node.js >= 22.22.0.`);
} else {
  console.log(`✅ Node.js ${nodeVersion} meets >= 22.22.0`);
}

const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };

const isNext = Boolean(deps['next']);
const isAstro = Boolean(deps['astro']);

// Check framework / bundler
if (isNext) {
  console.log('✅ Next.js detected:', deps['next']);
  console.log('ℹ️ Next.js uses plugin-free attach mode: run npx @srivarsank/glide 3000');
} else if (isAstro) {
  console.log('✅ Astro detected:', deps['astro']);
} else if (deps['vite']) {
  console.log('✅ Vite detected:', deps['vite']);
} else {
  console.warn('⚠️ Vite not found in package.json. Glide is optimized for Vite projects.');
}

// Check Glide
if (deps['@srivarsank/glide']) {
  console.log('✅ @srivarsank/glide detected:', deps['@srivarsank/glide']);
} else {
  console.log('ℹ️ @srivarsank/glide not yet in package.json. (Can also run via npx @srivarsank/glide)');
}

// Check Vite / Astro config for plugin (not needed for Next.js plugin-free attach mode)
if (!isNext) {
  const configCandidates = [
    'vite.config.ts',
    'vite.config.js',
    'vite.config.mjs',
    'vite.config.mts',
    'vite.config.cts',
    'astro.config.mjs',
    'astro.config.ts',
    'astro.config.mts',
  ];

  let pluginFound = false;
  for (const cand of configCandidates) {
    const p = path.join(projectRoot, cand);
    if (fs.existsSync(p)) {
      const content = fs.readFileSync(p, 'utf-8');
      if (content.includes('glideSourceStamping')) {
        console.log(`✅ glideSourceStamping plugin configured in ${cand}`);
        pluginFound = true;
      } else {
        console.warn(`⚠️ ${cand} found, but glideSourceStamping plugin is not yet registered.`);
      }
    }
  }

  if (!pluginFound) {
    console.log('💡 To configure, add to your vite.config.ts:');
    console.log('   import { glideSourceStamping } from \'@srivarsank/glide/vite-plugin\';');
    console.log('   plugins: [..., glideSourceStamping()]');
  }
}

// Check .gitignore for glide-components.json
const gitignorePath = path.join(projectRoot, '.gitignore');
if (fs.existsSync(gitignorePath)) {
  const gitignore = fs.readFileSync(gitignorePath, 'utf-8');
  if (gitignore.includes('glide-components.json')) {
    console.log('✅ glide-components.json is ignored in .gitignore');
  } else {
    console.log('💡 Tip: add glide-components.json to .gitignore to avoid committing generated component metadata.');
  }
}

// Check skills
const skillFolders = ['.agents', '.claude'].filter(dir => fs.existsSync(path.join(projectRoot, dir, 'skills', 'glide', 'SKILL.md')));
if (skillFolders.length) {
  console.log('✅ Glide skills installed in: ' + skillFolders.map(dir => dir + '/skills/').join(', '));
} else {
  console.log('💡 AI skills not installed. Run: npx @srivarsank/glide install-skills');
}

console.log('[Glide Setup Verifier] Check complete.');
