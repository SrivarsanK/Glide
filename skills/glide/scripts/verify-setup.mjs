#!/usr/bin/env node
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_NODE = [22, 22, 0];
const REGISTRY_FILE = 'glide-components.json';
const CONFIG_CANDIDATES = [
  'vite.config.ts',
  'vite.config.js',
  'vite.config.mjs',
  'vite.config.mts',
  'vite.config.cts',
  'astro.config.mjs',
  'astro.config.ts',
  'astro.config.mts',
];

export function isSupportedNodeVersion(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(version ?? '').trim());
  if (!match) return false;
  const parsed = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (let i = 0; i < MIN_NODE.length; i++) {
    if (parsed[i] !== MIN_NODE[i]) return parsed[i] > MIN_NODE[i];
  }
  return !match[4];
}

function parseGlobTokens(pattern) {
  const tokens = [];
  let hasUnclosedBracket = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') {
      if (tokens[tokens.length - 1]?.kind !== 'star') tokens.push({ kind: 'star' });
    } else if (ch === '?') {
      tokens.push({ kind: 'any' });
    } else if (ch === '\\') {
      tokens.push({ kind: 'lit', ch: i + 1 < pattern.length ? pattern[++i] : '\\' });
    } else if (ch === '[' && !hasUnclosedBracket) {
      let j = i + 1;
      let negate = false;
      if (j < pattern.length && (pattern[j] === '!' || pattern[j] === '^')) {
        negate = true;
        j++;
      }
      const ranges = [];
      const start = j;
      let closed = false;
      while (j < pattern.length) {
        if (pattern[j] === ']' && j > start) {
          closed = true;
          break;
        }
        const lo = pattern[j] === '\\' && j + 1 < pattern.length ? pattern[++j] : pattern[j];
        if (j + 2 < pattern.length && pattern[j + 1] === '-' && pattern[j + 2] !== ']') {
          j += 2;
          const hi = pattern[j] === '\\' && j + 1 < pattern.length ? pattern[++j] : pattern[j];
          ranges.push([lo, hi]);
        } else {
          ranges.push([lo, lo]);
        }
        j++;
      }
      if (closed) {
        tokens.push({ kind: 'class', negate, ranges });
        i = j;
      } else {
        hasUnclosedBracket = true;
        tokens.push({ kind: 'lit', ch: '[' });
      }
    } else {
      tokens.push({ kind: 'lit', ch });
    }
  }
  return tokens;
}

function tokenMatchesChar(tok, ch) {
  if (tok.kind === 'any') return true;
  if (tok.kind === 'lit') return tok.ch === ch;
  if (tok.kind === 'class') {
    const inRange = tok.ranges.some(([lo, hi]) => ch >= lo && ch <= hi);
    return tok.negate ? !inRange : inRange;
  }
  return false;
}

function globMatch(pattern, text) {
  const tokens = parseGlobTokens(pattern);
  let p = 0;
  let t = 0;
  let star = -1;
  let match = 0;
  while (t < text.length) {
    if (p < tokens.length && tokens[p].kind !== 'star' && tokenMatchesChar(tokens[p], text[t])) {
      p++;
      t++;
    } else if (p < tokens.length && tokens[p].kind === 'star') {
      star = p++;
      match = t;
    } else if (star !== -1) {
      p = star + 1;
      t = ++match;
    } else {
      return false;
    }
  }
  while (p < tokens.length && tokens[p].kind === 'star') p++;
  return p === tokens.length;
}

function stripJsCommentsAndStrings(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ' ';
      i++;
      while (i < source.length) {
        if (source[i] === '\\' && i + 1 < source.length) {
          i += 2;
        } else if (source[i] === quote) {
          i++;
          break;
        } else {
          i++;
        }
      }
    } else if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i++;
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
    } else {
      out += source[i++];
    }
  }
  return out;
}

function extractBalanced(text, openIndex, openCh, closeCh) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    if (text[i] === openCh) depth++;
    else if (text[i] === closeCh) {
      depth--;
      if (depth === 0) return text.slice(openIndex + 1, i);
    }
  }
  return null;
}

