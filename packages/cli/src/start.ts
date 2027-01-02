import { GlideServer, maintainRegistryFile } from '@srivarsank/server';
import { connect } from 'node:net';
import * as readline from 'node:readline';
import {
  detectStackInfo,
  formatCliStatus,
  formatDisplayHost,
  formatErrorMessage,
  formatGlideLog,
  formatStandaloneBanner,
  isColorEnabled,
  isGlideDebug,
  loadConfigFromDisk,
  openUrlInBrowser,
} from '@srivarsank/core';
import { promptOrInstallSkills } from './installer.js';
import packageInfo from '../../../package.json' with { type: 'json' };

const VERSION = packageInfo.version;

function bindStandaloneShortcuts(
  editorUrl: string,
  printBanner: () => void,
  shutdown: (signal: string) => void,
  warnColor: boolean,
): readline.Interface {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const key = line.trim().toLowerCase();
    if (key === 'o' || key === 'g') {
      if (!openUrlInBrowser(editorUrl)) {
        console.warn(formatGlideLog('warn', `Could not open browser for ${editorUrl}`, { color: warnColor }));
      }
    } else if (key === 'u') {
      printBanner();
    } else if (key === 'c') {
      process.stdout.write('\x1bc');
    } else if (key === 'h') {
      console.log([
        '',
        '  Shortcuts',
        '    o / g + enter  open Glide editor in browser',
        '    u + enter      show server URLs',
        '    c + enter      clear console',
        '    q + enter      quit',
        '',
      ].join('\n'));
    } else if (key === 'q') {
      shutdown('QUIT');
    }
  });
  return rl;
}

const STANDALONE_SKILL_FLAGS = ['--install-skills', '-i', 'install-skills', 'init', '--init'] as const;

export function isStandaloneSkillCommand(argv: string[]): boolean {
  const args = argv.slice(2);
  return STANDALONE_SKILL_FLAGS.some(flag => args.includes(flag));
}

export function parseValidPort(raw: string | number, label: string): number {
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    throw new Error(`Invalid ${label} "${raw}". Port must be an integer between 1 and 65535.`);
  }
  const value = Number(str);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error(`Invalid ${label} "${raw}". Port must be between 1 and 65535.`);
  }
  return value;
}

export function resolveCliPorts(
  argv: string[],
  env: NodeJS.ProcessEnv,
  config: { port: number; targetPort: number }
): { port: number; targetPort: number; explicitTargetPort: boolean } {
  const args = argv.slice(2);
  let cliPort: number | undefined;
  let portArgument: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-p' || arg === '--port') {
      const next = args[i + 1];
      if (next === undefined || next.trim() === '' || (next.startsWith('-') && !/^-\d+$/.test(next))) {
        throw new Error(`Missing port after ${arg}.`);
      }
      cliPort = parseValidPort(next, arg);
      i++;
      continue;
    }
    if (arg.startsWith('--port=')) {
      const value = arg.slice('--port='.length);
      if (value.trim() === '') {
        throw new Error('Missing port after --port.');
      }
      cliPort = parseValidPort(value, '--port');
      continue;
    }
    if (portArgument === undefined && /^-?\d+$/.test(arg)) {
      portArgument = arg;
      continue;
    }
    if (arg === '--debug' || arg === '--no-skills' || arg === '--skip-skills') {
      continue;
    }
    throw new Error(`Unknown argument "${arg}". Run "npx @srivarsank/glide --help" for usage.`);
  }

  let port: number;
  if (cliPort !== undefined) {
    port = cliPort;
  } else if (env.PORT !== undefined && env.PORT !== '') {
    port = parseValidPort(env.PORT, 'PORT');
  } else {
    port = parseValidPort(config.port, 'config port');
  }
  const explicitTargetPort = portArgument !== undefined;
  const targetPort = portArgument !== undefined
    ? parseValidPort(portArgument, 'target port')
    : parseValidPort(config.targetPort, 'config targetPort');
  if (explicitTargetPort && targetPort === port) {
    throw new Error(`Target port (${targetPort}) cannot equal editor port (${port}).`);
  }
  return { port, targetPort, explicitTargetPort };
}

