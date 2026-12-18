/**
 * CSS Property-Subsumption DAG — declarative relationships between Tailwind utilities
 * and their CSS properties. Replaces imperative match/decompose/subsumes logic.
 *
 * Nodes are CSS properties (e.g., 'padding', 'padding-left', 'padding-top').
 * Edges represent "subsumes" (shorthand → longhands) and "conflicts" (logical vs physical).
 * Arbitrary values use canonical variant ordering: shorthand < logical < physical.
 */

import type { TailwindTheme } from './tailwind-tokens.js';

/** A CSS property node in the DAG. */
export interface PropertyNode {
  /** Canonical property name (e.g., 'padding', 'padding-left', 'margin-inline-start'). */
  name: string;
  /** Tailwind class prefix(es) for this property (e.g., 'p-', 'pl-', 'ps-'). */
  prefixes?: string[];
  /** Longhand properties this shorthand expands to (for subsumption). */
  longhands: string[];
  /** Logical property this physical property maps to (for conflict detection). */
  logicalCounterpart?: string;
  /** Physical property this logical property maps to. */
  physicalCounterpart?: string;
  /** Whether this is a shorthand property. */
  isShorthand: boolean;
  /** Whether this property accepts arbitrary values. */
  acceptsArbitrary: boolean;
}

/** Edge types in the property DAG. */
export type DagEdgeType = 'subsumes' | 'logical-physical-conflict' | 'axis-shorthand';

/** A directed edge in the DAG. */
export interface DagEdge {
  from: string;
  to: string;
  type: DagEdgeType;
}

/** The CSS Property-Subsumption DAG. */
export class CssPropertyDag {
  private nodes = new Map<string, PropertyNode>();
  private edges: DagEdge[] = [];
  private prefixToProperty = new Map<string, string>();

  constructor() {
    this.buildDag();
  }

