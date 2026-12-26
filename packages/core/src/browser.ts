/**
 * Browser-safe subset of @srivarsank/core (zero Node or server-only imports).
 */

export { trustedWindowMessage, trustedArtboard, artboardMessageAction } from './window-messages.js';
export { createFrameQueries } from './frame-queries.js';
export { sameContent } from './version-name.js';
export { exportMarkup, drawExport } from './screenshot.js';
export { createCodeHighlighter } from './code-highlight.js';
