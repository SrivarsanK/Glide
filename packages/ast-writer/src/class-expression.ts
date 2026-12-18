/**
 * Class lists inside a className expression: string arguments of cn/clsx-style
 * helpers, template literal text, and same-file cva definitions. Each piece
 * records whether it applies only under a runtime condition.
 */

import * as t from '@babel/types';
import _generate from '@babel/generator';
import type { ExternalSymbolResolver } from '@srivarsank/core';
import { analyzeObjectProperties, callSiteField, CLASS_HELPERS, cvaDefinition, propertyName, spreadOmitsProp, unwrapTS, type CvaDefinitionResult, type CvaResolutionContext } from './prop-flow.js';

const generate = (_generate as any).default || _generate;

/** The scope of the edited element, used to find cva definitions. */
export interface BindingScope { getBinding(name: string): any }

interface ClassToken {
  name: string;
  /** The class continues into an interpolation, so only part of it is static. */
  partial: boolean;
  /** For a partial class that starts in static text, that static start (`bg-` in `bg-${tone}`). */
  prefix?: string;
}

export interface ClassPiece {
  tokens: ClassToken[];
  /** When the piece applies, such as "when `active`" or "by the `size` variant". */
  condition?: string;
  /** Part of a cva definition rather than this element's own expression. */
  fromCva: boolean;
  /** The cva definition name referenced on this element, such as `buttonVariants`. */
  cvaDefinition?: string;
  /** The resolved `cva(...)` call AST node backing this piece. */
  cvaCall?: t.Node;
  /** Whether the same `cva(...)` call is invoked more than once on this element. */
  cvaMultiCall?: boolean;
  /** Whether this piece belongs to the `cva(base, ...)` base class list. */
  cvaBase?: boolean;
  /** A cva definition other code also uses, so its classes cannot change for one element. */
  lockedBy?: string;
  /** The cva variant option the piece belongs to, such as `size: "lg"`. */
  variant?: VariantOption;
  /** The effective cva variant group name when inside an unshadowed group object. */
  cvaGroup?: string;
  /** Whether a new class can be written into this piece. */
  canAdd: boolean;
  /** Drop the classes `keep` rejects, or replace via `map`. `add` takes the first dropped class's place, or joins the piece. */
  rewrite(keep: (name: string) => boolean, add?: string, map?: (name: string) => string[] | null): void;
}

export interface VariantOption { group: string; option: string }

export interface ClassExpression {
  pieces: ClassPiece[];
  /** Puts a class string before the other arguments of the outermost helper call. */
  prepend?: (classes: string) => void;
  /** Set when a cva call-site `class`/`className` may be overridden by a spread or computed key. */
  blockedBySpread?: boolean;
  /** External cva definitions blocked due to project containment or external package bounds. */
  blockedExternalCva?: Array<{ definition: string; reason: string }>;
}

const source = (node: t.Node): string => {
  const code: string = generate(node).code.replace(/\s+/g, ' ');
  return code.length > 40 ? code.slice(0, 39) + '…' : code;
};

/** Rewrite whitespace-separated classes in place, keeping the surrounding whitespace. */
function rewriteText(
  text: string,
  keep: (name: string, index: number) => boolean,
  add?: string,
  map?: (name: string, index: number) => string[] | null,
): { text: string; placed: boolean } {
  const parts = text.split(/(\s+)/);
  const out: string[] = [];
  let placed = !add, index = 0;
  const lastIsSpace = () => out.length > 0 && /^\s+$/.test(out[out.length - 1]);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      // Keep leading whitespace and one gap between kept classes.
      if ((i === 1 && parts[0] === '') || (out.length && !lastIsSpace())) out.push(part);
      return;
    }
    if (!part) return;
    const tokenIndex = index++;
    const mapped = map ? map(part, tokenIndex) : null;
    if (mapped !== null) {
      if (mapped.length > 0) out.push(mapped.join(' '));
      else if (!placed) { out.push(add!); placed = true; }
      return;
    }
    if (keep(part, tokenIndex)) out.push(part);
    else if (!placed) { out.push(add!); placed = true; }
  });
  if (!/\s$/.test(text) && lastIsSpace()) out.pop();
  return { text: out.join(''), placed };
}

function tokensOf(text: string, startsInExpression: boolean, endsInExpression: boolean): ClassToken[] {
  const names = text.split(/\s+/).filter(Boolean);
  const startPartial = startsInExpression && !/^\s/.test(text);
  const endPartial = endsInExpression && !/\s$/.test(text);
  return names.map((name, index) => {
    const first = index === 0 && startPartial, last = index === names.length - 1 && endPartial;
    return { name, partial: first || last, ...(last && !first ? { prefix: name } : {}) };
  });
}

/** Change a string's value. Its original raw text stays, so the printer can match the original quotes. */
function setString(node: t.StringLiteral, value: string): void {
  node.value = value;
}

