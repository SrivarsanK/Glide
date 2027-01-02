/**
 * @srivarsank/core — Shared types, utilities, and framework detection.
 */

export * from './types.js';
export * from './mutation-scope.js';
export * from './tailwind-tokens.js';
export { entryStylesheets, isDarkThemeSelector, loadTailwindTheme, projectStylesheets, themeConfigFile, themePanel, type ThemePanelToken } from './tailwind-theme.js';
export {
  checkedThemeToken,
  findThemeStylesheet,
  findVariableStylesheet,
  v4ColorVariable,
  writeColorVariable,
  writeV4Theme,
  ensureViewTimelineRule,
  writeV4Animation,
  writePlainCssAnimation,
  readV4Animation,
  readPlainCssAnimation,
  type ThemeTokenWrite,
} from './theme-writer.js';
export { ensureViewTransition, findMainStylesheet, checkTransitionName, transitionNameUses, nameSetters, transitionNameOf, clearNullTransitionName, assertTransitionResult } from './view-transition.js';
export { sameContent } from './version-name.js';
export { computeNodeHash, decodeHtmlAttributeEntities, escapeTemplateClass, findAstroFrontmatterEnd, stampHTMLTemplate, formattingWhitespace } from './utils.js';
export { loadVueCompilerSfc, loadSvelteCompiler, clearOptionalCompilerCache, OptionalCompilerError, isOptionalCompilerError, type OptionalCompilerOptions, type VueCompilerSfcModule, type VueSfcParseResult, type SvelteCompilerModule } from './optional-compiler.js';
export { parseJsonc } from './jsonc.js';
export { parseSourceRef, type ParsedSourceRef, type ParseSourceRefOptions } from './source-ref.js';
export { REGEX_PREFIX_KEYWORDS, scanRegexLiteral, skipTemplateString, skipBraceExpr, sameAstroTag } from './js-template-scan.js';
export { parseTSX, parseTSXExpression } from './tsx-parser.js';
export { detectProjectMeta } from './detect.js';
export { listRoutes, type RouteEntry } from './routes.js';
export { MCP_TOOLS, MCP_INSTRUCTIONS, MCP_PROTOCOLS, MCP_GUIDE, offlineMcpReply } from './mcp-tools.js';
export { buildComponentTree, getNestingPath } from './tree.js';
export { DEFAULT_CONFIG, resolveConfig } from './config.js';
export type { GlideConfig, GlideEditorTheme, GlideViewport, DeepPartial } from './config.js';
export { loadConfigFromDisk } from './config-loader.js';
export { buildRegistry, watchRegistry, collectSourceFiles, isIgnoredWatchPath } from './component-registry.js';
export type { ComponentRegistry, ComponentBucket, RegistryElement, RegistryOptions } from './component-registry.js';
export { camelToKebab, kebabToCamel, parseInlineStyle, mergeInlineStyle } from './style-utils.js';
export { composesClass, unescaped, writeClassRule } from './css-rules.js';
export { polygonPoints, clampShapeCount, clampShapeInner, penPath, drawnShape, type DrawnShape, type ShapeAttrs } from './shapes.js';
export * from './staged-edits.js';
export * from './protocol.js';
export { resolveComponentDefinition } from './resolve.js';
export type { ResolveComponentOptions } from './resolve.js';
export { createModuleResolver } from './module-resolve.js';
export type { ImportResolution, ModuleResolver, ModuleResolveStatus, ResolveExportOptions } from './module-resolve.js';
export { ProjectPaths, sourceKind, type SourceKind } from './project-paths.js';

export { trustedWindowMessage, trustedArtboard, artboardMessageAction } from './window-messages.js';
export { createFrameQueries } from './frame-queries.js';
export { SCREENSHOT_LONG_SIDE, fitScreenshot, exportMarkup, drawExport } from './screenshot.js';
export {
  SVG_INLINE_LIMIT_BYTES,
  wrapGlideClipboardHtml,
  extractGlideClipboardToken,
  classifyClipboardPayload,
  sanitizeClipboardMarkup,
  plainTextToJsx,
  type ClipboardInput,
  type ClipboardClassification,
} from './clipboard.js';
export {
  CODE_PANEL_MAX_BYTES,
  detectCodeLanguage,
  offsetToLineColumn,
  createLineIndex,
  createCodeHighlighter,
  type CodeLanguage,
  type CodeToken,
} from './code-highlight.js';
export {
  ANIMATION_TRIGGERS,
  ANIMATION_PRESETS,
  VIEW_TIMELINE_CLASS,
  VIEW_TIMELINE_RANGE,
  checkedAnimationSpec,
  animationTokens,
  parseAnimationShorthand,
  isValidAnimationClassList,
  extractAnimationClasses,
  detectTemplateJsAnimation,
  type AnimationTrigger,
  type AnimationPreset,
  type AnimationFormat,
  type AnimationSpec,
  type AnimationTokens,
  type JsAnimationDetection,
  type InspectedAnimation,
} from './animations.js';
export { glideBridge } from './bridge-script.js';
export { buildBridgeScript, buildBridgeScriptTag, extractCspNonce, relaxDevCspHeader, relaxCspHeaderValue } from './bridge.js';
export {
  isColorEnabled,
  isGlideDebug,
  stripAnsi,
  sanitizeTerminalText,
  formatErrorMessage,
  formatDisplayHost,
  detectStackInfo,
  formatTerminalUrl,
  formatViteGlideLine,
  formatStandaloneBanner,
  formatGlideLog,
  formatCliHeader,
  formatCliStatus,
  openUrlInBrowser,
  type GlideStackInfo,
  type GlideLogTag,
} from './terminal.js';
