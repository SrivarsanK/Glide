import type { WebSocket } from 'ws';
import { checkedAnimationSpec, type ClientMessage, type ClientMessages, type ServerMessage, type SourceChange, type SourceEdit, type VariantOption } from '@srivarsank/core';

/** Returns the value with its type proved, or throws an INVALID_MESSAGE that names the field. */
type Parser<T> = (value: unknown, at: string) => T;
/** One parser per field: a field added to the protocol does not compile until it is checked here. */
type Fields<T> = { [K in keyof T]-?: Parser<T[K]> };

function refuse(at: string, expected: string): never {
  throw new Error(`INVALID_MESSAGE: ${at} must be ${expected}.`);
}

const anything: Parser<unknown> = value => value;
const text: Parser<string> = (value, at) => typeof value === 'string' ? value : refuse(at, 'text');
const number: Parser<number> = (value, at) => typeof value === 'number' ? value : refuse(at, 'a number');
const flag: Parser<boolean> = (value, at) => typeof value === 'boolean' ? value : refuse(at, 'true or false');

// JSON has no undefined, so the editor's null means the field is absent.
const optional = <T>(parse: Parser<T>): Parser<T | undefined> => (value, at) => value === undefined || value === null ? undefined : parse(value, at);

const oneOf = <T extends string>(...allowed: T[]): Parser<T> => (value, at) =>
  allowed.find(item => item === value) ?? refuse(at, `one of ${allowed.join(', ')}`);

const list = <T>(parse: Parser<T>): Parser<T[]> => (value, at) =>
  Array.isArray(value) ? value.map((item, index) => parse(item, `${at}[${index}]`)) : refuse(at, 'a list');

function entries(value: unknown, at: string): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : refuse(at, 'an object');
}

const record = <T>(parse: Parser<T>): Parser<Record<string, T>> => (value, at) =>
  Object.fromEntries(Object.entries(entries(value, at)).map(([key, item]) => [key, parse(item, `${at}.${key}`)]));

/** Fields the protocol does not name pass through unread. */
const object = <T extends object>(fields: Fields<T>): Parser<T> => (value, at) => {
  const parsed = entries(value, at);
  for (const [key, parse] of Object.entries<Parser<unknown>>(fields)) {
    const field = parse(parsed[key], `${at}.${key}`);
    if (field === undefined) delete parsed[key];
    else parsed[key] = field;
  }
  return parsed as T;
};

const requestId = optional((value, at) => typeof value === 'number' ? value : text(value, at));
const transactionId = optional(text);
const stepName = object({ id: text, timestamp: number });
// The page reports whatever a component's displayName holds, so one that is not text counts as no name.
const componentName: Parser<string | undefined> = value => typeof value === 'string' ? value : undefined;
const digests = optional(record(text));
const position = optional(oneOf('before', 'after'));
const placement = optional(oneOf('inside', 'after'));
const variant = object<VariantOption>({ group: text, option: text });

const mutationScope = {
  breakpoint: optional(text),
  pseudoState: optional(text),
  authoringRepresentation: optional(oneOf('tailwind', 'inline')),
};
const target = { file: text, line: number, column: number, hash: optional(text), expectedDigest: optional(text) };
const insertionPoint = { transactionId, placement, siblingId: optional(text), position };

const structuralFields = {
  source: optional(text), sources: optional(list(text)), parentId: optional(text), siblingId: optional(text), position,
  newIndex: optional(number), action: optional(text), elementType: optional(text), width: optional(number), height: optional(number),
  x: optional(number), y: optional(number), detached: optional(flag), workspaceId: optional(text), tagName: optional(text),
  attributes: optional(record<string | true | null>((value, at) => value === true || value === null ? value : text(value, at))),
  drawn: optional(flag), axis: optional(text), x1: optional(number), y1: optional(number), x2: optional(number), y2: optional(number),
  sides: optional(number), inner: optional(number), anchors: optional(text), name: optional(text), markup: optional(text), placement,
  pageTransition: optional(oneOf('dissolve', 'none')),
};

const classTarget: Parser<NonNullable<SourceChange['classTarget']>> = (value, at) => {
  const kind = oneOf('element', 'cva-base', 'cva-variant', 'css-class')(entries(value, at).kind, `${at}.kind`);
  if (kind === 'element') return { kind };
  if (kind === 'css-class') return { kind, className: text(entries(value, at).className, `${at}.className`) };
  const definition = text(entries(value, at).definition, `${at}.definition`);
  return kind === 'cva-base' ? { kind, definition } : { kind, definition, ...variant(value, at) };
};

const change = object<SourceChange>({
  ...structuralFields, ...mutationScope,
  type: text, property: optional(text), value: anything, scope: optional(text), layoutPosition: optional(text),
  classTarget: optional(classTarget), variant: optional(variant), token: optional(text), tokens: optional(record(text)),
  animationEffect: optional(object<NonNullable<SourceChange['animationEffect']>>({
    spec: checkedAnimationSpec, format: oneOf('tailwind-v4', 'tailwind-v3', 'css'),
  })),
});

