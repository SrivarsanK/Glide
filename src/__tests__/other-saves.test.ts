// What the editor does with a save it did not make. The server's own messages go to the served script.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, test } from 'vitest';
import { DEFAULT_CONFIG, type ServerMessage } from '../../packages/core/src/index.js';
import { createSourceMapping } from '../../packages/overlay/src/source-mapping.js';
import { GlideServer } from '../../packages/server/src/ws-server.js';
import { constant, declarations, servedHistory, stagingAlone } from './editor-script.js';

const code = (...lines: string[]) => ['const App = () => (', '  <main>', ...lines.map(line => `    ${line}`), '  </main>', ');', ''].join('\n');
const [H1, P, B] = ['<h1>Title</h1>', '<p>One</p>', '<b>Two</b>'];

// Looked up once: each lookup searches the whole editor script.
let editorCode: string | undefined;
const served = () => (editorCode ??= `
  ${['pendingStampRemaps', 'elementsChanged', 'otherSaves', 'justSaved', 'selectOnRender', 'heldPageMessages', 'releasedRender', 'syncId', 'holdTimer'].map(constant).join('\n')}
  ${declarations('normalizePathSlash', 'registerSourceAlias', 'sameSourceFile', 'setFileDigest', 'getFileDigest', 'parseSource', 'isSourceMatch',
    'isSourceSelected', 'syncFileMetadata', 'shouldApplyTree', 'flushLiveEdits', 'flushPendingEdits', 'leaveVersion', 'enterVersion', 'setTreelessDigest', 'endSelection',
    'dropReferences', 'acceptTreeMessage', 'savedSource', 'trackStaleStamps', 'nameSelection', 'pageRendered', 'refreshSelectionPanels',
    'noteSave', 'acceptOwnSave', 'acceptOtherSave', 'holdPageMessage', 'releasePageMessages', 'renderSettled', 'applyTransactionMappings', 'acceptSelection', 'clearEditorSelection')}
  ${stagingAlone()}
  ${servedHistory()}`);

const roots: string[] = [];
afterEach(() => { roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })); });

/** An editor with App.tsx open, a server that reads the same file, and a page that still shows the first version. */
function setup(initial = code(H1, P, B)) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'glide-other-saves-')));
  roots.push(root);
  const file = path.join(root, 'App.tsx'), messages: ServerMessage[] = [];
  const server = new GlideServer(0, 5173, DEFAULT_CONFIG, root);
  server.broadcast = message => { messages.push(message); };
  const { mutations } = server as unknown as { mutations: { revisions: { observe(file: string, content: string): string } } };
  const context = vm.createContext({ createSourceMapping });
  const run = (script: string) => vm.runInContext(script, context);
  run(`
    const sourceMapping = createSourceMapping(), sourceFileAliases = new Map(), fileDigests = new Map(), ownerProofs = new Map(), selectionSnapshots = new Map();
    const _styleTimers = new Map(), posted = [], toasts = [], refreshed = [], agentWaits = new Set();
    let currentFile = 'App.tsx', selectedElement = null, selectedSources = [], selectedRects = [], selectedRect = null, glideClipboard = null;
    let selectedComputedStyles = null, selectedComputedSource = null, isPendingPositionUpdate = false, _pendingEdits = [], _editTimer = null;
    let clock = 0, waits = 0;
    let setTimeout = callback => { waits++; callback(); };
    const Date = { now: () => clock };
    const primaryPreview = () => ({ contentWindow: { postMessage(message) { posted.push(message.type); } } });
    const sourceProps = { request() { refreshed.push('props'); } }, layers = { requestAnswered() {}, highlight() {} };
    function clearOverlay() {} function showNoSelection() {} function commitFocusedField() {} function populatePropsFromComputed() {}
    function refreshCodePanel() { refreshed.push('code'); } function refreshAnimationPanel() { refreshed.push('animation'); }
    ${served()}
    function showToast(kind, message) { toasts.push(message); }
    const click = (source, extra) => acceptSelection({ source, rect: {}, computedStyles: {}, ...extra });
    const place = source => source ? source.split(':').slice(-3).filter(part => /^[0-9]+$/.test(part)).slice(0, 2).join(':') : null;
    const selected = () => place(selectedElement && selectedElement.source);
    const pick = source => { click(source); return selected(); };`);
  const receive = (message: ServerMessage) => {
    context.message = message;
    if (message.type === 'source-saved') run('acceptOtherSave(message)');
    if (message.type === 'tree') run('acceptTreeMessage(message)');
  };
  const deliver = () => { const heard = messages.splice(0); heard.forEach(receive); return heard; };
  run(`setFileDigest('App.tsx', '${mutations.revisions.observe(file, initial)}'); registerSourceAlias(${JSON.stringify(file.replace(/\\/g, '/'))}, 'App.tsx')`);
  return {
    run, receive, deliver, file,
    /** Another program saves the file, and the editor hears of it. */
    outside: (...lines: string[]) => { mutations.revisions.observe(file, code(...lines)); return deliver(); },
    /** It does not hear of this one. Gives the message about the save. */
    unheard: (...lines: string[]) => { mutations.revisions.observe(file, code(...lines)); return messages.splice(0).filter(({ type }) => type === 'source-saved'); },
  };
}

