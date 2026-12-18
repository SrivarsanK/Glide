/**
 * @srivarsank/ast-writer — AST-based source file manipulation.
 */

export { findJSXElementAt, jsxElementRange, updateClassName, updateJSXText, updateClassString, updateJSXStyleProp, computeNodeHash, inspectJSXAnimation } from './writer.js';
export { transformJSXBatch, transformJSXTransaction } from './writer.js';
export { v3ColorVariable, writeV3Theme, writeV3Animation, readV3Animation } from './theme-config.js';
export { listWorkspaceObjects } from './workspace.js';
export { layoutStyles } from './layout.js';
export type { WorkspaceObject, WorkspacePreview } from './workspace.js';
export { inspectJSXProps, checkAttributeValue, templateAttributeName } from './props.js';
export { forwardsClassName, activeVariants, activeCvaScopes } from './edit-scope.js';
export type { ActiveVariant, ActiveCvaScope } from './edit-scope.js';
export type { ClassTarget, EditScopeDescriptor, ExternalModuleSource, ExternalSymbolResolution, ExternalSymbolResolver } from '@srivarsank/core';
export type { JSXMutation } from './writer.js';
export type { StructuralChange, RetagSurroundings } from './structure.js';
export { checkRetag, RETAG_TARGETS } from './structure.js';
export type { VariantOption } from './class-expression.js';
export { parseJSXElements } from './reorder.js';
export type { JSXElementRecord } from './reorder.js';