  /** Build the declarative DAG for all CSS properties Tailwind handles. */
  private buildDag(): void {
    // Define all property nodes
    const nodeDefs: PropertyNode[] = [
      // Padding
      { name: 'padding', longhands: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'], isShorthand: true, acceptsArbitrary: true, prefixes: ['p-'] },
      { name: 'padding-top', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'padding-block-start' },
      { name: 'padding-right', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'padding-inline-end' },
      { name: 'padding-bottom', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'padding-block-end' },
      { name: 'padding-left', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'padding-inline-start' },
      { name: 'padding-inline', longhands: ['padding-inline-start', 'padding-inline-end'], isShorthand: true, acceptsArbitrary: true },
      { name: 'padding-block', longhands: ['padding-block-start', 'padding-block-end'], isShorthand: true, acceptsArbitrary: true },
      { name: 'padding-inline-start', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'padding-left' },
      { name: 'padding-inline-end', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'padding-right' },
      { name: 'padding-block-start', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'padding-top' },
      { name: 'padding-block-end', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'padding-bottom' },

      // Margin
      { name: 'margin', longhands: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'], isShorthand: true, acceptsArbitrary: true },
      { name: 'margin-top', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'margin-block-start' },
      { name: 'margin-right', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'margin-inline-end' },
      { name: 'margin-bottom', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'margin-block-end' },
      { name: 'margin-left', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'margin-inline-start' },
      { name: 'margin-inline', longhands: ['margin-inline-start', 'margin-inline-end'], isShorthand: true, acceptsArbitrary: true },
      { name: 'margin-block', longhands: ['margin-block-start', 'margin-block-end'], isShorthand: true, acceptsArbitrary: true },
      { name: 'margin-inline-start', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'margin-left' },
      { name: 'margin-inline-end', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'margin-right' },
      { name: 'margin-block-start', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'margin-top' },
      { name: 'margin-block-end', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'margin-bottom' },

      // Inset (position)
      { name: 'inset', longhands: ['top', 'right', 'bottom', 'left'], isShorthand: true, acceptsArbitrary: true },
      { name: 'top', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'inset-block-start' },
      { name: 'right', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'inset-inline-end' },
      { name: 'bottom', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'inset-block-end' },
      { name: 'left', longhands: [], isShorthand: false, acceptsArbitrary: true, logicalCounterpart: 'inset-inline-start' },
      { name: 'inset-inline', longhands: ['inset-inline-start', 'inset-inline-end'], isShorthand: true, acceptsArbitrary: true },
      { name: 'inset-block', longhands: ['inset-block-start', 'inset-block-end'], isShorthand: true, acceptsArbitrary: true },
      { name: 'inset-inline-start', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'left' },
      { name: 'inset-inline-end', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'right' },
      { name: 'inset-block-start', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'top' },
      { name: 'inset-block-end', longhands: [], isShorthand: false, acceptsArbitrary: true, physicalCounterpart: 'bottom' },

      // Border radius
      { name: 'border-radius', longhands: ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'], isShorthand: true, acceptsArbitrary: true },
      { name: 'border-top-left-radius', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-top-right-radius', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-bottom-right-radius', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-bottom-left-radius', longhands: [], isShorthand: false, acceptsArbitrary: true },

      // Gap
      { name: 'gap', longhands: ['row-gap', 'column-gap'], isShorthand: true, acceptsArbitrary: true },
      { name: 'row-gap', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'column-gap', longhands: [], isShorthand: false, acceptsArbitrary: true },

      // Size (width/height)
      { name: 'size', longhands: ['width', 'height'], isShorthand: true, acceptsArbitrary: true },
      { name: 'width', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'height', longhands: [], isShorthand: false, acceptsArbitrary: true },

      // Transition (shorthand)
      { name: 'transition', longhands: ['transition-property', 'transition-duration', 'transition-timing-function'], isShorthand: true, acceptsArbitrary: true },
      { name: 'transition-property', longhands: [], isShorthand: false, acceptsArbitrary: true, prefixes: ['transition-'] },
      { name: 'transition-duration', longhands: [], isShorthand: false, acceptsArbitrary: true, prefixes: ['duration-'] },
      { name: 'transition-timing-function', longhands: [], isShorthand: false, acceptsArbitrary: true, prefixes: ['ease-'] },

      // Border width
      { name: 'border-width', longhands: ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'], isShorthand: true, acceptsArbitrary: true },
      { name: 'border-top-width', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-right-width', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-bottom-width', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-left-width', longhands: [], isShorthand: false, acceptsArbitrary: true },

      // Border color
      { name: 'border-color', longhands: ['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'], isShorthand: true, acceptsArbitrary: true },
      { name: 'border-top-color', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-right-color', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-bottom-color', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-left-color', longhands: [], isShorthand: false, acceptsArbitrary: true },

      // Border style
      { name: 'border-style', longhands: ['border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style'], isShorthand: true, acceptsArbitrary: true },
      { name: 'border-top-style', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-right-style', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-bottom-style', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-left-style', longhands: [], isShorthand: false, acceptsArbitrary: true },

      // Other individual properties
      { name: 'opacity', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'display', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'flex-direction', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'flex-wrap', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'overflow', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'z-index', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'justify-content', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'align-items', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'position', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'box-shadow', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'filter', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'backdrop-filter', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'rotate', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'outline', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'animation', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'font-size', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'font-family', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'font-weight', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'line-height', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'letter-spacing', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'text-align', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'color', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'background-color', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'view-transition-name', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'flex-direction', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'flex-wrap', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'overflow', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'z-index', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'justify-content', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'align-items', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'border-style', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'position', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'box-shadow', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'filter', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'backdrop-filter', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'rotate', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'outline', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'animation', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'font-size', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'font-family', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'font-weight', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'line-height', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'letter-spacing', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'text-align', longhands: [], isShorthand: false, acceptsArbitrary: false },
      { name: 'color', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'background-color', longhands: [], isShorthand: false, acceptsArbitrary: true },
      { name: 'view-transition-name', longhands: [], isShorthand: false, acceptsArbitrary: true },
    ];

    // Define Tailwind prefix mappings
    const prefixMap: Record<string, string[]> = {
      'padding': ['p-'],
      'padding-top': ['pt-'],
      'padding-right': ['pr-'],
      'padding-bottom': ['pb-'],
      'padding-left': ['pl-'],
      'padding-inline': ['px-'],
      'padding-block': ['py-'],
      'padding-inline-start': ['ps-'],
      'padding-inline-end': ['pe-'],
      'padding-block-start': ['pts-'], // Not standard but for completeness
      'padding-block-end': ['pbs-'],

      'margin': ['m-'],
      'margin-top': ['mt-'],
      'margin-right': ['mr-'],
      'margin-bottom': ['mb-'],
      'margin-left': ['ml-'],
      'margin-inline': ['mx-'],
      'margin-block': ['my-'],
      'margin-inline-start': ['ms-'],
      'margin-inline-end': ['me-'],
      'margin-block-start': ['mts-'],
      'margin-block-end': ['mbs-'],

      'inset': ['inset-'],
      'top': ['top-'],
      'right': ['right-'],
      'bottom': ['bottom-'],
      'left': ['left-'],
      'inset-inline': ['inset-x-'],
      'inset-block': ['inset-y-'],
      'inset-inline-start': ['inset-s-'],
      'inset-inline-end': ['inset-e-'],
      'inset-block-start': ['inset-ts-'],
      'inset-block-end': ['inset-bs-'],

      'border-radius': ['rounded-'],
      'border-top-left-radius': ['rounded-tl-'],
      'border-top-right-radius': ['rounded-tr-'],
      'border-bottom-right-radius': ['rounded-br-'],
      'border-bottom-left-radius': ['rounded-bl-'],

      'gap': ['gap-'],
      'row-gap': ['gap-y-'],
      'column-gap': ['gap-x-'],

      'size': ['size-'],
      'width': ['w-'],
      'height': ['h-'],

      'border-width': ['border-'],
      'border-top-width': ['border-t-'],
      'border-right-width': ['border-r-'],
      'border-bottom-width': ['border-b-'],
      'border-left-width': ['border-l-'],

      'border-color': ['border-'],
      'border-top-color': ['border-t-'],
      'border-right-color': ['border-r-'],
      'border-bottom-color': ['border-b-'],
      'border-left-color': ['border-l-'],

      'border-style': ['border-'],
      'border-top-style': ['border-t-'],
      'border-right-style': ['border-r-'],
      'border-bottom-style': ['border-b-'],
      'border-left-style': ['border-l-'],

      'opacity': ['opacity-'],
      'display': [], // Special handling
      'transition-property': ['transition-'],
      'transition-duration': ['duration-'],
      'transition-timing-function': ['ease-'],
      'flex-direction': ['flex-row', 'flex-col'], // Special handling
      'flex-wrap': ['flex-wrap', 'flex-nowrap', 'flex-wrap-reverse'],
      'overflow': ['overflow-'],
      'z-index': ['z-'],
      'justify-content': ['justify-'],
      'align-items': ['items-'],
      'position': [], // Special handling
      'box-shadow': ['shadow-'],
      'filter': ['blur-', 'filter-'],
      'backdrop-filter': ['backdrop-blur-', 'backdrop-filter-'],
      'rotate': ['rotate-'],
      'outline': ['outline-'],
      'animation': ['animate-'],
      'font-size': ['text-'],
      'font-family': ['font-'],
      'font-weight': ['font-'],
      'line-height': ['leading-'],
      'letter-spacing': ['tracking-'],
      'text-align': ['text-'],
      'color': ['text-'],
      'background-color': ['bg-'],
      'view-transition-name': ['[view-transition-name:'],
    };

    // Create nodes
    for (const def of nodeDefs) {
      const prefixes = prefixMap[def.name] ?? [];
      const node: PropertyNode = { ...def, prefixes };
      this.nodes.set(def.name, node);
      for (const prefix of prefixes) {
        this.prefixToProperty.set(prefix, def.name);
      }
    }

    // Build edges
    this.buildEdges();
  }

  /** Build all edges from node definitions. */
  private buildEdges(): void {
    // Subsumes edges: shorthand → longhands
    for (const [name, node] of this.nodes) {
      if (node.isShorthand) {
        for (const longhand of node.longhands) {
          this.edges.push({ from: name, to: longhand, type: 'subsumes' });
        }
      }
    }

    // Logical-physical conflict edges
    for (const [name, node] of this.nodes) {
      if (node.logicalCounterpart) {
        this.edges.push({ from: name, to: node.logicalCounterpart, type: 'logical-physical-conflict' });
        this.edges.push({ from: node.logicalCounterpart, to: name, type: 'logical-physical-conflict' });
      }
      if (node.physicalCounterpart) {
        this.edges.push({ from: name, to: node.physicalCounterpart, type: 'logical-physical-conflict' });
        this.edges.push({ from: node.physicalCounterpart, to: name, type: 'logical-physical-conflict' });
      }
    }

    // Axis shorthand edges (e.g., padding-inline → padding-inline-start/end)
    for (const [name, node] of this.nodes) {
      if (node.isShorthand && (name.includes('inline') || name.includes('block'))) {
        for (const longhand of node.longhands) {
          this.edges.push({ from: name, to: longhand, type: 'axis-shorthand' });
        }
      }
    }
  }

  /** Get a property node by name. */
  getNode(name: string): PropertyNode | undefined {
    return this.nodes.get(name);
  }

  /** Get the property name for a Tailwind prefix. */
  getPropertyByPrefix(prefix: string): string | undefined {
    // Find the longest matching prefix
    let match: string | undefined;
    for (const [p, prop] of this.prefixToProperty) {
      if (prefix.startsWith(p) && (!match || p.length > match.length)) {
        match = prop;
      }
    }
    return match;
  }

  /** Get all longhands (transitive) that a shorthand subsumes. */
  getSubsumedLonghands(property: string): string[] {
    const node = this.nodes.get(property);
    if (!node || !node.isShorthand) return [];
    const result = new Set<string>();
    const visit = (prop: string) => {
      const n = this.nodes.get(prop);
      if (!n) return;
      for (const lh of n.longhands) {
        result.add(lh);
        visit(lh);
      }
    };
    visit(property);
    return [...result];
  }

  /** Check if property A subsumes property B (directly or transitively). */
  subsumes(propertyA: string, propertyB: string): boolean {
    const longhands = this.getSubsumedLonghands(propertyA);
    return longhands.includes(propertyB);
  }

  /** Get all properties that conflict with the given property (logical vs physical). */
  getConflicts(property: string): string[] {
    const node = this.nodes.get(property);
    if (!node) return [];
    const conflicts: string[] = [];
    if (node.logicalCounterpart) conflicts.push(node.logicalCounterpart);
    if (node.physicalCounterpart) conflicts.push(node.physicalCounterpart);
    return conflicts;
  }

  /** Check if two properties conflict (logical vs physical counterparts). */
  conflicts(propertyA: string, propertyB: string): boolean {
    return this.getConflicts(propertyA).includes(propertyB);
  }

  /** Get all properties in the same family (e.g., all padding properties). */
  getFamily(property: string): string[] {
    const node = this.nodes.get(property);
    if (!node) return [];
    const familyPrefix = property.split('-')[0]; // 'padding', 'margin', 'inset', etc.
    return [...this.nodes.keys()].filter(p => p.startsWith(familyPrefix + '-') || p === familyPrefix);
  }

  /** Get axis shorthands for a property (e.g., padding-inline for padding-left). */
  getAxisShorthands(property: string): string[] {
    const node = this.nodes.get(property);
    if (!node) return [];
    const result: string[] = [];
    for (const [name, n] of this.nodes) {
      if (n.isShorthand && (name.includes('inline') || name.includes('block')) && n.longhands.includes(property)) {
        result.push(name);
      }
    }
    return result;
  }

  /** Get the canonical variant order for arbitrary values: shorthand < logical < physical. */
  getCanonicalVariantOrder(properties: string[]): string[] {
    // Group by family
    const families = new Map<string, string[]>();
    for (const prop of properties) {
      const family = prop.split('-')[0];
      if (!families.has(family)) families.set(family, []);
      families.get(family)!.push(prop);
    }

    const result: string[] = [];
    for (const [, props] of families) {
      // Sort: shorthands first, then logical, then physical
      props.sort((a, b) => {
        const na = this.nodes.get(a);
        const nb = this.nodes.get(b);
        if (!na || !nb) return 0;
        // Shorthands first
        if (na.isShorthand && !nb.isShorthand) return -1;
        if (!na.isShorthand && nb.isShorthand) return 1;
        // Then logical (those with physicalCounterpart)
        if (na.physicalCounterpart && !nb.physicalCounterpart) return -1;
        if (!na.physicalCounterpart && nb.physicalCounterpart) return 1;
        return 0;
      });
      result.push(...props);
    }
    return result;
  }

  /** Get all edges. */
  getEdges(): DagEdge[] {
    return [...this.edges];
  }

  /** Get all nodes. */
  getNodes(): PropertyNode[] {
    return [...this.nodes.values()];
  }
}

/** Singleton instance. */
export const cssPropertyDag = new CssPropertyDag();

/**
 * Resolve CSS `var()` references with cycle detection using three-state DFS.
 * Preserves fallbacks per CSS spec: `var(--x, fallback)` uses fallback when --x is undefined.
 */
export function resolveVarsWithCycleDetection(
  value: string,
  vars: Map<string, string>,
  depth = 0,
  visited = new Set<string>()
): string {
  if (depth > 16 || !/var\(/i.test(value)) return value;

  let out = '';
  let i = 0;

  while (i < value.length) {
    const idx = value.slice(i).search(/var\(/i);
    if (idx < 0) {
      out += value.slice(i);
      break;
    }
    const callStart = i + idx;
    if (callStart > 0 && /[A-Za-z0-9_-]/.test(value[callStart - 1])) {
      out += value.slice(i, callStart + 4);
      i = callStart + 4;
      continue;
    }
    out += value.slice(i, callStart);

    let k = callStart + 4;
    let parenDepth = 1;
    let quote = '';
    let firstComma = -1;
    while (k < value.length && parenDepth > 0) {
      const ch = value[k];
      if (quote) {
        if (ch === '\\') { k += 2; continue; }
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '(') {
        parenDepth++;
      } else if (ch === ')') {
        parenDepth--;
        if (parenDepth === 0) break;
      } else if (ch === ',' && parenDepth === 1 && firstComma < 0) {
        firstComma = k;
      }
      k++;
    }

    if (parenDepth !== 0) {
      out += value.slice(callStart);
      break;
    }

    const argsEnd = firstComma >= 0 ? firstComma : k;
    const varNameMatch = /^\s*(--[\w-]+)\s*$/.exec(value.slice(callStart + 4, argsEnd));
    const whole = value.slice(callStart, k + 1);
    if (!varNameMatch) {
      out += whole;
      i = k + 1;
      continue;
    }
    const varName = varNameMatch[1];

    // Cycle detection
    if (visited.has(varName)) {
      // Cycle detected: preserve the var() as-is per CSS spec
      out += whole;
    } else if (vars.has(varName)) {
      visited.add(varName);
      const resolved = resolveVarsWithCycleDetection(vars.get(varName)!, vars, depth + 1, visited);
      visited.delete(varName);
      out += resolved;
    } else if (firstComma >= 0) {
      // Use fallback
      visited.add(varName);
      const fallback = resolveVarsWithCycleDetection(value.slice(firstComma + 1, k).trim(), vars, depth + 1, visited);
      visited.delete(varName);
      out += fallback;
    } else {
      // No fallback, preserve as-is
      out += whole;
    }
    i = k + 1;
  }

  return out === value ? value : resolveVarsWithCycleDetection(out, vars, depth + 1, visited);
}

/**
 * Resolve `light-dark()` and `color-mix()` functions in color values.
 */
export function resolveModernColorFunctions(value: string, vars: Map<string, string>): string {
  // Resolve vars inside light-dark() and color-mix()
  let resolved = resolveVarsWithCycleDetection(value, vars);

  // light-dark(light, dark) - we can't determine which branch at build time,
  // so preserve it but resolve vars inside
  const lightDarkRegex = /light-dark\(([^)]+)\)/g;
  resolved = resolved.replace(lightDarkRegex, (match, inner) => {
    const parts = inner.split(',').map((p: string) => p.trim());
    if (parts.length === 2) {
      const light = resolveVarsWithCycleDetection(parts[0], vars);
      const dark = resolveVarsWithCycleDetection(parts[1], vars);
      return `light-dark(${light}, ${dark})`;
    }
    return match;
  });

  // color-mix(in space, color1, color2) - resolve vars inside
  const colorMixRegex = /color-mix\(([^)]+)\)/g;
  resolved = resolved.replace(colorMixRegex, (match, inner) => {
    return resolveVarsWithCycleDetection(`color-mix(${inner})`, vars);
  });

  return resolved;
}