test('a selection and a copy follow lines that another program adds, and so does a click on the page before it renders them', () => {
  const { run, outside } = setup();
  run(`click('App.tsx:4:5'); glideClipboard = { source: 'App.tsx:3:5' }; refreshed.length = 0`);
  outside('<nav>Menu</nav>', H1, P, B);
  expect(run('[selected(), place(glideClipboard.source), refreshed.join()]')).toEqual(['5:5', '4:5', 'props,code,animation']);
  // The page still has the old stamps, where 5:5 is the last element.
  expect(run(`pick('App.tsx:5:5')`)).toBe('6:5');
  run('pageRendered()');
  expect(run(`pick('App.tsx:5:5')`)).toBe('5:5');
  expect(run('toasts')).toEqual([]);
});

test('an element that another program changed in place stays selected, and can be clicked at once', () => {
  const { run, outside } = setup();
  run(`click('App.tsx:4:5')`);
  outside(H1, '<p className="big">Uno</p>', B);
  expect(run('selected()')).toBe('4:5');
  // No stamp changes, so the page never reports this render.
  expect(run(`[pick('App.tsx:5:5'), pick('App.tsx:4:5')]`)).toEqual(['5:5', '4:5']);
  expect(run('toasts')).toEqual([]);
});

test('an element with another tag in the same place does not take over the selection', () => {
  const { run, outside } = setup();
  run(`click('App.tsx:4:5')`);
  outside(H1, '<b>Uno</b>', B);
  expect(run('[selected(), toasts]')).toEqual([null, ['App.tsx changed. Select the element again.']]);
  // No stamp changes, so the page never reports this render.
  run('clock += 2000');
  expect(run(`pick('App.tsx:4:5')`)).toBe('4:5');
});

test('an element stays selected when another program changes what is in it', () => {
  const { run, outside } = setup();
  run(`click('App.tsx:2:3')`);
  outside(H1, '<i>New</i>', '<p>Uno</p>', B);
  expect(run('[selected(), toasts.length]')).toEqual(['2:3', 0]);
});

test('the selection ends when nothing says where its element went, and a click on it waits for the page to render', () => {
  const { run, outside } = setup();
  run(`click('App.tsx:4:5'); glideClipboard = { source: 'App.tsx:4:5' }`);
  outside('<nav>Menu</nav>', H1, '<p>Uno</p>', B);
  expect(run('[selected(), glideClipboard, posted.join()]')).toEqual([null, null, 'glide:clear-selection']);
  expect(run('toasts')).toEqual(['App.tsx changed. Select the element again.']);
  expect(run(`[pick('App.tsx:4:5'), toasts.length]`)).toEqual([null, 2]);
  expect(run(`pick('App.tsx:3:5')`)).toBe('4:5');
  run('pageRendered()');
  expect(run(`pick('App.tsx:5:5')`)).toBe('5:5');
});

test('two lines that trade places: neither element is taken for the other', () => {
  const { run, outside } = setup();
  run(`click('App.tsx:4:5')`);
  outside(H1, B, P);
  expect(run(`[selected(), pick('App.tsx:4:5'), pick('App.tsx:5:5'), pick('App.tsx:3:5')]`)).toEqual([null, null, null, '3:5']);
  // The page ends up with the same stamps on other elements, so it never reports that render.
  run('clock += 2000');
  expect(run(`[pick('App.tsx:4:5'), pick('App.tsx:5:5')]`)).toEqual(['4:5', '5:5']);
});

test('a click that had to guess ends when the page renders the save after all, unless Glide has saved since', () => {
  for (const [since, kept] of [['', null], [`setFileDigest('App.tsx', 'own save')`, '4:5']] as const) {
    const { run, outside } = setup();
    outside('<nav>Menu</nav>', H1, '<p>Uno</p>', B);
    run('clock += 2000');
    expect(run(`pick('App.tsx:4:5')`)).toBe('4:5');
    run(`${since}; pageRendered()`);
    expect(run('selected()')).toBe(kept);
  }
});

test('a call site counts as part of the selection, and a drawn object is found again by its id', () => {
  let { run, outside } = setup();
  run(`click('Button.tsx:3:3', { owners: [{ source: 'App.tsx:4:5' }] })`);
  outside(H1, '<nav>Menu</nav>', '<p>Uno</p>', B);
  expect(run('selected()')).toBeNull();
  ({ run, outside } = setup());
  run(`selectedElement = { source: 'App.tsx:4:5', workspaceId: 'ws-1' }; selectedSources = ['App.tsx:4:5']`);
  outside(H1, '<nav>Menu</nav>', '<p>Uno</p>', B);
  expect(run('selectedElement.workspaceId')).toBe('ws-1');
});