/** Where a piece sits: under a condition, inside a cva definition, or in one that other code uses. */
interface Origin {
  condition?: string;
  fromCva: boolean;
  cvaDefinition?: string;
  cvaCall?: t.Node;
  cvaMultiCall?: boolean;
  cvaBase?: boolean;
  lockedBy?: string;
  variant?: VariantOption;
  cvaGroup?: string;
  onMutate?: () => void;
}

function originFields(origin: Origin) {
  return {
    ...(origin.condition !== undefined ? { condition: origin.condition } : {}),
    fromCva: origin.fromCva,
    ...(origin.cvaDefinition !== undefined ? { cvaDefinition: origin.cvaDefinition } : {}),
    ...(origin.cvaCall !== undefined ? { cvaCall: origin.cvaCall } : {}),
    ...(origin.cvaMultiCall ? { cvaMultiCall: true } : {}),
    ...(origin.cvaBase ? { cvaBase: true } : {}),
    ...(origin.lockedBy !== undefined ? { lockedBy: origin.lockedBy } : {}),
    ...(origin.variant !== undefined ? { variant: origin.variant } : {}),
    ...(origin.cvaGroup !== undefined ? { cvaGroup: origin.cvaGroup } : {}),
  };
}

function literalPiece(node: t.StringLiteral, origin: Origin, list?: any[]): ClassPiece {
  return {
    tokens: tokensOf(node.value, false, false), ...originFields(origin), canAdd: true,
    rewrite(keep, add, map) {
      let { text, placed } = rewriteText(node.value, keep, add, map);
      if (!placed) text = text.trim() ? text.replace(/(\s*)$/, ` ${add}$1`) : add!;
      if (text === node.value) return;
      // An emptied argument of a helper call or array has no effect; remove it.
      if (!text.trim() && list && list.includes(node)) list.splice(list.indexOf(node), 1);
      else setString(node, text);
      origin.onMutate?.();
    },
  };
}

function identifierKeyPiece(prop: t.ObjectProperty, origin: Origin, list: any[]): ClassPiece {
  const keyName = (prop.key as t.Identifier).name;
  return {
    tokens: tokensOf(keyName, false, false), ...originFields(origin), canAdd: false,
    rewrite(keep, add, map) {
      const mapped = map ? map(keyName) : null;
      if (mapped !== null) {
        const replacement = mapped.length ? [...mapped, ...(add ? [add] : [])].join(' ') : add;
        if (replacement) {
          prop.shorthand = false;
          prop.key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(replacement) ? t.identifier(replacement) : t.stringLiteral(replacement);
        } else if (list.includes(prop)) {
          list.splice(list.indexOf(prop), 1);
        }
        origin.onMutate?.();
        return;
      }
      if (keep(keyName)) return;
      if (add) {
        prop.shorthand = false;
        prop.key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(add) ? t.identifier(add) : t.stringLiteral(add);
      } else if (list.includes(prop)) {
        list.splice(list.indexOf(prop), 1);
      }
      origin.onMutate?.();
    },
  };
}