/** Whether something listens on a local port. */
function listening(candidate: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ port: candidate, host: 'localhost' });
    const done = (result: boolean) => { socket.destroy(); resolve(result); };
    socket.setTimeout(400, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export async function startCli(
  argv: string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd()
): Promise<void> {
  const startedAt = Date.now();
  const args = argv.slice(2);
  const debug = args.includes('--debug') || isGlideDebug(env);
  const errColor = isColorEnabled({ stream: process.stderr, env });
  const outColor = isColorEnabled({ env });

  // Handle standalone skill installs and check for skills on server startup.
  let hasSkills = false;
  try {
    hasSkills = await promptOrInstallSkills(cwd, argv, { deferTip: true });
  } catch (err) {
    console.error(formatCliStatus('error', formatErrorMessage(err), { color: errColor }));
    process.exit(1);
    return;
  }
  if (isStandaloneSkillCommand(argv)) return;

  const config = await loadConfigFromDisk(cwd);
  let resolved: { port: number; targetPort: number; explicitTargetPort: boolean };
  try {
    resolved = resolveCliPorts(argv, env, config);
  } catch (err: any) {
    console.error(formatCliStatus('error', formatErrorMessage(err), { color: errColor }));
    process.exit(1);
    return;
  }

  const { port, explicitTargetPort } = resolved;
  let { targetPort } = resolved;

  // No port given: use the configured port if a server answers there (and isn't our own port), else probe common ports.
  let targetNote: string | undefined;
  const initialAlive = targetPort !== port && await listening(targetPort);
  if (!initialAlive) {
    let found = false;
    if (!explicitTargetPort) {
      for (const candidate of [5173, 4321, 3000, 5174, 4173, 8080, 3001, 8000]) {
        if (candidate !== port && candidate !== targetPort && await listening(candidate)) {
          targetPort = candidate;
          targetNote = 'auto-detected';
          found = true;
          break;
        }
      }
    }
    if (!found) targetNote = 'waiting for dev server';
  }

  if (targetPort === port) {
    console.error(formatCliStatus('error', `Target dev-server port (${targetPort}) cannot equal editor port (${port}). Pass a different target port, pass -p/--port, or set PORT.`, { color: errColor }));
    process.exit(1);
    return;
  }

  // Keep the object and the args in sync so GlideServer and getEditorHTML(config) see the real target
  config.port = port;
  config.targetPort = targetPort;

  if (args.includes('--debug') && !process.env.GLIDE_DEBUG) {
    process.env.GLIDE_DEBUG = '1';
  }
  const server = new GlideServer(port, targetPort, config, cwd);
  let stopRegistry: (() => Promise<void>) | null = null;
  let rl: readline.Interface | null = null;
  let shuttingDown = false;

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    rl?.close();
    rl = null;
    console.log('\n' + formatGlideLog('info', `Shutting down (${signal})...`, { includeTimestamp: false, color: outColor }));
    void (async () => {
      try { await stopRegistry?.(); } catch {}
      try { await server.stop(); } catch {}
      process.exit(0);
    })();
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  try {
    await server.start();
    // Write glide-components.json and watch source files only after server startup succeeds.
    let componentCount: number | undefined;
    stopRegistry = maintainRegistryFile(cwd, undefined, registry => {
      componentCount = registry.buckets.length;
    });

    const editorUrl = `http://${formatDisplayHost(config.remoteAccess?.bindAddress)}:${port}/`;
    const targetUrl = `http://localhost:${targetPort}/`;
    const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY && !env.CI);
    const noSkillsFlag = args.includes('--no-skills') || args.includes('--skip-skills');
    const stack = detectStackInfo(cwd, { mcpReady: true, componentCount });

    const printBanner = () => {
      console.log(formatStandaloneBanner({
        version: VERSION,
        readyMs: Date.now() - startedAt,
        editorUrl,
        targetUrl,
        targetNote,
        stack,
        showShortcutsHint: interactive,
        skillsTip: !hasSkills && !noSkillsFlag,
        color: outColor,
      }));
    };

    printBanner();
    if (debug) {
      const wsHost = config.remoteAccess?.bindAddress ?? (config.remoteAccess ? 'localhost' : '127.0.0.1');
      console.log(formatGlideLog('debug', `ws://${wsHost}:${port}  loopback http://127.0.0.1:${port}/`, { color: outColor }));
    }

    if (interactive) {
      rl = bindStandaloneShortcuts(editorUrl, printBanner, shutdown, errColor);
    }
  } catch (err: any) {
    console.error(formatCliStatus('error', `Server failed to start: ${formatErrorMessage(err)}`, { color: errColor }));
    process.exit(1);
  }
}