test('a save this editor did not hear of ends every reference to the file, and live edits leave with the old version first', () => {
  const waiting = `_styleTimers.set('k', { timer: null, flush() { applied.push(getFileDigest('App.tsx')); } }); applied.length = 0; const first = getFileDigest('App.tsx')`;
  // Its tree is the first to tell.
  let { run, receive, unheard, outside, file } = setup();
  run(`click('App.tsx:3:5'); ${waiting}`);
  unheard('<nav>Menu</nav>', H1, P, B);
  const tree = { type: 'tree', file: file.replace(/\\/g, '/'), requestedFile: 'App.tsx', relativeFile: 'App.tsx', digest: 'a2', tree: [], workspaceObjects: [], generation: 1 } as const;
  receive(tree);
  expect(run(`[selected(), applied[0] === first, getFileDigest('App.tsx')]`)).toEqual([null, true, 'a2']);
  // The page may still show the lines from before, and a click in between ends once it renders.
  expect(run(`[pick('App.tsx:3:5'), pageRendered(), selected()]`)).toEqual(['3:5', undefined, null]);

  // The next save is the first to tell.
  ({ run, unheard, outside } = setup());
  run(`click('App.tsx:3:5'); ${waiting}`);
  unheard('<nav>Menu</nav>', H1, P, B);
  outside('<nav>Menu</nav>', '<hr />', H1, P, B);
  expect(run(`[selected(), applied[0] === first, pick('App.tsx:3:5')]`)).toEqual([null, true, null]);
});

test('what a save moves or deletes is not applied to references from before a save this editor did not hear of', () => {
  const undone = { type: 'source-saved', action: 'undo', success: true, transactionId: 'undone', operationResults: [],
    changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest: 'missed', newDigest: 'undone', revisionId: 'r' }], createdSourceIds: [], rewrittenSourceIds: [],
    selectionRemaps: [{ oldSourceId: 'App.tsx:3:5', oldHash: 'a', newHash: 'a', newDigest: 'undone', newCoordinates: { line: 5, column: 5 } }], deletedSourceIds: ['App.tsx:4:5'] } as const;
  const others = `acceptOtherSave(${JSON.stringify({ ...undone, actor: 'you' })})`;
  for (const [place, save] of [['3:5', others], ['4:5', others], ['4:5', `acceptOwnSave(${JSON.stringify(undone)})`]]) {
    const { run } = setup();
    run(`click('App.tsx:${place}'); glideClipboard = { source: 'App.tsx:${place}' }; agentWaits.add({ source: 'App.tsx:${place}' }); agentWaits.add({ source: 'Other.tsx:${place}' })`);
    run(save);
    expect(run('[selected(), glideClipboard, toasts]')).toEqual([null, null, ['App.tsx changed. Select the element again.']]);
    expect(run('Array.from(agentWaits, wait => !!wait.deleted)')).toEqual([true, false]);
  }
  // A drawn object is found again by its id.
  const { run } = setup();
  run(`selectedElement = { source: 'App.tsx:4:5', workspaceId: 'ws-1' }; selectedSources = ['App.tsx:4:5']; ${others}`);
  expect(run('[selectedElement && selectedElement.workspaceId, selectedSources.length]')).toEqual(['ws-1', 1]);
});

test('edits that still wait when another program rewrites their element leave first, with the version and element they were made on', () => {
  const { run, outside } = setup();
  run(`const first = getFileDigest('App.tsx'), left = []; transport.send = message => { left.push([message.line, message.hash, getFileDigest('App.tsx') === first]); };
    _pendingEdits.push({ source: 'App.tsx:3:5:aaaa', change: { type: 'text', value: 'Mine' } }); _editTimer = 1;
    const clearTimeout = () => {}; _styleTimers.set('k', { timer: 2, target: 'App.tsx:4:5:bbbb', flush() { const { line, hash } = parseSource(this.target); transport.send({ line, hash }); } })`);
  outside('<h1 id="other">Other</h1>', '<p id="other">Other</p>', B);
  expect(run('left')).toEqual([[4, 'bbbb', true], [3, 'aaaa', true]]);
  expect(run(`getFileDigest('App.tsx') === first`)).toBe(false);
});

test('a tree that was asked for in the background brings the version of its file, and does not open it', () => {
  const { run } = setup();
  const answer = (name: string, extra: object) => run(`acceptTreeMessage(${JSON.stringify({ type: 'tree', file: name, requestedFile: name, relativeFile: name, digest: 'c1', tree: [], workspaceObjects: [], generation: 1, ...extra })})`);
  expect([answer('Card.tsx', { background: true }), run(`getFileDigest('Card.tsx')`)]).toEqual([false, 'c1']);
  expect([answer('Card.tsx', {}), answer('App.tsx', { background: true })]).toEqual([true, true]);
});

