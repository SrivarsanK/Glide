/**
 * @srivarsank/core — Centralized Glide configuration.
 * Default runtime configuration for Glide.
 */

export interface GlideEditorTheme {
  accentColor: string;
  bgCanvas: string;
  bgPanel: string;
  borderColor: string;
  fontFamily: string;
}

export interface GlideViewport {
  width: number;
  height: number;
}

export interface GlideConfig {
  // Server
  port: number;
  targetPort: number;
  remoteAccess?: { bindAddress?: string; allowedHosts?: string[]; allowedOrigins?: string[] };
  // Behavior
  historyLimit: number;
  selfWriteDebounceMs: number;
  // Snap engine (browser bridge)
  snapThresholdPx: number;
  maxGapDetection: number;
  maxDistanceIndicator: number;
  // DOM attributes (namespaceable)
  sourceAttribute: string;
  hoverAttribute: string;
  selectedAttribute: string;
  // Editor UI
  editorTheme: GlideEditorTheme;
  // Canvas defaults
  defaultViewport: GlideViewport;
  sidebarWidth: number;
}

export const DEFAULT_CONFIG: GlideConfig = {
  port: 7777,
  targetPort: 5173,
  historyLimit: 100,
  selfWriteDebounceMs: 3000,
  snapThresholdPx: 4,
  maxGapDetection: 500,
  maxDistanceIndicator: 120,
  sourceAttribute: 'data-gl-source',
  hoverAttribute: 'data-glide-hover',
  selectedAttribute: 'data-glide-selected',
  editorTheme: {
    accentColor: '#38BDF8',
    bgCanvas: '#0E0F12',
    bgPanel: '#16171C',
    borderColor: '#2F323B',
    fontFamily: "'Geist Variable', 'Inter', system-ui, sans-serif",
  },
  defaultViewport: { width: 1440, height: 1024 },
  sidebarWidth: 260,
};

type DeepPartialValue<V> = V extends readonly (infer U)[]
  ? U[]
  : V extends object
    ? DeepPartial<V>
    : V;

/** Deep-partial so nested overrides (e.g. just editorTheme.accentColor) work. */
export type DeepPartial<T> = {
  [P in keyof T]?: DeepPartialValue<T[P]>;
};

/**
 * Merge user overrides onto DEFAULT_CONFIG. Nested objects and optional remote
 * access arrays are cloned so callers never mutate shared defaults.
 */
export function resolveConfig(overrides?: DeepPartial<GlideConfig>): GlideConfig {
  const { remoteAccess: remote, ...scalarOverrides } = overrides ?? {};
  const base: GlideConfig = {
    ...DEFAULT_CONFIG,
    ...scalarOverrides,
    editorTheme: {
      ...DEFAULT_CONFIG.editorTheme,
      ...(overrides?.editorTheme ?? {}),
    },
    defaultViewport: {
      ...DEFAULT_CONFIG.defaultViewport,
      ...(overrides?.defaultViewport ?? {}),
    },
  };
  if (!remote) {
    delete base.remoteAccess;
    return base;
  }
  return {
    ...base,
    remoteAccess: {
      bindAddress: typeof remote.bindAddress === 'string' && remote.bindAddress ? remote.bindAddress : '127.0.0.1',
      ...(Array.isArray(remote.allowedHosts)
        ? { allowedHosts: remote.allowedHosts.filter((x): x is string => typeof x === 'string') }
        : {}),
      ...(Array.isArray(remote.allowedOrigins)
        ? { allowedOrigins: remote.allowedOrigins.filter((x): x is string => typeof x === 'string') }
        : {}),
    },
  };
}