const sourceEdit: Fields<SourceEdit> = { ...target, ...mutationScope, operationId: optional(text), sideEffectDigests: digests, ifUnchanged: optional(flag), change };

const structuralEdit: Fields<ClientMessages['insert']> = {
  ...structuralFields, ...mutationScope, transactionId, operationId: optional(text), file: text, expectedDigest: optional(text),
  sourceId: optional(text), targetId: optional(text), groupId: optional(text), newParentId: optional(text), selectedIds: optional(list(text)),
};

/** What an authenticated editor may send. The handshake reads `hello` itself. */
type RequestType = Exclude<keyof ClientMessages, 'hello'>;

const REQUESTS: { [T in RequestType]: Fields<ClientMessages[T]> } = {
  'resolve-source': { requestId, source: optional(text), tagName: optional(text), frames: anything, fileName: anything, lineNumber: anything, columnNumber: anything },
  theme: { transactionId, kind: oneOf('color', 'font'), name: text, value: text, mode: optional(oneOf('dark')), expectedDigest: optional(text), sideEffectDigests: digests },
  edit: { ...sourceEdit, transactionId },
  'batch-edit': { batchId: optional(text), transactionId, edits: list(object(sourceEdit)) },
  insert: structuralEdit,
  reorder: structuralEdit,
  reparent: structuralEdit,
  group: structuralEdit,
  ungroup: structuralEdit,
  arrange: structuralEdit,
  'agent-query-result': { id: number, result: anything },
  'list-routes': {},
  'get-tree': { file: optional(text), background: optional(flag) },
  'get-element-source': { requestId, file: optional(text), line: number, column: number, source: optional(text), includeFile: optional(flag) },
  'clipboard-paste': { ...target, ...insertionPoint, kind: oneOf('svg', 'html', 'text', 'image-url'), content: optional(text), url: optional(text), alt: optional(text) },
  'list-assets': { requestId },
  'insert-asset': { ...target, ...insertionPoint, webUrl: text, alt: optional(text), width: optional(number), height: optional(number) },
  'inspect-animation': { requestId, file: text, line: number, column: number, source: optional(text) },
  'apply-animation': { ...target, transactionId, animation: anything, authoringRepresentation: mutationScope.authoringRepresentation },
  'inspect-props': { requestId, file: text, line: number, column: number, expectedDigest: optional(text) },
  'inspect-scopes': { requestId, levels: list(object({ file: text, line: number, column: number, name: componentName, props: optional(record(anything)) })) },
  resolve_component: { file: optional(text), componentName: text, openInEditor: optional(flag) },
  open_component: { file: optional(text), line: optional(number), column: optional(number) },
  'git-branch-create': { branchName: text, projectDir: optional(text) },
  'git-branch-finalize': { commitMessage: text },
  'git-branch-publish': {},
  'set-target-port': { port: anything },
  undo: { transactionId, entry: optional(stepName) },
  UNDO: { transactionId, entry: optional(stepName) },
  redo: { transactionId, entry: optional(stepName) },
  REDO: { transactionId, entry: optional(stepName) },
  JUMP_TO_HISTORY: { transactionId, index: optional(number), stack: optional(list(stepName)) },
  GET_HISTORY: {},
  sync: { requestId },
};

/** Check the shape and size limits every message shares, before anything reads it. */
export function parseEnvelope(value: unknown): { type: string; [field: string]: unknown } {
  const message = value as { type?: unknown } | null;
  if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.type !== 'string' || message.type.length > 64) {
    throw new Error('INVALID_MESSAGE: A message needs an object and a type.');
  }
  const inspect = (item: unknown, depth: number): void => {
    if (depth > 16) throw new Error('INVALID_MESSAGE: The message is too deeply nested.');
    if (!item || typeof item !== 'object') return;
    // A jump names every row of History: up to 1,000 for each of the three actors.
    if (Object.keys(item).length > 3000) throw new Error('INVALID_MESSAGE: The message has too many items.');
    for (const [key, child] of Object.entries(item)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('INVALID_MESSAGE: Reserved property name.');
      inspect(child, depth + 1);
    }
  };
  inspect(message, 0);
  return message as { type: string };
}

export function parseRequest(message: { type: string }): ClientMessage<RequestType> {
  if (!Object.hasOwn(REQUESTS, message.type)) throw new Error(`Unsupported message type: ${message.type}`);
  const type = message.type as RequestType;
  return object(REQUESTS[type] as Fields<object>)(message, type) as ClientMessage<RequestType>;
}

export function sendMessage(ws: WebSocket, message: ServerMessage): void {
  ws.send(JSON.stringify(message));
}