describe('a comment pin belongs to the version it was placed on', () => {
  const pinned = (run: (script: string) => unknown) => run(`var canvasComments = [{ id: 'c', source: 'App.tsx:3:5' }], draftAnchor = { source: 'App.tsx:4:5' };
    var stored = JSON.stringify(canvasComments); const localStorage = { getItem: () => stored, setItem(key, value) { stored = value; } };
    const commentStore = { load: raw => JSON.parse(raw) }; var drawn = []; function renderComments() { drawn = canvasComments.map(isPinLost); } ${constant('foundNotes')} ${declarations('sameContent', 'isPinLost', 'isFoundPin', 'isPinChanged', 'isReplaced', 'canBeVersion', 'keepMarks', 'pinDigest', 'pinFile', 'datePins', 'noteVersions', 'loadComments', 'openComments', 'saveComments')}
    const pins = () => [...canvasComments, draftAnchor].map(pin => [place(pin.source), !!pin.gone])`);
  const placed = [['3:5', false], ['4:5', false]];
  const versionOf = ([message]: ServerMessage[]) => (message.type === 'source-saved' ? message.changedFiles[0].newDigest : '');

  test('the Apply bar warns as soon as the file of a staged edit turns out to have another version', () => {
    const { run } = setup();
    pinned(run);
    const label = () => run(`stagingBar['staging-count'].textContent`);
    run(`staging.stage('App.tsx:4:5', { type: 'text', value: 'Hi' })`);
    expect(label()).toBe('1 change staged');
    run(`setTreelessDigest('App.tsx', 'unheard')`);
    expect(label()).toBe('1 change staged. Apply may save none');
  });

  test('saves that started from other versions leave it alone, so it is right when its own version comes back', () => {
    const { run, unheard, outside } = setup();
    pinned(run);
    unheard('<nav>Menu</nav>', H1, P, B);
    // The line that is deleted held the menu, not the pinned heading.
    outside(H1, P, B);
    expect(run('pins()')).toEqual(placed);
    unheard('<nav>Menu</nav>', H1, P, B);
    outside('<hr />', '<nav>Menu</nav>', H1, P, B);
    outside('<nav>Menu</nav>', H1, P, B);
    expect(run('pins()')).toEqual(placed);
    outside(H1, P, B);
    expect(run('pins()')).toEqual(placed);
    // From here on it goes along again.
    outside('<nav>Menu</nav>', H1, P, B);
    expect(run('pins()')).toEqual([['4:5', false], ['5:5', false]]);
  });

  test('it stays detached when another program takes its lines out and puts them back, until its own version is back', () => {
    const { run, receive, unheard, outside, file } = setup();
    pinned(run);
    unheard(B);
    receive({ type: 'tree', file: file.replace(/\\/g, '/'), requestedFile: 'App.tsx', relativeFile: 'App.tsx', digest: versionOf(unheard(H1, P, B)), tree: [], workspaceObjects: [], generation: 1 });
    // The elements in these lines are other ones, so it does not go along with them.
    const lost = () => run('[...canvasComments, draftAnchor].map(isPinLost)');
    expect([run('pins()'), lost()]).toEqual([placed, [true, true]]);
    outside('<nav>Menu</nav>', H1, P, B);
    expect([run('pins()'), lost()]).toEqual([placed, [true, true]]);
    run(`setTreelessDigest('App.tsx', draftAnchor.digest)`);
    expect([run('pins()'), lost()]).toEqual([placed, [false, false]]);
  });

  test('it stays deleted when another program puts an equal element in its place, and goes along with no save after that', () => {
    const { run, outside } = setup();
    pinned(run);
    outside(P, B);
    expect(run('pins()')).toEqual([['3:5', true], ['3:5', false]]);
    outside(H1, P, B);
    const pins = () => run('[pins(), [...canvasComments, draftAnchor].map(isPinChanged)]');
    expect(pins()).toEqual([[['3:5', true], ['4:5', false]], [false, false]]);
    outside('<nav>Menu</nav>', H1, P, B);
    expect(pins()).toEqual([[['3:5', true], ['5:5', false]], [false, false]]);
  });

  test('it is marked when its text is back in another version, since a server that starts again can use the old name', () => {
    const { run, receive, unheard, outside } = setup();
    pinned(run);
    const note = `[{ id: 'c', source: 'App.tsx:3:5', digest: getFileDigest('App.tsx') }]`;
    // One write to the storage does for the version and the mark.
    run(`stored = JSON.stringify(${note}); loadComments();
      var writes = 0; const { setItem } = localStorage; localStorage.setItem = (key, value) => { writes++; setItem(key, value); }`);
    unheard(B);
    outside(H1, P, B);
    expect([run('JSON.parse(stored)[0].changed'), run('writes')]).toEqual([true, 1]);
    // A note that is still being written gets it too, also when it is the only one.
    const draft = () => run('[isPinLost(draftAnchor), draftAnchor.changed]');
    run(`stored = '[]'; loadComments(); draftAnchor = ${note}[0]`);
    unheard(B);
    outside(H1, P, B);
    expect(draft()).toEqual([true, true]);
    // Here the editor only hears of the version, with the tree.
    const text = (run(`getFileDigest('App.tsx')`) as string).split('~')[0];
    const hear = (digest: string) => receive({ type: 'tree', file: 'App.tsx', requestedFile: 'App.tsx', digest, tree: [], workspaceObjects: [], generation: 1 });
    run(`draftAnchor = ${note}[0]`);
    hear(`${text}~00000000`);
    expect(draft()).toEqual([true, true]);
    run(`stored = JSON.stringify(${note}); loadComments()`);
    hear(`${text}~11111111`);
    expect(run('[isPinLost(canvasComments[0]), JSON.parse(stored)[0].changed]')).toEqual([true, true]);
    // Without a mark in the name nobody knows whether these are the same elements.
    hear(text);
    expect([draft(), run('[isPinLost(canvasComments[0]), isPinChanged(canvasComments[0])]')]).toEqual([[false, true], [false, true]]);
  });

  test('it is marked once another program changed what stands there, and not when its element only moved', () => {
    const { run, outside } = setup();
    pinned(run);
    const marks = () => run('[...canvasComments, draftAnchor].map(pin => !!pin.changed)');
    outside('<nav>Menu</nav>', H1, P, B);
    expect(marks()).toEqual([false, false]);
    outside('<nav>Menu</nav>', '<h1>Other</h1>', P, B);
    expect([run('pins()'), marks()]).toEqual([[['4:5', false], ['5:5', false]], [true, false]]);
    outside('<nav>Menu</nav>', '<hr />', '<h1>Other</h1>', P, B);
    expect(marks()).toEqual([true, false]);
    // Its first line is still the same here, but what is in it is not.
    run(`stored = JSON.stringify([{ id: 'c', source: 'App.tsx:2:3', digest: getFileDigest('App.tsx') }])`);
    outside('<nav>Menu</nav>', '<hr />', '<h1>Other</h1>', '<p>Uno</p>', B);
    expect([run('pins()[0]'), marks()]).toEqual([['2:3', false], [true, true]]);
  });

  test('a tree with a version that no save led to does not make the pin part of that version', () => {
    const { run, unheard, outside, receive } = setup();
    pinned(run);
    const digest = versionOf(unheard('<nav>Menu</nav>', H1, P, B));
    receive({ type: 'tree', file: 'App.tsx', requestedFile: 'App.tsx', digest, tree: [], workspaceObjects: [], generation: 1 });
    expect(run('drawn')).toEqual([true]);
    outside(H1, P, B);
    expect(run('pins()')).toEqual(placed);
  });

  test('a missed save followed by one in which no element moved leaves it on its own version', () => {
    const { run } = setup();
    pinned(run);
    const saved = (oldDigest: string, newDigest: string, ids: object) => run(`acceptOtherSave(${JSON.stringify({ type: 'source-saved', actor: 'external', success: true, transactionId: newDigest,
      changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest, newDigest }], selectionRemaps: [], deletedSourceIds: [], createdSourceIds: [], rewrittenSourceIds: [], ...ids })})`);
    saved('missed', 'filled', { createdSourceIds: ['App.tsx:3:5', 'App.tsx:4:5'] });
    saved('filled', 'emptied', { deletedSourceIds: ['App.tsx:3:5', 'App.tsx:4:5'] });
    expect(run('pins()')).toEqual(placed);
  });

  test('a page that is opened again takes the notes as placed on the version it finds, except for deleted ones', () => {
    const { run, outside } = setup();
    pinned(run);
    run(`stored = JSON.stringify([{ id: 'c', source: 'App.tsx:3:5', digest: 'yesterday' }, { id: 'd', source: 'App.tsx:9:5', digest: 'yesterday', gone: true, reviveDigest: 'yesterday' }]);
      loadComments(); openComments()`);
    expect(run('drawn')).toEqual([false, true]);
    expect(run('canvasComments.map(isPinChanged)')).toEqual([true, false]);
    outside('<nav>Menu</nav>', H1, P, B);
    expect(run('pins().slice(0, 2)')).toEqual([['4:5', false], ['9:5', true]]);
    expect(run('canvasComments[1].digest')).toBe('yesterday');
  });

  test('a page that is opened again marks the notes whose file has another version than the one they were saved with', () => {
    const { run, outside, receive } = setup();
    pinned(run);
    run(`stored = JSON.stringify([['same', 'App.tsx', getFileDigest('App.tsx')], ['other', 'App.tsx', 'yesterday'], ['old', 'App.tsx', undefined], ['later', 'Card.tsx', 'c1'], ['never', 'Gone.tsx', 'g1'], ['older', 'Card.tsx', undefined]]
      .map(([id, file, digest]) => ({ id, source: file + ':3:5', digest }))); loadComments(); openComments()`);
    const marks = () => run('canvasComments.map(isPinChanged)');
    expect([marks(), run('canvasComments.map(isPinLost)')]).toEqual([[false, true, true, true, true, true], Array(6).fill(false)]);
    // The version of the other file comes later, and is the one the note was saved with.
    run('drawn = []');
    receive({ type: 'tree', file: 'Card.tsx', requestedFile: 'Card.tsx', background: true, digest: 'c1', tree: [], workspaceObjects: [], generation: 1 });
    expect([marks(), run('drawn.length')]).toEqual([[false, true, true, false, true, true], 6]);
    // An older Glide saved no version with a note. Then nobody can tell, also when the file was never changed.
    run(`stored = JSON.stringify([{ id: 'undated', source: 'Card.tsx:3:5' }, { id: 'unread', source: 'Late.tsx:3:5' }]); loadComments(); openComments()`);
    receive({ type: 'tree', file: 'Late.tsx', requestedFile: 'Late.tsx', background: true, digest: 'l1', tree: [], workspaceObjects: [], generation: 1 });
    expect([marks(), run('JSON.parse(stored).map(item => [item.digest, item.changed])')]).toEqual([[true, true], [[undefined, undefined], ['l1', true]]]);
  });

  test('a page that is opened again keeps the marks when the notes get the version of the next save', () => {
    const { run, outside } = setup();
    pinned(run);
    run(`stored = JSON.stringify([['same', getFileDigest('App.tsx')], ['other', 'yesterday'], ['old', undefined]]
      .map(([id, digest]) => ({ id, source: 'App.tsx:3:5', digest }))); loadComments(); openComments()`);
    const marks = () => run('canvasComments.map(isPinChanged)');
    expect(marks()).toEqual([false, true, true]);
    outside('<nav>Menu</nav>', H1, P, B);
    expect([marks(), run('canvasComments.map(item => place(item.source))')]).toEqual([[false, true, true], ['4:5', '4:5', '4:5']]);
  });

  test('a page that is opened again leaves the version of a note as it was when a save goes unheard after that', () => {
    const { run, unheard, receive } = setup();
    pinned(run);
    run(`stored = JSON.stringify([{ id: 'c', source: 'App.tsx:3:5', digest: 'yesterday' }]); loadComments(); openComments()`);
    const first = run(`getFileDigest('App.tsx')`), tree = (digest: unknown) =>
      receive({ type: 'tree', file: 'App.tsx', requestedFile: 'App.tsx', digest: digest as string, tree: [], workspaceObjects: [], generation: 1 });
    const pin = () => run('[JSON.parse(stored)[0].digest, isPinLost(canvasComments[0]), isPinChanged(canvasComments[0])]');
    expect(pin()).toEqual(['yesterday', false, true]);
    // Another tab reads the same notes. This one only guessed that the element is still in its place.
    tree(versionOf(unheard(B)));
    expect(pin()).toEqual(['yesterday', true, false]);
    tree(first);
    expect(pin()).toEqual(['yesterday', true, false]);
    tree('yesterday');
    expect(pin()).toEqual(['yesterday', false, false]);
  });

  test('a page that is opened again keeps the mark through a delete and its undo', () => {
    const { run } = setup();
    pinned(run);
    run(`stored = JSON.stringify([{ id: 'c', source: 'App.tsx:3:5', digest: 'yesterday' }, { id: 'd', source: 'App.tsx:3:5', digest: getFileDigest('App.tsx') }]); loadComments(); openComments()`);
    const first = run(`getFileDigest('App.tsx')`), saved = (oldDigest: unknown, newDigest: unknown, deletedSourceIds: string[], action?: string) => run(`acceptOtherSave(${JSON.stringify({ type: 'source-saved', actor: 'agent', success: true, action,
      transactionId: newDigest, changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest, newDigest }], selectionRemaps: [], deletedSourceIds, createdSourceIds: [], rewrittenSourceIds: [] })})`);
    saved(first, 'deleted', ['App.tsx:3:5']);
    expect(run('canvasComments.map(item => !!item.gone)')).toEqual([true, true]);
    // Text that a program puts back does not bring a note back, even when a server that started again calls it by the same name.
    saved('deleted', first, []);
    expect(run('canvasComments.map(item => !!item.gone)')).toEqual([true, true]);
    saved(first, 'deleted', []);
    saved('deleted', first, [], 'undo');
    expect(run('canvasComments.map(item => [!!item.gone, isPinChanged(item)])')).toEqual([[false, true], [false, false]]);
  });

  test('a note in a file whose version is not known yet gets the first one that comes', () => {
    const { run, receive } = setup();
    pinned(run);
    run(`stored = JSON.stringify([{ id: 'c', source: 'Card.tsx:3:5' }]); loadComments(); draftAnchor = { source: 'Card.tsx:4:5' }`);
    receive({ type: 'tree', file: 'Card.tsx', requestedFile: 'Card.tsx', background: true, digest: 'c1', tree: [], workspaceObjects: [], generation: 1 });
    expect(run('[canvasComments[0].digest, JSON.parse(stored)[0].digest, draftAnchor.digest, isPinChanged(canvasComments[0])]')).toEqual(['c1', 'c1', 'c1', false]);
  });

  test('a deleted note that a tab found keeps its version through a save that goes unheard, and comes back with Undo', () => {
    const { run, unheard, outside, receive } = setup();
    pinned(run);
    const placed = run(`getFileDigest('App.tsx')`);
    outside(P, B);
    run(`stored = JSON.stringify([{ id: 'c', source: 'App.tsx:3:5', digest: '${placed}', gone: true, reviveDigest: '${placed}' }]); loadComments(); openComments()`);
    const digest = versionOf(unheard(B));
    receive({ type: 'tree', file: 'App.tsx', requestedFile: 'App.tsx', digest, tree: [], workspaceObjects: [], generation: 1 });
    expect(run('[pins()[0], canvasComments[0].digest]')).toEqual([['3:5', true], placed]);
    outside(H1, P, B);
    expect(run('pins()[0]')).toEqual(['3:5', true]);
    run(`applyTransactionMappings({ success: true, action: 'undo', changedFiles: [{ path: 'App.tsx', oldDigest: getFileDigest('App.tsx'), newDigest: '${placed}' }], selectionRemaps: [] })`);
    expect(run('[pins()[0], canvasComments.map(isPinLost)]')).toEqual([['3:5', false], [false]]);
  });

  test('a tab that opens leaves the versions of the notes for one that has yet to hear of a save', () => {
    const late = setup(), opening = setup(code(H1, H1, P, B));
    [late, opening].forEach(({ run }) => pinned(run));
    // Another tab took the note along with this save and stored it.
    const [save] = late.unheard(H1, H1, P, B), notes = JSON.stringify([{ id: 'c', source: 'App.tsx:4:5', digest: versionOf([save]) }]);
    opening.run(`stored = ${JSON.stringify(notes)}; loadComments(); openComments()`);
    late.run(`stored = ${JSON.stringify(opening.run('stored'))}`);
    late.receive(save);
    expect(late.run('pins()[0]')).toEqual(['4:5', false]);
    // The one that opened follows the next save.
    opening.outside('<nav>Menu</nav>', H1, H1, P, B);
    expect(opening.run('pins()[0]')).toEqual(['5:5', false]);
  });

  test.each(['tree', 'save'])('a note that a tab found stays on the version the tab opened with, when a save goes unheard and a %s is the first to tell', first => {
    const { run, unheard, outside, receive } = setup();
    pinned(run);
    run(`stored = JSON.stringify([{ id: 'c', source: 'App.tsx:3:5', digest: getFileDigest('App.tsx') }]); loadComments(); openComments()`);
    const digest = versionOf(unheard('<nav>Menu</nav>', H1, P, B));
    if (first === 'tree') {
      receive({ type: 'tree', file: 'App.tsx', requestedFile: 'App.tsx', digest, tree: [], workspaceObjects: [], generation: 1 });
      expect(run('drawn')).toEqual([true]);
    }
    // The heading is on line 4 there, so what these lines hold now is not what the note is about.
    outside('<nav>Menu</nav>', '<hr />', H1, P, B);
    outside('<hr />', '<nav>Menu</nav>', '<hr />', H1, P, B);
    expect(run('pins()[0]')).toEqual(['3:5', false]);
    outside(H1, P, B);
    expect(run('[pins()[0], canvasComments.map(isPinLost)]')).toEqual([['3:5', false], [false]]);
  });

  test('it follows each save once, also when two saves have the same ID', () => {
    const { run } = setup();
    pinned(run);
    const saved = (oldDigest: string, newDigest: string, oldHash = '') => run(`acceptOtherSave(${JSON.stringify({ type: 'source-saved', actor: 'you', action: 'undo', success: true, transactionId: 'retried',
      changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest, newDigest }], deletedSourceIds: [], createdSourceIds: [], rewrittenSourceIds: [],
      selectionRemaps: [3, 4, 5, 6].map(line => ({ oldSourceId: `App.tsx:${line}:5`, oldHash, newHash: 'ab12', newDigest, newCoordinates: { line: line + 1, column: 5 } })) })})`);
    const first = String(run(`getFileDigest('App.tsx')`));
    saved(first, 'u1');
    // Another tab hears of the same save, with the notes that this one stored.
    const stored = run('stored');
    saved(first, 'u1');
    expect(run('stored')).toBe(stored);
    expect(run('pins()[0]')).toEqual(['4:5', false]);
    saved('u1', 'u2', 'ab12');
    expect(run('pins()[0]')).toEqual(['5:5', false]);
  });

  test('a tab that missed a save takes the place from a tab that heard it', () => {
    const { run, unheard, outside } = setup();
    pinned(run);
    const digest = versionOf(unheard('<nav>Menu</nav>', H1, P, B));
    run(`stored = JSON.stringify([{ id: 'c', source: 'App.tsx:4:5', digest: '${digest}' }])`);
    outside('<hr />', '<nav>Menu</nav>', H1, P, B);
    expect(run('pins()')).toEqual([['5:5', false], ['4:5', false]]);
  });
});