function quasiPiece(template: t.TemplateLiteral, index: number, origin: Origin): ClassPiece {
  const quasi = template.quasis[index];
  const first = index === 0, last = index === template.quasis.length - 1;
  const text = () => quasi.value.cooked ?? quasi.value.raw;
  return {
    tokens: tokensOf(text(), !first, !last), ...originFields(origin), canAdd: first,
    rewrite(keep, add, map) {
      const tokens = tokensOf(text(), !first, !last);
      let { text: next, placed } = rewriteText(
        text(),
        (name, i) => tokens[i].partial || keep(name),
        add,
        map ? (name, i) => (tokens[i].partial ? null : map(name)) : undefined,
      );
      if (!placed) {
        next = first
          ? add + (next === '' ? (last ? '' : ' ') : /^\s/.test(next) ? '' : ' ') + next
          : (next.trim() ? next.replace(/(\s*)$/, ` ${add}$1`) : ` ${add}${last ? '' : ' '}`);
      }
      if (next === text()) return;
      quasi.value = { cooked: next, raw: next.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') };
      origin.onMutate?.();
    },
  };
}

/** Read the class lists of a className expression. Unreadable parts, such as `className`, are skipped. */
export function readClassExpression(
  expression: t.Expression,
  scope?: BindingScope,
  external?: {
    resolveExternalSymbol?: ExternalSymbolResolver;
    loadExternalAst?: (file: string, source: string) => { ast: t.File; onMutate?: () => void };
  },
  filePath?: string,
): ClassExpression {
  const result: ClassExpression = { pieces: [] };
  interface TrackedCvaPiece {
    piece: ClassPiece;
    baseCondition?: string;
    isBase: boolean;
    variant?: VariantOption;
    cvaGroup?: string;
  }
  interface TrackedCvaCall {
    topLevel: boolean;
    firstCondition?: string;
    unconditional: boolean;
    multiCall: boolean;
    pieces: TrackedCvaPiece[];
  }
  const visitedCalls = new Map<t.Node, TrackedCvaCall>();

  const visitCva = (
    { call, usedElsewhere, externalFile, scope: cvaScope, onMutate }: Extract<CvaDefinitionResult, { kind: 'resolved' }>,
    name: string,
    condition: string | undefined,
    currentFile: string | undefined,
    topLevel: boolean,
  ): TrackedCvaPiece[] => {
    const tracked: TrackedCvaPiece[] = [];
    const activeScope = cvaScope ?? scope;
    const cvaFile = externalFile ?? currentFile;
    const at = (when?: string, variant?: VariantOption, cvaBase?: boolean, cvaGroup?: string): Origin => ({
      condition: when,
      fromCva: true,
      cvaCall: call,
      ...(topLevel ? { cvaDefinition: name } : {}),
      ...(topLevel && cvaBase ? { cvaBase: true } : {}),
      ...(topLevel ? (usedElsewhere ? { lockedBy: name } : {}) : { lockedBy: name }),
      ...(topLevel && variant ? { variant } : {}),
      ...(topLevel && cvaGroup !== undefined ? { cvaGroup } : {}),
      ...(onMutate ? { onMutate } : {}),
    });
    const collect = (node: t.Node | null | undefined, origin: Origin, baseCondition: string | undefined, variant?: VariantOption, cvaBase = false, cvaGroup?: string) => {
      const start = result.pieces.length;
      visit(node, origin, undefined, activeScope, cvaFile);
      for (const piece of result.pieces.slice(start)) {
        if (piece.cvaCall === call) {
          tracked.push({ piece, baseCondition, isBase: cvaBase, ...(variant ? { variant } : {}), ...(cvaGroup !== undefined ? { cvaGroup } : {}) });
        }
      }
    };
    const [base, config] = call.arguments;
    if (base) collect(base, at(condition, undefined, true), undefined, undefined, true);
    if (!t.isObjectExpression(config)) return tracked;
    const configInfo = analyzeObjectProperties(config);
    for (const prop of config.properties) {
      if (configInfo.overwritten.has(prop as t.ObjectProperty)) continue;
      if (!t.isObjectProperty(prop)) continue;
      const key = propertyName(prop);
      if (key === 'variants' && t.isObjectExpression(prop.value)) {
        const groupInfo = configInfo.effective.get('variants') === prop ? analyzeObjectProperties(prop.value) : null;
        for (const group of prop.value.properties) {
          if (groupInfo?.overwritten.has(group as t.ObjectProperty)) continue;
          if (!t.isObjectProperty(group) || !t.isObjectExpression(group.value)) continue;
          const staticGroupName = propertyName(group);
          const groupName = staticGroupName ?? source(group.key);
          const optionInfo = groupInfo && staticGroupName !== null && groupInfo.effective.get(staticGroupName) === group
            ? analyzeObjectProperties(group.value)
            : null;
          const baseLabel = `by the \`${groupName}\` variant`;
          const label = condition ?? baseLabel;
          for (const option of group.value.properties) {
            if (optionInfo?.overwritten.has(option as t.ObjectProperty)) continue;
            const optionName = t.isObjectProperty(option) ? propertyName(option) : null;
            if (t.isObjectProperty(option)) {
              const isEffective = !!(optionInfo && optionName !== null && optionInfo.effective.get(optionName) === option);
              const optVariant = isEffective ? { group: groupName, option: optionName! } : undefined;
              const optGroup = optionInfo ? groupName : undefined;
              collect(option.value, at(label, optVariant, false, optGroup), baseLabel, optVariant, false, optGroup);
            }
          }
        }
      } else if (key === 'compoundVariants' && t.isArrayExpression(prop.value)) {
        for (const entry of prop.value.elements) {
          if (!t.isObjectExpression(entry)) continue;
          for (const field of entry.properties) {
            if (t.isObjectProperty(field) && ['class', 'className'].includes(propertyName(field) ?? '')) {
              collect(field.value, at(condition ?? 'by a compound variant'), 'by a compound variant');
            }
          }
        }
      }
    }
    return tracked;
  };

  const visit = (node: t.Node | null | undefined, origin: Origin, list?: any[], activeScope: BindingScope | undefined = scope, currentFile?: string): void => {
    while (t.isTSAsExpression(node) || t.isTSNonNullExpression(node) || t.isParenthesizedExpression(node)) node = node.expression;
    if (!node) return;
    const when = (test: t.Node): Origin => ({ ...origin, condition: origin.condition ?? `when \`${source(test)}\`` });
    if (t.isStringLiteral(node)) {
      result.pieces.push(literalPiece(node, origin, list));
    } else if (t.isTemplateLiteral(node)) {
      node.quasis.forEach((_, index) => result.pieces.push(quasiPiece(node as t.TemplateLiteral, index, origin)));
      node.expressions.forEach(inner => visit(inner, origin, undefined, activeScope, currentFile));
    } else if (t.isCallExpression(node) && t.isIdentifier(node.callee) && CLASS_HELPERS.has(node.callee.name)) {
      const args = node.arguments;
      if (!origin.condition && !origin.fromCva && !result.prepend) {
        result.prepend = classes => {
          args.unshift(t.stringLiteral(classes));
          origin.onMutate?.();
        };
      }
      args.forEach(arg => visit(arg, origin, args, activeScope, currentFile));
    } else if (t.isArrayExpression(node)) {
      node.elements.forEach(element => visit(element, origin, node.elements as any[], activeScope, currentFile));
    } else if (t.isLogicalExpression(node)) {
      if (node.operator !== '&&') visit(node.left, when(node.left), undefined, activeScope, currentFile);
      visit(node.right, when(node.left), undefined, activeScope, currentFile);
    } else if (t.isConditionalExpression(node)) {
      visit(node.consequent, when(node.test), undefined, activeScope, currentFile);
      visit(node.alternate, when(node.test), undefined, activeScope, currentFile);
    } else if (t.isObjectExpression(node)) {
      // clsx objects: { "bg-red-500": hasError, hidden: isHidden, flex }
      for (const prop of node.properties) {
        if (!t.isObjectProperty(prop) || prop.computed) continue;
        if (t.isStringLiteral(prop.key)) {
          result.pieces.push(literalPiece(prop.key, when(prop.value)));
        } else if (t.isIdentifier(prop.key)) {
          result.pieces.push(identifierKeyPiece(prop, when(prop.value), node.properties));
        }
      }
    } else if (t.isCallExpression(node) && t.isIdentifier(node.callee)) {
      const calleeName = node.callee.name;
      const definition = cvaDefinition(calleeName, activeScope, external as CvaResolutionContext | undefined, currentFile);
      if (definition?.kind === 'blocked') {
        const listBlocked = result.blockedExternalCva ?? (result.blockedExternalCva = []);
        if (!listBlocked.some(entry => entry.definition === calleeName)) {
          listBlocked.push({ definition: calleeName, reason: definition.reason });
        }
        return;
      }
      if (definition?.kind === 'resolved') {
        const topLevel = !origin.fromCva;
        const existing = visitedCalls.get(definition.call);
        if (!existing) {
          const entry: TrackedCvaCall = {
            topLevel,
            firstCondition: origin.condition,
            unconditional: !origin.condition,
            multiCall: false,
            pieces: [],
          };
          visitedCalls.set(definition.call, entry);
          entry.pieces = visitCva(definition, calleeName, origin.condition, currentFile, topLevel);
        } else {
          if (topLevel && existing.topLevel && !existing.multiCall) {
            existing.multiCall = true;
            for (const item of existing.pieces) item.piece.cvaMultiCall = true;
          }
          if (topLevel && !existing.topLevel) {
            existing.topLevel = true;
            for (const item of existing.pieces) {
              item.piece.cvaDefinition = calleeName;
              if (item.isBase) item.piece.cvaBase = true;
              if (item.variant) item.piece.variant = item.variant;
              if (item.cvaGroup !== undefined) item.piece.cvaGroup = item.cvaGroup;
              if (!definition.usedElsewhere) delete item.piece.lockedBy;
            }
          }
          if (topLevel && !origin.condition && !existing.unconditional) {
            existing.unconditional = true;
            for (const item of existing.pieces) {
              if (item.piece.condition === existing.firstCondition) {
                if (item.baseCondition === undefined) delete item.piece.condition;
                else item.piece.condition = item.baseCondition;
              }
            }
          }
        }
        const callArg = node.arguments[0];
        const unwrappedArg = unwrapTS(callArg);
        const hasExplicitKey = (key: string) => t.isObjectExpression(unwrappedArg)
          && unwrappedArg.properties.some(prop => t.isObjectProperty(prop) && propertyName(prop) === key);
        for (const key of ['class', 'className'] as const) {
          const field = callSiteField(callArg, key, arg =>
            spreadOmitsProp(arg, key, activeScope) ? 'omits' : 'unknown');
          if (field.kind === 'expr') {
            visit(field.expr, origin, undefined, activeScope, currentFile);
          } else if (field.kind !== 'absent' && (key === 'className' || hasExplicitKey(key))) {
            result.blockedBySpread = true;
          }
        }
      }
    }
  };

  visit(expression, { fromCva: false }, undefined, scope, filePath);
  return result;
}