function hasCallInPluginsArray(scopeText) {
  const re = /\bplugins\s*:\s*\[/g;
  let match;
  while ((match = re.exec(scopeText)) !== null) {
    const body = extractBalanced(scopeText, match.index + match[0].length - 1, '[', ']');
    if (body && /\bglideSourceStamping\s*\(/.test(body)) return true;
  }
  return false;
}

function hasGlidePluginRegistration(configContent, isAstroConfig = false) {
  const cleaned = stripJsCommentsAndStrings(String(configContent ?? ''));
  if (!isAstroConfig) return hasCallInPluginsArray(cleaned);
  const viteRe = /\bvite\s*:\s*\{/g;
  let match;
  while ((match = viteRe.exec(cleaned)) !== null) {
    const body = extractBalanced(cleaned, match.index + match[0].length - 1, '{', '}');
    if (body && hasCallInPluginsArray(body)) return true;
  }
  return false;
}

function stripTrailingUnescapedSpaces(rawLine) {
  let end = rawLine.length;
  while (end > 0 && rawLine[end - 1] === ' ') end--;
  if (end === rawLine.length) return rawLine;
  let backslashes = 0;
  for (let i = end - 1; i >= 0 && rawLine[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 1 ? rawLine.slice(0, end + 1) : rawLine.slice(0, end);
}

function matchesRootFilename(pattern, filename) {
  if (!pattern || pattern.endsWith('/')) return false;
  let normalized = pattern.startsWith('/') ? pattern.slice(1) : pattern;
  while (normalized.startsWith('**/')) normalized = normalized.slice(3);
  if (!normalized || normalized.includes('/')) return false;
  return globMatch(normalized, filename);
}

export function isGlideRegistryIgnored(gitignoreContent) {
  let ignored = false;
  for (const rawLine of String(gitignoreContent ?? '').split(/\r?\n/)) {
    // Git strips trailing unescaped spaces and skips blank or #-commented lines.
    const line = stripTrailingUnescapedSpaces(rawLine);
    if (!line || line.trim() === '' || line.startsWith('#')) continue;
    const negated = line.startsWith('!');
    const pattern = negated ? line.slice(1) : line;
    if (matchesRootFilename(pattern, REGISTRY_FILE)) {
      ignored = !negated;
    }
  }
  return ignored;
}

export function verifySetup({ cwd = process.cwd(), nodeVersion = process.versions.node, io = console } = {}) {
  const pkgJsonPath = path.join(cwd, 'package.json');

  io.log(`[Glide Setup Verifier] Checking project at: ${cwd}`);

  if (!fs.existsSync(pkgJsonPath)) {
    io.error('[ERROR] No package.json found. Run inside a frontend project root.');
    return 1;
  }

  if (isSupportedNodeVersion(nodeVersion)) {
    io.log(`[OK] Node.js ${nodeVersion} meets >= 22.22.0`);
  } else {
    io.warn(`[WARN] Node.js ${nodeVersion} detected. Glide requires Node.js >= 22.22.0.`);
  }

  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'));
  const deps = Object.assign(Object.create(null), pkg.dependencies || {}, pkg.devDependencies || {});

  const isNext = Boolean(deps['next']);
  const isAstro = Boolean(deps['astro']);

  if (isNext) {
    io.log('[OK] Next.js detected:', deps['next']);
    io.log('[INFO] Next.js uses plugin-free attach mode: run npx @srivarsank/glide 3000');
  } else if (isAstro) {
    io.log('[OK] Astro detected:', deps['astro']);
  } else if (deps['vite']) {
    io.log('[OK] Vite detected:', deps['vite']);
  } else {
    io.warn('[WARN] Vite not found in package.json. Glide is optimized for Vite projects.');
  }

  if (deps['@srivarsank/glide']) {
    io.log('[OK] @srivarsank/glide detected:', deps['@srivarsank/glide']);
  } else {
    io.log('[INFO] @srivarsank/glide not yet in package.json. (Can also run via npx @srivarsank/glide)');
  }

  if (!isNext) {
    const foundConfigs = CONFIG_CANDIDATES.filter(cand => fs.existsSync(path.join(cwd, cand)));
    let pluginFound = false;
    for (const cand of foundConfigs) {
      const content = fs.readFileSync(path.join(cwd, cand), 'utf-8');
      if (hasGlidePluginRegistration(content, cand.startsWith('astro.config.'))) {
        io.log(`[OK] glideSourceStamping plugin configured in ${cand}`);
        pluginFound = true;
      } else {
        io.warn(`[WARN] ${cand} found, but glideSourceStamping plugin is not yet registered.`);
      }
    }

    if (!pluginFound) {
      const astroConfig = foundConfigs.find(cand => cand.startsWith('astro.config.'));
      const useAstroHint = isAstro || Boolean(astroConfig);
      const targetConfig = useAstroHint
        ? (astroConfig || 'astro.config.mjs')
        : (foundConfigs[0] || 'vite.config.ts');
      io.log(`[TIP] To configure, add to your ${targetConfig}:`);
      io.log("   import { glideSourceStamping } from '@srivarsank/glide/vite-plugin';");
      io.log(useAstroHint ? '   vite: { plugins: [glideSourceStamping()] }' : '   plugins: [..., glideSourceStamping()]');
    }
  }

  const gitignorePath = path.join(cwd, '.gitignore');
  const gitignore = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf-8') : '';
  if (isGlideRegistryIgnored(gitignore)) {
    io.log('[OK] glide-components.json is ignored in .gitignore');
  } else {
    io.log('[TIP] add glide-components.json to .gitignore to avoid committing generated component metadata.');
  }

  const skillFolders = ['.agents', '.claude'].filter(dir => fs.existsSync(path.join(cwd, dir, 'skills', 'glide', 'SKILL.md')));
  if (skillFolders.length) {
    io.log('[OK] Glide skills installed in: ' + skillFolders.map(dir => dir + '/skills/').join(', '));
  } else {
    io.log('[TIP] AI skills not installed. Run: npx @srivarsank/glide install-skills');
  }

  io.log('[Glide Setup Verifier] Check complete.');
  return 0;
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  const resolveCanonical = (filePath) => {
    try {
      return fs.realpathSync(filePath);
    } catch {
      return path.resolve(filePath);
    }
  };
  const entry = resolveCanonical(process.argv[1]);
  const self = resolveCanonical(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? entry.toLowerCase() === self.toLowerCase() : entry === self;
}

if (isDirectExecution()) {
  process.exit(verifySetup());
}