test('a render that waited while another save came can be from before that save, so what the save moved cannot be clicked until the next one', () => {
  const own = (moves: string) => `(() => {
    const message = { type: 'status', success: true, transactionId: 't', changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest: getFileDigest('App.tsx'), newDigest: 'own' }],
      createdSourceIds: ['App.tsx:4:5'], selectionRemaps: ${moves}.map(([from, line]) => ({ oldSourceId: 'App.tsx:' + from + ':5', oldHash: '', newHash: 'ab12', newDigest: 'own', newCoordinates: { line, column: 5 } })) };
    acceptOwnSave(message);
  })()`;
  for (const saver of ['outside', 'this tab']) {
    const { run, outside } = setup();
    run(`transport.pending = () => 0; transport.send = () => true;
      setTimeout = () => 0; var clearTimeout = () => {};
      function onPageMessage(event) {
        if (holdPageMessage(event)) return;
        if (event.data.type === 'glide:dom-tree') pageRendered(); else acceptSelection(event.data);
      }
      const page = (type, data) => onPageMessage({ data: { type: 'glide:' + type, rect: {}, computedStyles: {}, ...data } });
      click('App.tsx:4:5'); posted.length = 0;
      page('dom-tree', { rendered: true });`);
    if (saver === 'outside') outside(H1, '<nav>Menu</nav>', P, B);
    else run(own('[[3, 3], [4, 5], [5, 6]]'));
    // The page reports its selection again, on the line from before the save.
    run(`page('overlay', { source: 'App.tsx:4:5', refresh: true }); releasePageMessages()`);
    expect(run('[selected(), posted.join(), toasts.length]'), saver).toEqual(['5:5', '', 0]);
    expect(run(`[pick('App.tsx:3:5'), pick('App.tsx:4:5'), toasts.length]`), saver).toEqual(['3:5', null, 1]);
    // The next one came after the save.
    run(`page('dom-tree', { rendered: true }); releasePageMessages()`);
    expect(run(`[pick('App.tsx:4:5'), pick('App.tsx:5:5')]`), saver).toEqual(['4:5', '5:5']);
  }
});

test('a file first read right after a save: an element picked by its old line is dropped when the page renders', () => {
  for (const [wait, kept] of [[100, null], [2000, '3:5']] as const) {
    const { run, receive } = setup();
    run(`click('Card.tsx:3:5')`);
    receive({ type: 'tree', file: 'Card.tsx', relativeFile: 'Card.tsx', digest: 'c1', tree: [], workspaceObjects: [], generation: 1, justSaved: true });
    expect(run('selected()')).toBe('3:5');
    run(`clock += ${wait}; pageRendered()`);
    expect(run('selected()')).toBe(kept);
  }
});

test('an agent question waits for the page only when a save left an element unaccounted for', async () => {
  // Both change the paragraph. Only the second also moves it, so its old line can hold another element.
  for (const [lines, waits] of [[[H1, '<p>Uno</p>', B], false], [['<nav>Menu</nav>', H1, '<p>Uno</p>', B], true]] as const) {
    const { run, outside } = setup();
    outside(...lines);
    await run('renderSettled()');
    expect(run('waits > 0')).toBe(waits);
  }
});

test('saves that the page never reports are forgotten after a minute', () => {
  const { run, outside } = setup();
  for (let i = 0; i < 5; i++) { outside(H1, `<p>${i}</p>`, B); run('clock += 30_000'); }
  expect(run('otherSaves.length')).toBeLessThan(4);
});

test('an agent save carries the selection and staged edits along, and deletes the selected element without a message', () => {
  const { run } = setup();
  run(`click('App.tsx:4:5')`);
  const save = (moves: [string, string][], deleted: string[]) => `acceptOtherSave({ type: 'source-saved', actor: 'agent', success: true, transactionId: 't', operationResults: [],
    changedFiles: [{ path: 'App.tsx', relativePath: 'App.tsx', oldDigest: getFileDigest('App.tsx'), newDigest: getFileDigest('App.tsx') + '+', revisionId: '' }],
    selectionRemaps: ${JSON.stringify(moves)}.map(([from, to]) => ({ oldSourceId: 'App.tsx:' + from, oldHash: '', newHash: 'ab12', newDigest: getFileDigest('App.tsx') + '+',
      newCoordinates: { line: Number(to.split(':')[0]), column: Number(to.split(':')[1]) } })), deletedSourceIds: ${JSON.stringify(deleted.map(place => `App.tsx:${place}`))} })`;
  run(`staging.stage('App.tsx:4:5', { type: 'text', value: 'Hi' })`);
  run(save([['2:3', '2:3'], ['4:5', '3:5'], ['5:5', '4:5']], ['3:5']));
  expect(run('[selected(), saves()[0].slice(0, 2)]')).toEqual(['3:5', [3, 'ab12']]);
  run('toasts.length = 0');
  run(save([['2:3', '2:3'], ['4:5', '3:5']], ['3:5']));
  expect(run('[selected(), toasts.length]')).toEqual([null, 0]);
});
