import { GlideConfig, DEFAULT_CONFIG, trustedWindowMessage, trustedArtboard, artboardMessageAction, createFrameQueries, fitScreenshot, exportMarkup, drawExport, createCodeHighlighter } from '@srivarsank/core';
import { createSourceMapping } from './source-mapping.js';
import { createComments } from './comments.js';
import { createMutationTransport } from './mutation-transport.js';
import { createSourceProps } from './source-props.js';
import { createMutationScope } from './mutation-scope.js';
import { parsePixels, formatComputedLineHeight, formatCssLength } from './css-length.js';
import { createInteractions } from './interactions.js';
import { createSelectionFeedback } from './selection-feedback.js';
import { createWorkspaceCanvas } from './workspace-canvas.js';
import { getEditorBaseStyles } from './editor-base-styles.js';
import { getEditorBodyMarkup } from './editor-markup.js';
import { snapArtboard, placeArtboard, readArtboardLayout } from './artboard-layout.js';
import { createEditorNavigation } from './editor-navigation.js';
import { previewWidths } from './previews.js';
import { routeParams, fillRoute } from './artboards.js';
import { createLayerSeparation } from './layer-separation.js';
import { resolveLivePreviewUrl } from './live-preview.js';
import { createPixelIcons } from './pixel-icons.js';
import { createUpdateUI } from './update-ui.js';
import { createStudioShell, computeLineDiff } from './studio-shell.js';

/**
 * The served editor. `hosted` means the dev server itself serves the editor at
 * /__glide/, so the app loads from the same origin and the socket is /__glide/ws;
 * otherwise the app loads through Glide's proxy and the socket is at the root.
 */
export function getEditorHTML(config: GlideConfig = DEFAULT_CONFIG, sessionToken = '', options: { hosted?: boolean; projectKey?: string } = {}): string {
  // Artboard layout and workspace layer flags are kept per project; the key is a hash the server gives, never a path.
  const projectSuffix = /^[a-f0-9]{1,64}$/.test(options.projectKey || '') ? options.projectKey : 'default';
  const artboardLayoutKey = 'glide_artboards:' + projectSuffix;
  const layerWorkspaceKey = 'glide_layer_workspace_v1:' + (projectSuffix !== 'default' ? projectSuffix : String(Number(config.targetPort) || 5173));
  const appBase = options.hosted ? '' : '/__glide_proxy__';
  const socketPath = options.hosted ? '/__glide/ws' : '';
  return `
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="UTF-8">
        <title>Glide — Code-Native Visual Designer</title>
        <link rel="icon" type="image/png" href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQgAAADoCAYAAAATxXrJAAAFo0lEQVR42u3dIU5rQRSA4ZomrAAUu0OwAiSCBSAIEomoQBMWgEAjSYPqGiDBtDuYSZnOnTkz358ced8LhzsfZtKuVpIkSZIkSZIkSZIkSeqi9fpsb/4/3iABwgBCgDCAkAABCAkQgJAAAQgJEICQAAEIqR8AVFZrQJ43r/vUOAECBCAAIUAAAhACBCAAIUAAAhACBCAAIUAAAhAChAChmQD4+f0zBZOr9gHO/f8AAgQgAAEIAQIQgBAgAAEIAQIQgBAgAAEIAQIQgBAgDCAAAQCzFCClB7z18wKEAYQAYQABCEAYQAACEIAABCAAAQhAAAIQgAAEIAQIQABCpwTia7tLTu0DEP2Lb3rfnxMgQAACEAIEIAAhQAACEAIEIAAhQAACEAIEIAAhQAACEIrU1fXNPjXRX/Dzi8vk5H7+0udHBwIwgAAEIAABCEAAAhACBCAAIUAAAhACBCAAIUAAAhACBCAAoZ4AyB2A6C94bQBG318pEAABBCAAAQhAAAIQgAAEIAABCEAAAhCAECAAAQgBAhCAECAAAQidMhd97K8lEA+PT8kBCCAAAQhAAAIQgAAEIABhf4AABCDsDxCAAIT9AQIQXnD7A4S84IAAhFyUWg4I+6sLRC6AAAIQgAAEIAABCEAAAhCAAAQgAGF/gAAEIOwPEIAAhP0BAhBecPsDhJa86HN7d5+czctb0bx/fCYn+kWp6PsrBWL7vUsOQAABCEAAAhCAAAQgAAEIQAACEICwP0AAAhD2BwhAAML+AAEIL7j9AUJLXvQZHQj7awsEQAABCEAAAhCAAAQgAAEIQAACEICwP0AAAhD2BwhAAML+AAEIL7j9AQIQLvq4KDULEADxggMCEIAABCAAAQhAAAIQgAAEIAABCEAAAhCAAAQg7A8QgACE/QFiLiBc9LG/mYEAiBccEIAAhBccEIAABCAAAQhAAAIQgAAEIAABCEAAAhCAAAQgAGF/gBgLiNkv+vQ+gNh1PcMDAghAAAIQgAAEIAABCEAAAhCAAAQgAAEIQAACEIAABCAAAQhAAAIQwYCIftHHAAIggDCAAAQgDCAAAQhAAAIQgAAEIAABCEAAAhCAAAQgAAEIQAACEIA41UUpgAACEAMDAghAAAIQgDCAAAQgDCAAAQgDCEAAAhCAAAQgAAEIQAACEIAARDAgSgFoDcjoA4jYB7x21QEBBCAAAQhAAAIQgAAEIAABCEAAAhCAAAQgAAEIQAACEIAABCAAAYhgQNQGoDYgo48vzol9kan1AAIQgAAEIAABCEAAAhCAAAQgAAEIQAACEIAABCAAAQhAAAIQgADEbEDUBqT1gqIDCIj0Ac49X/rvh//iG0AAAhCAAAQgAAEIQAACEIAABCAAAQhAAAIQgAAEIAABCEAAAhCAAMRRRX/BWwMCiLIDXvoHBCCAAAQgAAEIQAACEIAABCAAAQhAAAIQgAAEIAABCEAAAhCAAAQgAAGIkYDwgTF9A9H7RS1AAAIQgAAEIAABCEAAAhCAAAQgAAEIQAACEIAABCAAAQhAAAIQgABErHq/6GPKJvf7qX1AWx8ggADCAAIQgDCAAAQgDCAAAQgDCEAAwiEFBCAAAQhAAAIQgAAEIMYCYvQPRAFAXQBGv+gHCEAAAhCAAAQgAAEIQBhAAAIQBhCAAIRDDghAAAIQgAAEIAABCEDEAiL6F8cYAPQMSPj9AwIQAgQgAAEIQADCAAIQgDCAAAQgAAEIQAACEIAABCAAAQhADPaBML0DYgDQEojpvxgHEIAABCAAAQgBAhCAECAAYQABCEAYQAACEAYQgAAEIAABCIB4/ojnHVEBwvOAECA8DwgBwgEHhADhgANCgHDAASEBAhASIAAhAQQAEiAAIQECEBIgACEBAhCAECAAAQgBAhCAkAABCEmSJEmSJEmSJEmSJKnTDpQg4l5R9IPAAAAAAElFTkSuQmCC">
        <style>
${getEditorBaseStyles(config)}
        </style>
      </head>
      <body>
${getEditorBodyMarkup(config)}

        <script>
          // ═══════════════════════════════════════════════════════════════
          // STATE
          // ═══════════════════════════════════════════════════════════════
          const pixelIcons = (${createPixelIcons.toString()})();
          function hydrateIcons(root) {
            pixelIcons.hydrate(root);
          }
          let socket = null;
          let studioShell = null;
          let sourceTransport = null;
          const selectionFeedback = (${createSelectionFeedback.toString()})(
            document.getElementById('source-mapping-error'), document.getElementById('props-content'));
          const mutationScope = (${createMutationScope.toString()})(() => ({
            breakpoint: document.getElementById('edit-breakpoint').value,
            pseudoState: document.getElementById('edit-pseudo-state').value,
            authoringRepresentation: document.getElementById('edit-representation').value || undefined
          }));
          const sourceMapping = (${createSourceMapping.toString()})();
          const commentStore = (${createComments.toString()})();
          let currentFile = null;
          let selectedElement = null;
          // Where class edits for the selection are written: its definition, a usage, or a cva variant.
          let editScope = null;
          let editScopeKey = '';
          let editScopeRequest = 0;
          const sourceProps = (${createSourceProps.toString()})({
            container: document.getElementById('source-props'),
            selected: () => selectedElement?.source || null,
            parse: source => sourceMapping.parse(source, currentFile),
            digest: file => getFileDigest(file),
            send: message => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); },
            edit: (source, change, digest) => {
              if (stagingModeActive) { stageEdit(source, change, selectedElement ? selectedElement.source : source); return; }
              const parsed = parseSource(source);
              if (parsed && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'edit', ...parsed, expectedDigest: digest, change }));
            }
          });
          let selectedRect = null;
          let selectedComputedStyles = null;
          // The element the computed styles and the inspector's tag describe; a deselection can leave them behind.
          let selectedComputedSource = null;
          const componentRootSources = new Set();
          let currentGeneration = 0;
          const expandedNodeIds = new Set();

          // Phase 2 state
          let gridVisible = false;
          let guidesVisible = true;
          let guides = []; // Array of { axis: 'x' | 'y', position: number }
          let activeBranch = null;
          let draggingGuide = null;
          let altPressed = false;
          let isAspectLocked = false;
          let isFlippedH = false;
          let isFlippedV = false;

          // Clipboard state
          let glideClipboard = null; // { source: string }

          function findNodeBySource(nodes, source) {
            for (const node of nodes) {
              const nodeSource = convertNodeIdToSource(node.id, currentFile);
              if (isSourceMatch(nodeSource, source)) return node;
              if (node.children) {
                const found = findNodeBySource(node.children, source);
                if (found) return found;
              }
            }
            return null;
          }

          function findAncestors(nodes, targetId, path = []) {
            for (const node of nodes) {
              if (node.id === targetId) {
                return path;
              }
              if (node.children) {
                const found = findAncestors(node.children, targetId, [...path, node.id]);
                if (found) return found;
              }
            }
            return null;
          }
          let selectedSources = [];
          let selectedRects = [];
          // Per-source inspector snapshot so Shift-deselect restores the remaining element's label, styles, text, and owners.
          const selectionSnapshots = new Map();
          let hoveredElement = null;
          let hoveredRect = null;
          let currentTool = 'select';
          let isDrawingShape = false;
          let drawStart = { x: 0, y: 0 };
          let zoomLevel = 1.0;
          let panX = 0, panY = 0;
          let isPanning = false, panStart = {x:0,y:0};
          let lockedIds = new Set();
          let hiddenIds = new Set();

          let gradType = 'linear';
           let isResizing = false;
          let isDragging = false;
          let isPendingPositionUpdate = false;
          let resizeDir = '';
          let resizePointerId = null;
          let startPointerX = 0;
          let startPointerY = 0;
          let startRect = null;
          let resizeInitialLeft = 0;
          let resizeInitialTop = 0;
          let resizeFinalW = 0;
          let resizeFinalH = 0;

            let leftSidebar = null;
            let rightSidebar = null;
            let btnLeft = null;
            let btnRight = null;

            function toggleLeft() {
              if (!leftSidebar) return;
              const isCollapsed = leftSidebar.classList.toggle('collapsed');
              if (btnLeft) btnLeft.classList.toggle('active', !isCollapsed);
            }

            function toggleRight() {
              if (!rightSidebar) return;
              const isCollapsed = rightSidebar.classList.toggle('collapsed');
              if (btnRight) btnRight.classList.toggle('active', !isCollapsed);
            }

           const iframeWidth = { current: 1440 };
          let breakpointsOn = false;
          // Pages the user added as artboards: { id, template, path, width, height (0 = fit content), scheme }. Editor state only.
          let routeArtboards = [], routeArtboardSeq = 0, knownRoutes = [];
          const MAX_ROUTE_ARTBOARDS = 12;
          let projectBreakpoints = null;
          let displaced = null;
          let mirrorFollowPrimary = false;
          ${previewWidths.toString()}
          ${routeParams.toString()}
          ${fillRoute.toString()}
          ${snapArtboard.toString()}
          ${placeArtboard.toString()}
          ${readArtboardLayout.toString()}
          // Where artboards sit and the pages the user added are workspace state: saved for this project in this browser, never in source.
          const ARTBOARD_LAYOUT_KEY = ${JSON.stringify(artboardLayoutKey)};
          const ARTBOARD_GAP = 60;
          let artboardPositions = Object.create(null);
          {
            let saved = null;
            try { saved = localStorage.getItem(ARTBOARD_LAYOUT_KEY); } catch (e) {}
            const layout = readArtboardLayout(saved, MAX_ROUTE_ARTBOARDS);
            routeArtboards = layout.routes; routeArtboardSeq = layout.seq; artboardPositions = layout.positions;
          }
          function saveArtboardLayout() {
            const routes = routeArtboards.map(art => ({ id: art.id, template: art.template, path: art.path, width: art.width, height: art.height, scheme: art.scheme }));
            try { localStorage.setItem(ARTBOARD_LAYOUT_KEY, JSON.stringify({ version: 1, seq: routeArtboardSeq, routes, positions: artboardPositions })); } catch (e) {}
          }
          // A change to the page artboards is one save and one render.
          function commitArtboards() {
            saveArtboardLayout();
            renderBreakpointMirrors();
          }
          // ── ARTBOARDS (E1b) ─────────────────────────────────────────────
          // The page is the first artboard and each breakpoint mirror another. All are real pages with
          // the bridge in them, trusted one by one (trustedArtboard) and never added by a message. The
          // editing stage (selection, handles, guides, tools) sits on one of them, the active artboard,
          // and moves when a click selects somewhere else. primaryPreview() is the active artboard;
          // homePreview() is the page itself, which owns the route, the viewport size and Preview.
          var activeArtboard = null;
          const STAGE_IDS = ['grid-overlay', 'iframe-blocker', 'draw-preview', 'overlay-svg', 'comments-container', 'asset-drop-shield'];
          function homePreview() {
            return document.getElementById('app-iframe');
          }
          function primaryPreview() {
            return activeArtboard && activeArtboard.isConnected ? activeArtboard : homePreview();
          }
          // The stage stays where it is during a gesture, another tool or a pan.
          function stageLocked() {
            return isDragging || isResizing || currentTool !== 'select' || spaceHeld;
          }
          function artboardFrames() {
            const host = document.getElementById('breakpoint-mirrors');
            return [homePreview()].concat(host ? Array.from(host.querySelectorAll('iframe.breakpoint-mirror')) : []);
          }
          // What the editor holds for a page it embeds: the canvas zoom, snapping and guides.
          function syncArtboard(frame) {
            const win = frame && frame.contentWindow;
            if (!win) return;
            win.postMessage({ type: 'glide:set-zoom', zoom: zoomLevel }, '*');
            win.postMessage({ type: 'glide:set-snap-object', enabled: snapObjectEnabled }, '*');
            win.postMessage({ type: 'glide:set-snap-pixel', enabled: snapPixelEnabled }, '*');
            win.postMessage({ type: 'glide:update-component-roots', roots: Array.from(componentRootSources) }, '*');
            win.postMessage({ type: 'glide:update-user-guides', guides: guides }, '*');
            // A page that reloaded has lost the scheme it was given.
            if (frame.dataset && frame.dataset.scheme && frame.dataset.scheme !== 'auto') win.postMessage({ type: 'glide:set-color-scheme', scheme: frame.dataset.scheme }, '*');
            if (typeof syncArtboardLayerFlags === 'function') syncArtboardLayerFlags(frame);
          }
          function clearEditorSelection() {
            isPendingPositionUpdate = false;
            selectedSources = [];
            selectedRects = [];
            selectionSnapshots.clear();
            selectedElement = null;
            selectedRect = null;
            selectedComputedStyles = null;
            selectedComputedSource = null;
            clearOverlay();
            showNoSelection();
            document.querySelectorAll('.layer-item').forEach(item => item.classList.remove('active'));
          }
          function activateArtboard(frame) {
            const previous = primaryPreview();
            const stage = frame && frame.parentElement;
            if (!stage || frame === previous) return;
            // A value being typed belongs to the selection it began on.
            commitFocusedField();
            // The selection and its handles are measured in one artboard's pixels, so another artboard starts afresh.
            if (previous && previous.contentWindow) previous.contentWindow.postMessage({ type: 'glide:clear-selection' }, '*');
            clearEditorSelection();
            hoveredElement = null;
            hoveredRect = null;
            const from = document.getElementById('frame-wrapper');
            if (from) from.removeAttribute('id');
            stage.id = 'frame-wrapper';
            STAGE_IDS.forEach(id => { const part = document.getElementById(id); if (part) stage.appendChild(part); });
            activeArtboard = frame === homePreview() ? null : frame;
            syncArtboard(frame);
            highlightMirrors();
            drawRulers();
            if (typeof expandedArtboards !== 'undefined') {
              const activatedKey = frame === homePreview() ? 'home' : ((frame.dataset && frame.dataset.key) || 'home');
              expandedArtboards.add(activatedKey);
              if (frame !== homePreview() && typeof requestArtboardTree === 'function' && typeof artboardTrees !== 'undefined' && !(artboardTrees.get(activatedKey) || []).length) {
                requestArtboardTree(frame);
              }
            }
            if (typeof renderLayersTree === 'function' && typeof layerTree !== 'undefined' && layerTree !== null) {
              renderLayersTree(layerTree);
            }
            if (typeof syncLivePreview === 'function') syncLivePreview();
          }
          function mirrorItems() {
            const all = previewWidths(projectBreakpoints);
            const primary = iframeWidth.current;
            const list = [];
            if (displaced && displaced.width !== primary && !all.some(item => item.width === displaced.width)) list.push(displaced);
            all.forEach(item => { if (item.width !== primary) list.push(item); });
            return list.slice(0, 3);
          }
          function proxyPath(href, assigned) {
            try {
              const ready = new URL(href, window.location.href);
              const current = new URL(assigned || window.location.href, window.location.href);
              const readyPath = ready.pathname + ready.search + ready.hash;
              const currentPath = current.pathname + current.search + current.hash;
              if (assigned && readyPath === currentPath && ready.origin === current.origin) return assigned;
              const prefix = ${JSON.stringify(appBase)};
              if (assigned && ready.origin === current.origin) {
                if (prefix && readyPath !== prefix && readyPath.indexOf(prefix + '/') !== 0) return assigned;
                return current.origin === window.location.origin ? readyPath : ready.href;
              }
              if (prefix && current.origin === window.location.origin) {
                return (readyPath === prefix || readyPath.indexOf(prefix + '/') === 0) ? readyPath : prefix + readyPath;
              }
              return assigned;
            } catch (err) {
              return assigned;
            }
          }
          function mirrorPageSrc() {
            const primary = homePreview();
            const assigned = (primary && primary.getAttribute('data-glide-src')) || '';
            if (mirrorFollowPrimary || !lastBridgeHref) return assigned;
            return proxyPath(lastBridgeHref, assigned);
          }
          // The selected element glows in every artboard but the one it is selected in.
          function highlightMirrors() {
            const frames = artboardFrames();
            if (frames.length < 2) return;
            const source = selectedElement && selectedElement.source ? selectedElement.source : '';
            const active = primaryPreview();
            frames.forEach(frame => {
              if (frame && frame.contentWindow) frame.contentWindow.postMessage({ type: 'glide:highlight', source: frame === active ? '' : source }, '*');
            });
          }
          function syncMirrorSrc() {
            const next = mirrorPageSrc();
            const primary = homePreview();
            if (primary && next && !mirrorFollowPrimary) primary.setAttribute('data-glide-src', next);
            const host = document.getElementById('breakpoint-mirrors');
            if (!host || !next) return;
            host.querySelectorAll('iframe.breakpoint-mirror:not([data-kind="route"])').forEach(frame => {
              if (frame.getAttribute('data-glide-src') !== next) {
                frame.setAttribute('data-glide-src', next);
                frame.src = next;
              }
            });
            if (typeof syncLivePreview === 'function') syncLivePreview();
          }
          // Every artboard but the page: the breakpoint previews of D3 (the page's route at other widths, while the
          // Breakpoints button is on) and the pages the user added. One list, one renderer.
          function artboardSpecs() {
            const specs = breakpointsOn ? mirrorItems().map(item => ({ kind: 'breakpoint', key: 'bp:' + item.name + ':' + item.width,
              name: item.name, width: item.width, height: 0, scheme: 'auto' })) : [];
            routeArtboards.forEach(art => specs.push({ kind: 'route', key: 'route:' + art.id, id: art.id, name: art.path, path: art.path, width: art.width, height: art.height, scheme: art.scheme }));
            return specs;
          }
          // A route of the page's own app, on the page's own origin: the origin is taken from the page, never from the route.
          function routeSrc(path) {
            try {
              const home = homePreview();
              const anchor = (home && (home.src || home.getAttribute('data-glide-src'))) || '';
              if (!anchor || typeof path !== 'string' || path.charAt(0) !== '/' || path.charAt(1) === '/' || path.indexOf('\\\\') >= 0) return null;
              const base = new URL(anchor, window.location.href);
              if (base.origin === 'null') return null;
              const prefix = ${JSON.stringify(appBase)};
              if (prefix && base.pathname !== prefix && base.pathname.indexOf(prefix + '/') !== 0) return null;
              const src = base.origin + prefix + path;
              const parsed = new URL(src);
              if (parsed.origin !== base.origin) return null;
              if (prefix && parsed.pathname !== prefix && parsed.pathname.indexOf(prefix + '/') !== 0) return null;
              return src;
            } catch (err) { return null; }
          }
          function setArtboardHeight(frame, height) {
            if (!frame || !Number.isFinite(height)) return;
            const next = Math.min(20000, Math.max(200, Math.round(height)));
            frame.dataset.documentHeight = String(next);
            // Fit content follows the page; a few pixels of change are not a reason to resize, which keeps a page that is as tall as its frame from growing.
            if (frame.dataset.fit === '1' && Math.abs((parseFloat(frame.style.height) || 0) - next) >= 4) frame.style.height = next + 'px';
          }
          function applyArtboard(column, spec, homeHeight) {
            const mirror = column.querySelector('iframe');
            const route = spec.kind === 'route';
            column.querySelector('.breakpoint-label').textContent = spec.name + ' · ' + spec.width;
            mirror.title = spec.name;
            mirror.style.width = spec.width + 'px';
            mirror.dataset.fit = route && !spec.height ? '1' : '';
            mirror.style.height = route && spec.height ? spec.height + 'px' : route && mirror.dataset.documentHeight ? mirror.dataset.documentHeight + 'px' : homeHeight;
            if (route && !mirror.getAttribute('src')) {
              const src = routeSrc(spec.path);
              if (src) mirror.src = src;
            }
            if ((mirror.dataset.scheme || 'auto') !== spec.scheme) {
              mirror.dataset.scheme = spec.scheme;
              if (mirror.contentWindow) mirror.contentWindow.postMessage({ type: 'glide:set-color-scheme', scheme: spec.scheme }, '*');
            }
          }
          function buildArtboard(spec) {
            const column = document.createElement('div');
            column.className = 'breakpoint-column';
            column.dataset.key = spec.key;
            const head = document.createElement('div');
            head.className = 'breakpoint-head';
            const label = document.createElement('button');
            label.type = 'button';
            label.className = 'breakpoint-label';
            label.title = 'Drag to move';
            // A drag that ends on the name is not a click on it.
            label.addEventListener('click', event => { if (artboardDragged) { artboardDragged = false; event.stopImmediatePropagation(); } }, true);
            label.addEventListener('pointerdown', event => startArtboardDrag(event, column, spec.key));
            head.append(label);
            const mirror = document.createElement('iframe');
            mirror.className = 'breakpoint-mirror';
            mirror.setAttribute('tabindex', '-1');
            mirror.dataset.key = spec.key;
            mirror.dataset.kind = spec.kind;
            mirror.addEventListener('load', () => highlightMirrors());
            if (spec.kind === 'breakpoint') {
              label.addEventListener('click', () => swapWithPrimary({ name: spec.name, width: spec.width }));
              const next = mirrorPageSrc();
              if (next) { mirror.dataset.glideSrc = next; mirror.src = next; }
            } else {
              const gear = document.createElement('button');
              gear.type = 'button'; gear.className = 'breakpoint-label'; gear.textContent = 'Settings'; gear.title = 'Width, height and colour scheme';
              gear.addEventListener('click', () => toggleArtboardSettings(spec.id, head));
              const close = document.createElement('button');
              close.type = 'button'; close.className = 'breakpoint-label'; close.textContent = '×'; close.title = 'Remove this artboard'; close.setAttribute('aria-label', 'Remove artboard');
              close.addEventListener('click', () => { routeArtboards = routeArtboards.filter(art => art.id !== spec.id); delete artboardPositions[spec.key]; commitArtboards(); });
              head.append(gear, close);
            }
            column.append(head, mirror);
            return column;
          }
          function toggleArtboardSettings(id, head) {
            const open = head.querySelector('.artboard-settings');
            if (open) { open.remove(); return; }
            const art = routeArtboards.find(item => item.id === id);
            if (!art) return;
            const panel = document.createElement('div');
            panel.className = 'artboard-settings';
            const field = (text, control) => { const row = document.createElement('label'); row.append(text, control); panel.append(row); return control; };
            const width = field('Width', Object.assign(document.createElement('input'), { type: 'number', min: 100, max: 4000, value: art.width }));
            const height = field('Height', Object.assign(document.createElement('input'), { type: 'number', min: 200, max: 20000, placeholder: 'Fit content', value: art.height || '' }));
            const scheme = field('Scheme', document.createElement('select'));
            ['auto', 'light', 'dark'].forEach(name => scheme.append(new Option(name, name)));
            scheme.value = art.scheme;
            width.addEventListener('change', () => {
              const next = Number(width.value);
              if (Number.isInteger(next) && next >= 100 && next <= 4000) art.width = next; else width.value = art.width;
              commitArtboards();
            });
            height.addEventListener('change', () => {
              const next = height.value === '' ? 0 : Number(height.value);
              if (next === 0 || (Number.isInteger(next) && next >= 200 && next <= 20000)) art.height = next; else height.value = art.height || '';
              commitArtboards();
            });
            scheme.addEventListener('change', () => { art.scheme = scheme.value; commitArtboards(); });
            head.append(panel);
          }
          /** Adds a route that list-routes returned as an artboard; a dynamic one asks for its values first. */
          function addRouteArtboard(templatePath) {
            const route = knownRoutes.find(item => item.path === templatePath);
            if (!route) return;
            if (routeArtboards.length >= MAX_ROUTE_ARTBOARDS) { showToast('error', 'At most ' + MAX_ROUTE_ARTBOARDS + ' page artboards.'); return; }
            const values = [];
            for (const param of routeParams(route.path)) {
              const answer = window.prompt('Value for ' + param.name + ' in ' + route.path + (param.rest ? ' (parts separated by /)' : '') + (param.optional ? ' (may be empty)' : ''), '');
              if (answer === null) return;
              values.push(answer);
            }
            const path = fillRoute(route.path, values);
            if (path === null) { showToast('error', 'That value cannot be used in ' + route.path + '.'); return; }
            if (!routeSrc(path)) { showToast('error', 'Load the app before adding a page.'); return; }
            routeArtboards.push({ id: ++routeArtboardSeq, template: route.path, path, width: iframeWidth.current, height: 0, scheme: 'auto' });
            commitArtboards();
          }
          function renderBreakpointMirrors() {
            const host = document.getElementById('breakpoint-mirrors');
            if (!host) return;
            const specs = artboardSpecs();
            host.classList.toggle('on', specs.length > 0);
            const wanted = new Set(specs.map(spec => spec.key));
            // The stage lives in the artboard it is on, so it goes back to the page before that artboard is removed.
            if (activeArtboard && !wanted.has(activeArtboard.dataset.key)) activateArtboard(homePreview());
            // An artboard that stays keeps its place: moving an iframe reloads it, so only removed ones leave and new ones are appended.
            const existing = new Map();
            host.querySelectorAll('.breakpoint-column').forEach(column => { if (wanted.has(column.dataset.key)) existing.set(column.dataset.key, column); else column.remove(); });
            const frame = homePreview();
            const height = frame ? (frame.style.height || (frame.offsetHeight >= 100 ? frame.offsetHeight + 'px' : '')) : '';
            specs.forEach(spec => {
              let column = existing.get(spec.key);
              if (!column) { column = buildArtboard(spec); host.append(column); }
              applyArtboard(column, spec, height);
            });
            layoutArtboards(specs);
            highlightMirrors();
            if (typeof syncArtboardLayersAfterRender === 'function') syncArtboardLayersAfterRender(wanted);
          }
          function pageArtboardRect() {
            const page = homePreview();
            return { x: 0, y: 0, width: (page && page.offsetWidth) || iframeWidth.current, height: (page && page.offsetHeight) || 0 };
          }
          function columnRect(column) {
            return { x: parseFloat(column.style.left) || 0, y: parseFloat(column.style.top) || 0, width: column.offsetWidth, height: column.offsetHeight };
          }
          function placeColumn(column, point) {
            column.style.left = point.x + 'px';
            column.style.top = point.y + 'px';
          }
          // Positions are canvas units from the page's top-left corner. A saved place wins; every other artboard goes in the
          // row to the right of the page, or the first free place near it (placeArtboard), so none covers another.
          function layoutArtboards(specs) {
            const host = document.getElementById('breakpoint-mirrors');
            if (!host) return;
            const columns = new Map();
            host.querySelectorAll('.breakpoint-column').forEach(column => columns.set(column.dataset.key, column));
            const page = pageArtboardRect();
            const placed = [page];
            specs.forEach(spec => {
              const column = columns.get(spec.key), point = artboardPositions[spec.key];
              if (column && point) { placeColumn(column, point); placed.push(columnRect(column)); }
            });
            let rowRight = page.width;
            specs.forEach(spec => {
              const column = columns.get(spec.key);
              if (!column || artboardPositions[spec.key]) return;
              const point = placeArtboard({ x: rowRight + ARTBOARD_GAP, y: 0, width: column.offsetWidth, height: column.offsetHeight }, placed, ARTBOARD_GAP);
              placeColumn(column, point);
              placed.push(columnRect(column));
              rowRight = Math.max(rowRight, point.x + column.offsetWidth);
            });
          }
          function drawArtboardGuides(lines) {
            const host = document.getElementById('breakpoint-mirrors');
            if (!host) return;
            host.querySelectorAll('.artboard-guide').forEach(line => line.remove());
            const thick = 1 / (zoomLevel || 1);
            lines.forEach(line => {
              const guide = document.createElement('div');
              guide.className = 'artboard-guide';
              const length = line.end - line.start;
              Object.assign(guide.style, line.orientation === 'vertical'
                ? { left: line.position + 'px', top: line.start + 'px', width: thick + 'px', height: length + 'px' }
                : { left: line.start + 'px', top: line.position + 'px', width: length + 'px', height: thick + 'px' });
              host.append(guide);
            });
          }
          // An artboard moves by its name: 5 screen pixels before it does, in canvas units under any zoom, snapping to the
          // others unless Ctrl or Cmd is held. Its place is saved once, when the pointer is released.
          let artboardDragged = false;
          function startArtboardDrag(event, column, key) {
            if (event.button !== 0 || currentTool !== 'select') return;
            event.stopPropagation();
            const handle = event.currentTarget;
            const container = document.getElementById('canvas-container');
            const startX = event.clientX, startY = event.clientY;
            const from = columnRect(column);
            let moved = false;
            try { handle.setPointerCapture(event.pointerId); } catch (e) {}
            const move = e => {
              if (e.pointerId !== event.pointerId) return;
              if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 5) return;
              if (!moved) { moved = true; if (container) container.classList.add('artboard-dragging'); }
              const drag = { x: from.x + (e.clientX - startX) / zoomLevel, y: from.y + (e.clientY - startY) / zoomLevel, width: from.width, height: from.height };
              const others = [pageArtboardRect()];
              document.querySelectorAll('#breakpoint-mirrors .breakpoint-column').forEach(other => { if (other !== column) others.push(columnRect(other)); });
              const snapped = e.ctrlKey || e.metaKey ? { x: drag.x, y: drag.y, lines: [] } : snapArtboard(drag, others, 12);
              placeColumn(column, snapped);
              drawArtboardGuides(snapped.lines);
            };
            const end = e => {
              if (e.pointerId !== event.pointerId) return;
              handle.removeEventListener('pointermove', move);
              handle.removeEventListener('pointerup', end);
              handle.removeEventListener('pointercancel', end);
              drawArtboardGuides([]);
              if (container) container.classList.remove('artboard-dragging');
              if (!moved) return;
              artboardDragged = true;
              setTimeout(() => { artboardDragged = false; }, 0);
              const rect = columnRect(column);
              artboardPositions[key] = { x: Math.round(rect.x), y: Math.round(rect.y) };
              placeColumn(column, artboardPositions[key]);
              saveArtboardLayout();
            };
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', end);
            handle.addEventListener('pointercancel', end);
          }
          function suggestBreakpoint(width) {
            const select = document.getElementById('edit-breakpoint');
            if (!select) return;
            let value = '';
            previewWidths(projectBreakpoints).forEach(item => {
              const listed = Array.prototype.some.call(select.options, option => option.value === item.name);
              if (listed && item.width <= width) value = item.name;
            });
            select.value = value;
          }
          function swapWithPrimary(item) {
            const previous = iframeWidth.current;
            const known = previewWidths(projectBreakpoints).some(entry => entry.width === previous);
            displaced = known ? null : { name: String(previous), width: previous };
            setIframeWidth(item.width);
            suggestBreakpoint(item.width);
          }
          const breakpointButton = document.getElementById('btn-breakpoints');
          if (breakpointButton) {
            breakpointButton.addEventListener('click', () => {
              breakpointsOn = !breakpointsOn;
              breakpointButton.setAttribute('aria-pressed', breakpointsOn ? 'true' : 'false');
              renderBreakpointMirrors();
            });
          }

          function updateConnectionState(state) {
            const btn = document.getElementById('btn-load');
            if (btn) {
              btn.classList.remove('disconnected', 'connecting', 'connected');
              if (state === 'disconnected') {
                btn.classList.add('disconnected');
                btn.textContent = 'Disconnected';
              } else if (state === 'connecting') {
                btn.classList.add('connecting');
                btn.textContent = 'Connecting';
              } else if (state === 'connected') {
                btn.classList.add('connected');
                btn.textContent = 'Connected';
              }
            }
            if (typeof studioShell !== 'undefined' && studioShell) {
              const urlBar = document.getElementById('app-url');
              studioShell.syncConnection(state, urlBar ? urlBar.value : '');
            }
          }

          const glideSessionToken = ${JSON.stringify(sessionToken)};
          const codeHighlighter = (${createCodeHighlighter.toString()})();
          let elementSourceSeq = 0;
          const pendingElementSources = new Map();
          function requestElementSource(parsed, options) {
            if (!parsed || !socket || socket.readyState !== WebSocket.OPEN) return Promise.resolve(null);
            const id = ++elementSourceSeq;
            return new Promise(resolve => {
              const timer = setTimeout(() => { pendingElementSources.delete(id); resolve(null); }, 3000);
              pendingElementSources.set(id, reply => { clearTimeout(timer); resolve(reply); });
              socket.send(JSON.stringify({
                type: 'get-element-source',
                requestId: id,
                file: parsed.file || currentFile,
                line: parsed.line,
                column: parsed.column,
                source: (parsed.file || currentFile) + ':' + parsed.line + ':' + parsed.column,
                includeFile: !!(options && options.includeFile),
              }));
            });
          }

          let codePanelActive = false;
          let codePanelReqSeq = 0;
          let codePanelState = null;

          function renderCodePanelEmpty(text) {
            codePanelState = null;
            const fileEl = document.getElementById('code-panel-file');
            const linesEl = document.getElementById('code-panel-lines');
            const noticeEl = document.getElementById('code-panel-notice');
            const copyBtn = document.getElementById('btn-code-copy');
            const openBtn = document.getElementById('btn-code-open');
            const scrollEl = document.getElementById('code-panel-scroll');
            if (fileEl) { fileEl.textContent = 'No source selected'; fileEl.title = ''; }
            if (linesEl) { linesEl.style.display = 'none'; linesEl.textContent = ''; }
            if (noticeEl) { noticeEl.style.display = 'none'; noticeEl.textContent = ''; }
            if (copyBtn) copyBtn.disabled = true;
            if (openBtn) openBtn.disabled = true;
            if (scrollEl) {
              const empty = document.createElement('div');
              empty.className = 'code-panel-empty';
              empty.textContent = text || 'Select an element on the canvas to inspect its source code.';
              scrollEl.replaceChildren(empty);
            }
          }

          function renderCodePanelSource(reply) {
            const fileEl = document.getElementById('code-panel-file');
            const linesEl = document.getElementById('code-panel-lines');
            const noticeEl = document.getElementById('code-panel-notice');
            const copyBtn = document.getElementById('btn-code-copy');
            const openBtn = document.getElementById('btn-code-open');
            const scrollEl = document.getElementById('code-panel-scroll');
            if (!scrollEl) return;

            const span = reply.span || { startLine: reply.line || 1, endLine: reply.line || 1 };
            const relFile = reply.relFile || reply.file || '';
            codePanelState = {
              file: relFile,
              line: span.startLine || reply.line || 1,
              column: span.startColumn || reply.column || 1,
              snippet: typeof reply.code === 'string' ? reply.code : '',
              fullCode: typeof reply.fullCode === 'string' ? reply.fullCode : '',
              span: span,
            };

            if (fileEl) { fileEl.textContent = relFile || 'Source'; fileEl.title = relFile; }
            if (linesEl) {
              linesEl.textContent = span.endLine && span.endLine !== span.startLine
                ? ('L' + span.startLine + '\u2013' + span.endLine)
                : ('L' + span.startLine);
              linesEl.style.display = '';
            }
            if (noticeEl) {
              if (reply.truncated) {
                noticeEl.textContent = 'File exceeds 512 KB — showing first 512 KB. Use Open in editor for the complete file.';
                noticeEl.style.display = '';
              } else {
                noticeEl.style.display = 'none';
                noticeEl.textContent = '';
              }
            }
            if (copyBtn) copyBtn.disabled = !codePanelState.snippet;
            if (openBtn) openBtn.disabled = !relFile;

            const sourceText = typeof reply.fullCode === 'string' ? reply.fullCode : (reply.code || '');
            const tokenized = codeHighlighter.tokenizeLines(sourceText, reply.language || 'tsx');
            const frag = document.createDocumentFragment();
            let firstActiveRow = null;

            for (let idx = 0; idx < tokenized.length; idx++) {
              const lineNo = idx + 1;
              const isActive = lineNo >= span.startLine && lineNo <= (span.endLine || span.startLine);
              const row = document.createElement('div');
              row.className = isActive ? 'code-line active' : 'code-line';
              row.dataset.line = String(lineNo);
              if (isActive && !firstActiveRow) firstActiveRow = row;

              const ln = document.createElement('span');
              ln.className = 'code-ln';
              ln.textContent = String(lineNo);
              row.appendChild(ln);

              const txt = document.createElement('span');
              txt.className = 'code-txt';
              const toks = tokenized[idx];
              if (toks.length === 0) {
                txt.textContent = ' ';
              } else {
                for (let t = 0; t < toks.length; t++) {
                  const tok = toks[t];
                  if (tok.type === 'plain') {
                    txt.appendChild(document.createTextNode(tok.text));
                  } else {
                    const el = document.createElement('span');
                    el.className = 'tok-' + tok.type;
                    el.textContent = tok.text;
                    txt.appendChild(el);
                  }
                }
              }
              row.appendChild(txt);
              frag.appendChild(row);
            }

            scrollEl.replaceChildren(frag);
            if (firstActiveRow) {
              scrollEl.scrollTop = Math.max(0, firstActiveRow.offsetTop - Math.floor(scrollEl.clientHeight * 0.35));
            }
          }

          function refreshCodePanel() {
            if (!codePanelActive) return;
            if (!selectedElement || !selectedElement.source) {
              renderCodePanelEmpty('Select an element on the canvas to inspect its source code.');
              return;
            }
            const parsed = parseSource(selectedElement.source);
            if (!parsed) {
              renderCodePanelEmpty('Selected element has no authored source mapping.');
              return;
            }
            const seq = ++codePanelReqSeq;
            requestElementSource(parsed, { includeFile: true }).then(reply => {
              if (seq !== codePanelReqSeq || !codePanelActive) return;
              if (!reply || !reply.success) {
                renderCodePanelEmpty((reply && reply.error) || 'Could not read source for the selected element.');
                return;
              }
              renderCodePanelSource(reply);
            });
          }

          function setInspectorTab(mode) {
            const wantCode = mode === 'code';
            const wantTokens = mode === 'tokens';
            const wantDesign = !wantCode && !wantTokens;
            codePanelActive = wantCode;
            const designTab = document.getElementById('tab-inspector-design');
            const codeTab = document.getElementById('tab-inspector-code');
            const tokensTab = document.getElementById('tab-inspector-tokens');
            const designPanel = document.getElementById('glide-design-panel');
            const codePanel = document.getElementById('glide-code-panel');
            const tokensPanel = document.getElementById('glide-tokens-panel');
            const headerBtn = document.getElementById('btn-toggle-code');
            if (designTab) {
              designTab.classList.toggle('active', wantDesign);
              designTab.setAttribute('aria-selected', String(wantDesign));
            }
            if (codeTab) {
              codeTab.classList.toggle('active', wantCode);
              codeTab.setAttribute('aria-selected', String(wantCode));
            }
            if (tokensTab) {
              tokensTab.classList.toggle('active', wantTokens);
              tokensTab.setAttribute('aria-selected', String(wantTokens));
            }
            if (designPanel) designPanel.style.display = wantDesign ? 'flex' : 'none';
            if (codePanel) codePanel.style.display = wantCode ? 'flex' : 'none';
            if (tokensPanel) tokensPanel.style.display = wantTokens ? 'flex' : 'none';
            if (headerBtn) {
              headerBtn.classList.toggle('active', wantCode);
              headerBtn.setAttribute('aria-pressed', String(wantCode));
            }
            if (wantCode || wantTokens) {
              if (rightSidebar && rightSidebar.classList.contains('collapsed')) {
                rightSidebar.classList.remove('collapsed');
                if (btnRight) btnRight.classList.add('active');
              }
            }
            if (wantCode) refreshCodePanel();
          }

          function toggleCodePanel() {
            setInspectorTab(codePanelActive ? 'design' : 'code');
          }

          // ═══════════════════════════════════════════════════════════════
          // WEBSOCKET
          // ═══════════════════════════════════════════════════════════════
          function connectSocket() {
            updateConnectionState('connecting');
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            socket = new WebSocket(protocol + '//' + window.location.host + ${JSON.stringify(socketPath)});
            socket.sendRaw = socket.send.bind(socket);
            if (!sourceTransport) sourceTransport = (${createMutationTransport.toString()})({
              send: data => socket.sendRaw(data),
              digest: file => typeof getFileDigest === 'function' ? getFileDigest(file) : fileDigests.get(normalizePathSlash(file)),
              currentFile: () => currentFile,
              id: () => 'edit:' + crypto.randomUUID(),
              error: error => showToast('error', error),
              rejected: transactionId => {
                if (pendingBatch && pendingBatch.batchId === transactionId) {
                  pendingBatch = null;
                  updateStagingBarUI();
                }
              },
              // The files changed outside the editor: reload their digests so the next edit can save.
              stale: files => {
                files.forEach(file => socket.send(JSON.stringify({ type: 'get-tree', file })));
                showToast('info', 'The file changed outside Glide. Glide reloaded it; make the edit again.');
              },
              sameFile: (a, b) => typeof sameSourceFile === 'function' ? sameSourceFile(a, b) : normalizePathSlash(a) === normalizePathSlash(b),
              mapping: sourceMapping
            });
            socket.send = data => {
              const message = JSON.parse(data);
              if (message.type === 'edit') {
                message.change = mutationScope.capture(message.change);
                const proof = typeof ownerProofs !== 'undefined' && ownerProofs.get(message.file + ':' + message.line + ':' + message.column);
                if (proof) { message.expectedDigest = proof.digest; message.hash = proof.hash; }
              }
              sourceTransport.send(JSON.stringify(message));
            };
            const dot = document.getElementById('ws-dot');
            const statusEl = document.getElementById('ws-status');

            socket.addEventListener('open', () => {
              socket.send(JSON.stringify({ type: 'hello', token: ${JSON.stringify(sessionToken)} }));
              updateConnectionState('connected');
              dot.classList.remove('error');
              statusEl.textContent = 'Connected to Glide server';
              setTimeout(() => { statusEl.textContent = 'Ready'; }, 2000);
            });

            socket.addEventListener('close', () => {
              sourceTransport.disconnected();
              updateConnectionState('disconnected');
              dot.classList.add('error');
              statusEl.textContent = 'Disconnected — retrying…';
              setTimeout(connectSocket, 2000);
            });

            socket.addEventListener('error', () => {
              updateConnectionState('disconnected');
              dot.classList.add('error');
              statusEl.textContent = 'Connection error';
            });

            socket.addEventListener('message', (event) => {
              try {
                const message = JSON.parse(event.data);
                if (message.type === 'source-resolved') { applyResolvedSource(message); return; }
                if (message.type === 'element-source') {
                  const cb = pendingElementSources.get(message.requestId);
                  if (cb) { pendingElementSources.delete(message.requestId); cb(message); }
                  return;
                }
                if (message.type === 'element-animation') {
                  if (typeof handleElementAnimation === 'function') handleElementAnimation(message);
                  return;
                }
                if (message.type === 'open_component_status') {
                  if (message.success && message.opened) showToast('success', 'Opened in editor');
                  else if (message.success) showToast('info', 'No VS Code or Cursor CLI found on PATH.');
                  else showToast('error', message.error || 'Could not open file in editor.');
                  return;
                }
                sourceProps.accept(message);
                acceptEditScopes(message);
                if (message.type === 'authenticated') {
                  // shortcut: Tailwind from a CDN script is not detected, choose "Tailwind" in the Style format menu then.
                  if (message.tailwind === false) document.getElementById('edit-representation').value = 'inline';
                  projectBreakpoints = Array.isArray(message.breakpoints) && message.breakpoints.length ? message.breakpoints : null;
                  if (message.theme) renderThemePanel(message.theme);
                  if (breakpointsOn) renderBreakpointMirrors();
                  sourceTransport.connected();
                  socket.send(JSON.stringify({ type: 'get-tree' }));
                  socket.send(JSON.stringify({ type: 'list-routes' }));
                  return;
                }
                if (message.type === 'routes') { renderRoutes(message.routes || []); return; }
                if (message.type === 'assets') {
                  if (typeof renderAssetsPanel === 'function') renderAssetsPanel(message.assets || []);
                  return;
                }
                if (message.type === 'theme') {
                  renderThemePanel(message);
                  if (pendingThemeAdd) {
                    pendingThemeAdd = false;
                    const nameEl = document.getElementById('theme-add-name');
                    const valueEl = document.getElementById('theme-add-value');
                    if (nameEl) nameEl.value = '';
                    if (valueEl) valueEl.value = '';
                  }
                  return;
                }
                if (message.type === 'agent-activity') {
                  showAgentActivity(message.tool, message.source);
                  return;
                }
                if (message.type === 'agent-query') {
                  if (['screenshot', 'inspect', 'requests', 'resolve-request'].includes(message.query)) { answerAgent(message); return; }
                  // An agent asks over MCP what the user is pointing at.
                  const keys = ['display', 'flexDirection', 'gap', 'width', 'height', 'padding', 'margin', 'color', 'backgroundColor',
                    'fontSize', 'fontWeight', 'fontFamily', 'lineHeight', 'borderRadius', 'opacity'];
                  const styles = {};
                  const current = !!selectedElement && selectedComputedSource === selectedElement.source;
                  for (const key of keys) if (current && selectedComputedStyles && selectedComputedStyles[key] != null) styles[key] = selectedComputedStyles[key];
                  const sources = selectedSources.length ? selectedSources : selectedElement ? [selectedElement.source] : [];
                  socket.send(JSON.stringify({ type: 'agent-query-result', id: message.id, result: message.query === 'selection' ? {
                    page: document.getElementById('app-url').value,
                    selected: sources,
                    primary: selectedElement ? { source: selectedElement.source,
                      tag: current ? (document.getElementById('selected-tag').textContent || '').replace(/[<>]/g, '') || null : null, styles } : null,
                  } : null }));
                  return;
                }
                const firstDigest = message.type === 'tree' && message.digest && message.requestedFile && !getFileDigest(message.requestedFile);
                const digestChanged = message.type === 'tree' && message.digest && (
                  (message.file && getFileDigest(message.file) !== message.digest)
                  || (message.requestedFile && getFileDigest(message.requestedFile) !== message.digest)
                );
                if (message.file && message.digest) setFileDigest(message.file, message.digest);
                if (message.type === 'tree' && message.file) {
                  sourceFileAliases.set(normalizePathSlash(message.file), normalizePathSlash(message.file));
                  if (message.requestedFile) sourceFileAliases.set(normalizePathSlash(message.requestedFile), normalizePathSlash(message.file));
                  if (message.relativeFile) sourceFileAliases.set(normalizePathSlash(message.relativeFile), normalizePathSlash(message.file));
                }
                if (message.requestedFile && message.digest) setFileDigest(message.requestedFile, message.digest);
                if (message.type === 'tree' && message.digest && (message.file || message.requestedFile) && stagedEdits.size) {
                  const treeFile = message.file || message.requestedFile;
                  stagedEdits.forEach(propMap => {
                    propMap.forEach(item => {
                      if (item.parsed && sameSourceFile(item.parsed.file, treeFile)) {
                        item.parsed = { ...item.parsed, expectedDigest: message.digest };
                      }
                    });
                  });
                }
                // The first selection in a file asks for its props before the file's digest arrives; ask again.
                if (firstDigest && selectedElement) {
                  sourceProps.request();
                }
                if ((firstDigest || digestChanged) && selectedElement && typeof refreshCodePanel === 'function') {
                  refreshCodePanel();
                }
                if ((firstDigest || digestChanged) && selectedElement && typeof refreshAnimationPanel === 'function') {
                  refreshAnimationPanel();
                }
                if (message.type === 'tree') {
                  lastRequestedTreeFile = null;
                  if (!message.tree) {
                    console.warn('[Glide] Tree not available for file:', message.file, message.error);
                    return;
                  }
                  currentFile = message.file;
                  currentGeneration = message.generation || 0;
                  workspaceCanvas.update(message.file, message.workspaceObjects || []);
                  const dormantSources = (message.workspaceObjects || []).map(object => object.source);
                  const visibleLayers = nodes => nodes.filter(node => !dormantSources.some(source => isSourceMatch(convertNodeIdToSource(node.id, message.file), source)))
                    .map(node => ({ ...node, children: visibleLayers(node.children || []) }));
                  layerTree = visibleLayers(message.tree);

                  const baseName = currentFile ? normalizePathSlash(currentFile).split('/').pop() : 'Page 1';
                  const activePageName = document.getElementById('active-page-name');
                  if (activePageName) activePageName.textContent = baseName;
                  const headerFileName = document.getElementById('header-file-name');
                  if (headerFileName) { headerFileName.textContent = baseName; headerFileName.title = currentFile || ''; }
                  if (typeof studioShell !== 'undefined' && studioShell) studioShell.syncFileAndBranch(currentFile || '', typeof activeBranch === 'string' && activeBranch ? activeBranch.split('/').pop() : undefined);

                  // Always expand all nodes when loading a (possibly new) file tree
                  if (layerTree) {
                    expandedNodeIds.clear();
                    function expandAll(nodes) {
                      if (!nodes || !Array.isArray(nodes)) return;
                      nodes.forEach(n => {
                        expandedNodeIds.add(n.id);
                        if (n.children && n.children.length > 0) expandAll(n.children);
                      });
                    }
                    expandAll(layerTree);
                  }

                  // Auto-expand ancestors of currently selected element(s)
                  if (layerTree && selectedSources.length > 0) {
                    selectedSources.forEach(source => {
                      const node = findNodeBySource(layerTree, source);
                      if (node) {
                        const ancestors = findAncestors(layerTree, node.id);
                        if (ancestors) {
                          ancestors.forEach(id => expandedNodeIds.add(id));
                        }
                      }
                    });
                  }

                  renderLayersTree(layerTree);

                  // Auto-scroll selected element into view
                  if (selectedSources.length > 0) {
                    requestAnimationFrame(() => {
                      const activeEl = document.querySelector('.layer-item.active');
                      if (activeEl) {
                        activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      }
                    });
                  }
                } else if (message.type === 'scene_update') {
                  if (typeof message.generation === 'number') {
                    currentGeneration = message.generation;
                  }
                  // Request fresh scene nodes with bounding rects from iframe bridge
                  const ifr = primaryPreview();
                  if (ifr && ifr.contentWindow) {
                    ifr.contentWindow.postMessage({ type: 'glide:request-scene-nodes' }, '*');
                  }
                  // If the edited file is currently displayed, request fresh component tree
                  if (currentFile && socket && socket.readyState === WebSocket.OPEN) {
                    socket.send(JSON.stringify({ type: 'get-tree', file: currentFile }));
                  }
                } else if (message.type === 'HISTORY_UPDATE') {
                  updateHistoryUI(message.stack, message.currentIndex);
                } else if (message.type === 'status') {
                  sourceTransport.accept(message);
                  if (sourceTransport.pending() === 0) clearOptimisticInIframe(message.success);
                  // Ignore replayed confirmations for transactions already applied (e.g. from a double-clicked Apply retry)
                  // so applyTransactionMappings does not clone and orphan in-flight staged items.
                  if (message.success && message.transactionId) {
                    if (appliedTransactions.has(message.transactionId)) {
                      releasePageMessages();
                      return;
                    }
                    appliedTransactions.add(message.transactionId);
                    if (appliedTransactions.size > 200) appliedTransactions.delete(appliedTransactions.values().next().value);
                  }
                  let continueStagedApply = false;
                  if (message.action === 'batch-edit' && pendingBatch && message.transactionId === pendingBatch.batchId) {
                    const finishedBatch = pendingBatch;
                    pendingBatch = null;
                    if (message.success) {
                      finishedBatch.items.forEach(({ source, key, item }) => {
                        const props = stagedEdits.get(source);
                        if (props && props.get(key) === item) props.delete(key);
                        if (props && props.size === 0) stagedEdits.delete(source);
                      });
                      stagedAppliedCount += (typeof message.count === 'number' ? message.count : finishedBatch.edits.length);
                      continueStagedApply = !!(finishedBatch.continueAfter && getStagedCount() > 0);
                      if (!continueStagedApply) {
                        clearPreviewInIframe();
                        showToast('success', 'Applied ' + stagedAppliedCount + ' source changes');
                        stagedAppliedCount = 0;
                      }
                    } else {
                      stagedAppliedCount = 0;
                    }
                    updateStagingBarUI();
                  }
                  if (message.transactionId && (message.transactionId === duplicateTransaction || message.transactionId === insertTransaction)) {
                    if (message.transactionId === duplicateTransaction) duplicateTransaction = null;
                    if (message.transactionId === insertTransaction) insertTransaction = null;
                    selectOnRender = message.success && message.createdSourceIds ? message.createdSourceIds[0] || null : null;
                    if (selectOnRenderTimer) { clearTimeout(selectOnRenderTimer); selectOnRenderTimer = null; }
                    if (selectOnRender) {
                      selectOnRenderTimer = setTimeout(() => { selectOnRender = null; selectOnRenderTimer = null; }, 2500);
                      const insertedFrame = primaryPreview();
                      if (insertedFrame && insertedFrame.contentWindow) {
                        insertedFrame.contentWindow.postMessage({ type: 'glide:select-element-by-id', id: selectOnRender }, '*');
                      }
                    }
                  }
                  if (message.success) {
                    applyTransactionMappings(message);
                    if (continueStagedApply && getStagedCount() > 0) {
                      applyStagedEdits(true);
                    }
                    if (selectedElement) {
                      sourceProps.request();
                      if (typeof refreshCodePanel === 'function') refreshCodePanel();
                      if (typeof refreshAnimationPanel === 'function') refreshAnimationPanel();
                    }
                    if (typeof assetsPanelVisible !== 'undefined' && assetsPanelVisible && typeof requestProjectAssets === 'function') {
                      requestProjectAssets();
                    }
                    if (typeof message.generation === 'number') {
                      currentGeneration = message.generation;
                    }
                    if (currentFile && socket && socket.readyState === WebSocket.OPEN) {
                      socket.send(JSON.stringify({ type: 'get-tree', file: currentFile }));
                    }
                    (message.changedFiles || []).forEach(file => {
                      if (!isSourceMatch(file.path, currentFile) && !/\\.(css|scss|sass|less)$/i.test(file.path) && !/tailwind\\.config\\./i.test(file.path)) {
                        socket.send(JSON.stringify({ type: 'get-tree', file: file.path }));
                      }
                    });
                    if (message.action === 'undo' || message.action === 'redo') {
                      showToast('success', message.message || 'Action completed');
                    } else {
                      // Save feedback: subtle pulse on canvas border
                      showSaveFlash();
                    }
                    if (typeof scheduleLivePreviewReload === 'function') scheduleLivePreviewReload();
                  } else {
                    console.error('[Glide] Server error:', message.error);
                    workspaceCanvas.refresh();
                    if (message.error && message.error.includes('STALE_GENERATION')) {
                      if (currentFile && socket && socket.readyState === WebSocket.OPEN) {
                        socket.send(JSON.stringify({ type: 'get-tree', file: currentFile }));
                      }
                    } else if (message.error && /^NOTHING_TO_(UNDO|REDO):/.test(message.error)) {
                      showToast('info', message.error.replace(/^[A-Z_]+: /, ''));
                    } else if (!(message.action === 'batch-edit' && message.error && message.error.startsWith('STALE_DIGEST'))) {
                      // An edit's stale digest is explained by the transport, which reloads the file.
                      showToast('error', message.error || 'Server error');
                    }
                  }
                  // Page messages held behind this confirmation run now, in the order the page sent them.
                  releasePageMessages();
                } else if (message.type === 'target-port') {
                  if (message.success) {
                    proxyTargetPort = message.port;
                    if (pendingTargetLoad) pendingTargetLoad();
                  } else {
                    showToast('error', message.error || 'The preview port could not be changed.');
                  }
                  pendingTargetLoad = null;
                } else if (message.type === 'git-status') {
                  if (message.success) {
                    if (message.action === 'create') {
                      activeBranch = message.branch;
                      const btn = document.getElementById('btn-branching');
                      if (btn) {
                        btn.classList.add('active');
                        btn.textContent = '⎇ ' + activeBranch.split('/').pop();
                      }
                      const nameLabel = document.getElementById('active-branch-name');
                      if (nameLabel) {
                        nameLabel.textContent = activeBranch.split('/').pop();
                        nameLabel.style.color = 'var(--accent-color)';
                      }
                      if (typeof studioShell !== 'undefined' && studioShell) { studioShell.syncFileAndBranch(undefined, activeBranch.split('/').pop()); studioShell.syncPrefsMenuLabels(); }
                      showToast('success', 'Checked out branch: ' + activeBranch);
                    } else if (message.action === 'finalize') {
                      showToast('success', 'Visual edits staged and committed successfully!');
                      if (typeof message.branch === 'string' && message.branch) {
                        activeBranch = message.branch;
                        const btn = document.getElementById('btn-branching');
                        if (btn) {
                          btn.classList.add('active');
                          btn.textContent = '⎇ ' + activeBranch.split('/').pop();
                        }
                        const nameLabel = document.getElementById('active-branch-name');
                        if (nameLabel) {
                          nameLabel.textContent = activeBranch.split('/').pop();
                          nameLabel.style.color = 'var(--accent-color)';
                        }
                      }
                      const publishModal = document.getElementById('publish-modal');
                      const publishLink = document.getElementById('publish-link');
                      const publishLabel = document.getElementById('publish-branch-label');
                      const publishBtn = document.getElementById('btn-publish');
                      if (publishLabel) publishLabel.textContent = activeBranch || 'this branch';
                      if (publishBtn) { publishBtn.disabled = false; publishBtn.textContent = 'Push and open pull request'; }
                      if (publishModal) publishModal.style.display = 'flex';
                      if (publishLink) { publishLink.style.display = 'none'; publishLink.style.color = ''; publishLink.textContent = ''; }
                    } else if (message.action === 'publish') {
                      const publishBtn = document.getElementById('btn-publish');
                      if (publishBtn) { publishBtn.disabled = false; publishBtn.textContent = 'Push and open pull request'; }
                      const link = document.getElementById('publish-link');
                      const url = message.url || 'Pushed';
                      if (link) {
                        link.style.display = 'block';
                        link.style.color = '';
                        link.textContent = '';
                        if (url.indexOf('https://') === 0 || url.indexOf('http://') === 0) {
                          const anchor = document.createElement('a');
                          anchor.href = url;
                          anchor.target = '_blank';
                          anchor.rel = 'noreferrer';
                          anchor.textContent = url;
                          link.appendChild(anchor);
                        } else {
                          link.textContent = url;
                        }
                        if (message.warning) {
                          const note = document.createElement('div');
                          note.style.cssText = 'margin-top:6px;font-size:11px;color:#fbbf24;';
                          note.textContent = message.warning;
                          link.appendChild(note);
                        }
                      }
                      showToast('success', message.warning ? 'Branch pushed (open PR via link)' : 'Pushed');
                    }
                  } else {
                    if (message.action === 'publish') {
                      const publishBtn = document.getElementById('btn-publish');
                      if (publishBtn) { publishBtn.disabled = false; publishBtn.textContent = 'Push and open pull request'; }
                      const link = document.getElementById('publish-link');
                      if (link) {
                        link.style.display = 'block';
                        link.style.color = '#f87171';
                        link.textContent = message.error || 'Failed to publish branch.';
                      }
                    }
                    console.error('[Glide] Git error:', message.error);
                    showToast('error', 'Git error: ' + message.error);
                  }
                } else if (message.type === 'resolved_component') {
                  if (message.success && message.file) {
                    const shortFile = message.file.split(/[\\/]/).pop();
                    showToast('success', 'Resolved <' + message.componentName + '> in ' + shortFile + (message.line ? (':' + message.line) : ''));
                    currentFile = message.file;
                    if (socket && socket.readyState === WebSocket.OPEN) {
                      socket.send(JSON.stringify({ type: 'get-tree', file: message.file }));
                    }
                  } else {
                    showToast('error', message.error || ('Could not resolve component <' + message.componentName + '>'));
                  }
                }
              } catch (e) {
                console.error('[Glide] WS parse error:', e);
              }
            });
          }

          function applyOptimisticStyle(source, styles) {
            const iframe = primaryPreview();
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'glide:optimistic-style',
                id: source,
                styles: styles
              }, '*');
            }
          }

          let _editTimer = null;
          let _pendingEdits = [];

          // ── STAGED EDITS BUFFER STATE ──
          let stagingModeActive = true;
          try {
            const savedMode = localStorage.getItem('glide_writeback_mode');
            if (savedMode === 'live') {
              stagingModeActive = false;
            } else if (savedMode === 'staged') {
              stagingModeActive = true;
            }
          } catch(e) {}
          const stagedEdits = new Map(); // sourceId -> Map<propKey, { change, parsed, timestamp }>
          const fileDigests = new Map();
          let pendingBatch = null;
          let stagedAppliedCount = 0;
          const appliedTransactions = new Set();
          const STAGED_STRUCTURAL_TYPES = new Set([
            'delete', 'duplicate', 'paste', 'insert', 'group', 'ungroup',
            'reorder', 'reparent', 'arrange', 'detach', 'attach',
            'workspace-position', 'retag', 'extract', 'insert-markup'
          ]);
          let previewState = 'after'; // 'after' = previewing staged, 'before' = previewing original

          function syncWritebackModeUI() {
            const btnLive = document.getElementById('mode-btn-live');
            const btnStaged = document.getElementById('mode-btn-staged');
            if (btnLive) btnLive.classList.toggle('active', !stagingModeActive);
            if (btnStaged) btnStaged.classList.toggle('active', stagingModeActive);
            updateStagingBarUI();
          }

          function setWritebackMode(mode) {
            if (mode === 'live') {
              const count = getStagedCount();
              stagingModeActive = false;
              try { localStorage.setItem('glide_writeback_mode', 'live'); } catch(e) {}
              syncWritebackModeUI();
              if (count > 0) {
                applyStagedEdits();
                showToast('success', '⚡ Instant Mode active: applied ' + count + ' staged edit' + (count > 1 ? 's' : '') + ' directly to disk.');
              } else {
                showToast('info', '⚡ Instant Mode active: edits write directly to source code on disk immediately.');
              }
            } else {
              stagingModeActive = true;
              try { localStorage.setItem('glide_writeback_mode', 'staged'); } catch(e) {}
              syncWritebackModeUI();
              showToast('info', '📦 Staged Mode active: edits are buffered in memory. Click "Apply Changes" at bottom to commit to code.');
            }
          }

          function previewStyleInIframe(sourceId, styles) {
            const iframe = primaryPreview();
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'glide:preview-style',
                sourceId: sourceId,
                styles: styles
              }, '*');
            }
          }

          /** Ends Instant-mode previews: now for a failed save, after the page re-renders for a saved one. */
          function clearOptimisticInIframe(saved) {
            const iframe = primaryPreview();
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({ type: 'glide:clear-optimistic', settle: !!saved }, '*');
            }
          }

          function clearPreviewInIframe(sourceId) {
            const iframe = primaryPreview();
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'glide:clear-preview',
                sourceId: sourceId || undefined
              }, '*');
            }
          }

          function getStagedCount() {
            let count = 0;
            stagedEdits.forEach(propMap => {
              count += propMap.size;
            });
            return count;
          }

          function updateStagingBarUI() {
            const bar = document.getElementById('staging-bar');
            const countEl = document.getElementById('staging-count');
            const previewLabel = document.getElementById('staging-preview-label');
            const count = getStagedCount();
            if (typeof studioShell !== 'undefined' && studioShell) {
              studioShell.syncStagedCount(count);
              studioShell.syncHistoryDiff(typeof historyStack !== 'undefined' ? historyStack : [], typeof historyCurrentIndex !== 'undefined' ? historyCurrentIndex : -1, count);
            }
            if (!bar || !countEl || !previewLabel) return;

            // Edits made on the page are staged in Instant mode too, so the bar shows whenever any wait.
            if (count > 0) {
              bar.style.display = 'inline-flex';
              countEl.textContent = count + ' change' + (count > 1 ? 's' : '') + ' staged';
              previewLabel.textContent = previewState === 'after' ? 'Before' : 'After';
            } else {
              bar.style.display = 'none';
            }
          }

          // fromPage: the page reported this edit. Its scripts can post that message without the user doing
          // anything, so it waits for Apply, a click in the editor, even in Instant mode.
          function stageEdit(source, change, previewTarget, fromPage) {
            change = mutationScope.capture(change);
            if (pendingBatch) {
              showToast('info', 'Wait for the current source changes to finish.');
              return;
            }
            const parsed = parseSource(source);
            if (!parsed) {
              showToast('error', 'This element has no editable source mapping.');
              return;
            }
            parsed.expectedDigest = getFileDigest(parsed.file);
            if (!parsed.expectedDigest) {
              showToast('error', 'Source mapping is not ready. Select the element again.');
              return;
            }

            const domTarget = previewTarget || source;
            if (!stagedEdits.has(source)) {
              stagedEdits.set(source, new Map());
            }
            const propMap = stagedEdits.get(source);
            mutationScope.entries(change).forEach(entry => {
              propMap.set(entry.key, { change: entry.change, parsed, previewTarget: domTarget, timestamp: Date.now() });
            });

            if (change.type === 'class' && change.property) {
              previewStyleInIframe(domTarget, { [change.property]: change.value });
            } else if (['multi-class', 'style', 'layout'].includes(change.type) && typeof change.value === 'object') {
              previewStyleInIframe(domTarget, change.value);
            } else if (change.type === 'text') {
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({
                  type: 'glide:preview-text',
                  source: domTarget,
                  value: change.value
                }, '*');
              }
            } else if (change.property) {
              previewStyleInIframe(domTarget, { [change.property]: change.value });
            }

            previewState = 'after';
            updateStagingBarUI();
            if (fromPage && !stagingModeActive) showToast('info', 'Edits made on the page are staged. Click Apply to save them.');
          }

          function togglePreviewMode() {
            if (previewState === 'after') {
              previewState = 'before';
              clearPreviewInIframe();
            } else {
              previewState = 'after';
              const stylesByTarget = new Map();
              const textByTarget = new Map();
              stagedEdits.forEach((propMap, source) => {
                propMap.forEach((item) => {
                  const domTarget = item.previewTarget || source;
                  const ch = item.change;
                  if (ch.type === 'text') {
                    textByTarget.set(domTarget, ch.value);
                  } else if (['multi-class', 'style', 'layout'].includes(ch.type) && ch.value && typeof ch.value === 'object') {
                    if (!stylesByTarget.has(domTarget)) stylesByTarget.set(domTarget, {});
                    Object.assign(stylesByTarget.get(domTarget), ch.value);
                  } else if (ch.property) {
                    if (!stylesByTarget.has(domTarget)) stylesByTarget.set(domTarget, {});
                    stylesByTarget.get(domTarget)[ch.property] = ch.value;
                  }
                });
              });
              stylesByTarget.forEach((styles, domTarget) => {
                if (Object.keys(styles).length > 0) previewStyleInIframe(domTarget, styles);
              });
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                textByTarget.forEach((value, domTarget) => {
                  iframe.contentWindow.postMessage({ type: 'glide:preview-text', source: domTarget, value }, '*');
                });
              }
            }
            updateStagingBarUI();
          }

          function discardStagedEdits() {
            if (pendingBatch) return;
            clearPreviewInIframe();
            stagedEdits.clear();
            previewState = 'after';
            updateStagingBarUI();
            showToast('info', 'Discarded all staged changes');
          }

          function applyStagedEdits(continuing) {
            const isContinuation = continuing === true;
            if (!socket || socket.readyState !== WebSocket.OPEN) {
              showToast('error', 'WebSocket not connected');
              return;
            }
            if (pendingBatch) {
              socket.send(JSON.stringify({ type: 'batch-edit', batchId: pendingBatch.batchId, edits: pendingBatch.edits }));
              return;
            }
            if (!isContinuation) stagedAppliedCount = 0;
            const regularEdits = [];
            const regularItems = [];
            const structuralEdits = [];
            const structuralItems = [];
            stagedEdits.forEach((propMap, source) => {
              propMap.forEach((item, key) => {
                const payload = {
                  file: item.parsed.file,
                  expectedDigest: item.parsed.expectedDigest,
                  line: item.parsed.line,
                  column: item.parsed.column,
                  hash: item.parsed.hash,
                  selector: item.parsed.cstSelector || null,
                  generation: currentGeneration,
                  viewportWidth: iframeWidth.current,
                  change: item.change
                };
                if (item.change && STAGED_STRUCTURAL_TYPES.has(item.change.type)) {
                  structuralItems.push({ source, key, item });
                  structuralEdits.push(payload);
                } else {
                  regularItems.push({ source, key, item });
                  regularEdits.push(payload);
                }
              });
            });

            // Structural actions (such as a staged drag-out detach) must each run in their own transaction.
            // Run non-structural edits first, then each structural edit one at a time after remapping.
            let edits = [];
            let items = [];
            let continueAfter = false;
            if (regularEdits.length > 0) {
              edits = regularEdits;
              items = regularItems;
              continueAfter = structuralEdits.length > 0;
            } else if (structuralEdits.length > 0) {
              edits = [structuralEdits[0]];
              items = [structuralItems[0]];
              continueAfter = structuralEdits.length > 1;
            }

            if (edits.length === 0) return;

            pendingBatch = { batchId: 'batch:' + crypto.randomUUID(), edits, items, continueAfter };
            socket.send(JSON.stringify({
              type: 'batch-edit',
              batchId: pendingBatch.batchId,
              edits: edits
            }));

            if (!isContinuation) showToast('info', 'Waiting for source persistence');
          }

          // ═══════════════════════════════════════════════════════════════
          // EDIT SCOPE
          // ═══════════════════════════════════════════════════════════════
          // The bridge reports the components that hold the selection, each with where it is used.
          // The server says which usages pass className down to the element and which cva options apply.
          function requestEditScopes() {
            const owners = (selectedElement && selectedElement.owners) || [];
            const levels = [];
            for (const source of [selectedElement && selectedElement.source, ...owners.map(owner => owner.source)]) {
              const parsed = source && parseSource(source);
              if (!parsed || parsed.cstSelector) break;
              const owner = owners[levels.length - 1];
              levels.push({ file: parsed.file, line: parsed.line, column: parsed.column, ...(owner ? { name: owner.name, props: owner.props } : {}) });
            }
            const key = levels.length < 2 ? '' : JSON.stringify(levels);
            // The bridge re-reports the selection on scroll and resize; keep the chosen scope while it is the same.
            if (key && key === editScopeKey) return;
            resetEditScope();
            if (!key || !socket || socket.readyState !== WebSocket.OPEN) return;
            editScopeKey = key;
            socket.send(JSON.stringify({ type: 'inspect-scopes', requestId: editScopeRequest, levels }));
          }

          /** Forget the scope and ignore any reply still on its way. */
          function resetEditScope() {
            editScope = null;
            editScopeKey = '';
            editScopeRequest++;
            document.getElementById('edit-scope-row').style.display = 'none';
          }

          function acceptEditScopes(message) {
            if (message.type !== 'edit-scopes' || message.requestId !== editScopeRequest || !selectedElement || !message.success) return;
            (message.files || []).forEach(item => {
              if (typeof setFileDigest === 'function') setFileDigest(item.file, item.digest);
              else fileDigests.set(normalizePathSlash(item.file), item.digest);
            });
            const owners = selectedElement.owners;
            // Inside a component, an element that does not take the component's className has no usage to choose.
            if (!owners[0].root && !message.forwards[0] && !(message.variants || []).length) return;
            const where = source => { const parsed = parseSource(source); return parsed ? normalizePathSlash(parsed.file).split('/').pop() + ':' + parsed.line : ''; };
            const element = selectedElement.source;
            const scopes = [{ element, source: element, label: 'Every <' + owners[0].name + '> · ' + where(element) }];
            const used = message.forwards.length;
            for (let level = 1; level <= used; level++) {
              const owner = owners[level - 1];
              const blocked = message.forwards.slice(0, level).findIndex(forwards => !forwards);
              scopes.push({ element, source: owner.source,
                label: (level < used ? 'Every <' + owners[level].name + '>' : 'This <' + owner.name + '>') + ' · ' + where(owner.source),
                reason: blocked < 0 ? '' : '<' + owners[blocked].name + '> does not pass className to the element inside it' });
            }
            for (const variant of message.variants || []) {
              scopes.push({ element, source: element, variant: { group: variant.group, option: variant.option },
                label: 'Every <' + owners[0].name + ' ' + variant.group + '="' + variant.option + '">'
                  + (variant.shared ? ' · all ' + variant.definition + ' users' : '') });
            }
            const select = document.getElementById('edit-scope');
            select.replaceChildren(...scopes.map((scope, index) => {
              const option = document.createElement('option');
              option.value = String(index);
              option.textContent = scope.reason ? scope.label + ' (not passed down)' : scope.label;
              option.disabled = !!scope.reason;
              if (scope.reason) option.title = scope.reason;
              return option;
            }));
            // Like a Figma instance, default to the outermost usage that reaches the element. Inline styles
            // cannot reach a usage, so with that format (the default without Tailwind) stay on every instance.
            let chosen = 0;
            if (mutationScope.capture({ type: 'style' }).authoringRepresentation !== 'inline') {
              scopes.forEach((scope, index) => { if (index && !scope.variant && !scope.reason) chosen = index; });
            }
            select.value = String(chosen);
            select.onchange = () => { editScope = scopes[Number(select.value)]; };
            editScope = scopes[chosen];
            document.getElementById('edit-scope-row').style.display = 'block';
            // The picker states where edits go; a shared-source warning beside it would only repeat that.
            document.getElementById('source-mapping-error').hidden = true;
          }

          /** Class edits for the selection go to its chosen scope; other edits stay on the element. */
          function scopedEdit(source, change) {
            // A scope belongs to the element it was computed for, even if the selection changed without a new report.
            if (!editScope || !selectedElement || source !== selectedElement.source || editScope.element !== source
              || (editScope.source === source && !editScope.variant)) return { source, change };
            if (!['class', 'multi-class', 'style'].includes(change.type)) return { source, change };
            // Inline styles land on the definition's element, so they cannot follow a usage or variant scope.
            if (change.authoringRepresentation === 'inline') {
              showToast('info', 'Inline styles cannot target this scope. Choose Tailwind, or edit every <' + selectedElement.owners[0].name + '>.');
              return null;
            }
            const routed = change.type === 'style' ? { ...change, authoringRepresentation: 'tailwind' } : change;
            return { source: editScope.source, change: editScope.variant ? { ...routed, variant: editScope.variant } : routed };
          }

          function sendEdit(change, fromPage) {
            if (!selectedElement) return;
            change = mutationScope.capture(change);
            const scoped = scopedEdit(selectedElement.source, change);
            if (!scoped) return;
            const target = scoped.source;
            change = scoped.change;

            // Intercept style & class edits when Staged Mode is enabled
            if ((stagingModeActive || fromPage) && change.type !== 'position' && change.type !== 'bake-position') {
              stageEdit(target, change, selectedElement.source, fromPage);
              return;
            }

            if (!socket || socket.readyState !== WebSocket.OPEN) return;

            // Apply optimistically immediately
            if (change.type === 'class' && change.property) {
              applyOptimisticStyle(selectedElement.source, { [change.property]: change.value });
            }
            if (change.type === 'text') {
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({
                  type: 'glide:optimistic-text',
                  source: selectedElement.source,
                  value: change.value
                }, '*');
              }
            }

            _pendingEdits.push({ source: target, change });

            if (_editTimer) clearTimeout(_editTimer);
            _editTimer = setTimeout(() => {
              _editTimer = null;
              const queue = _pendingEdits.slice();
              _pendingEdits = [];

              if (!socket || socket.readyState !== WebSocket.OPEN) return;

              queue.forEach(item => {
                const parsed = parseSource(item.source);
                if (!parsed) return;
                const targetFile = parsed.file || currentFile;
                socket.send(JSON.stringify({
                  type: 'edit',
                  file: targetFile,
                  line: parsed.line,
                  column: parsed.column,
                  hash: parsed.hash,
                  selector: parsed.cstSelector || null,
                  generation: currentGeneration,
                  viewportWidth: iframeWidth.current,
                  change: item.change
                }));
              });
            }, 80);
          }

          // ═══════════════════════════════════════════════════════════════
          // SOURCE HELPERS
          // ═══════════════════════════════════════════════════════════════
          function normalizePathSlash(str) {
            if (!str || typeof str !== 'string') return '';
            return str.split(String.fromCharCode(92)).join('/');
          }

          const sourceFileAliases = new Map();
          function sameSourceFile(a, b) {
            const first = sourceFileAliases.get(normalizePathSlash(a)) || normalizePathSlash(a);
            const second = sourceFileAliases.get(normalizePathSlash(b)) || normalizePathSlash(b);
            if (!first || !second) return false;
            return /^[a-z]:/i.test(first) && /^[a-z]:/i.test(second)
              ? first.toLowerCase() === second.toLowerCase() : first === second;
          }

          // Remaps of saves the page has not re-rendered yet: until it does, its stamps hold the coordinates before them.
          let pendingStampRemaps = [];
          function trackStaleStamps(remaps) {
            const fileOf = id => (parseSource(id) || {}).file;
            const at = (file, point) => file + ':' + point.line + ':' + point.column;
            const saved = new Set(remaps.map(item => fileOf(item.oldSourceId)));
            const carried = new Set();
            const composed = pendingStampRemaps.flatMap(item => {
              const file = fileOf(item.oldSourceId);
              if (!saved.has(file)) return [item];
              // The page still shows the older coordinates: carry them through this save too.
              const id = at(file, item.newCoordinates);
              carried.add(id);
              const next = remaps.find(remap => remap.oldSourceId === id);
              return next ? [{ ...item, newHash: next.newHash, newCoordinates: next.newCoordinates }] : [];
            });
            // Only a stamp that moved needs translating. An unmoved one is right as it is, and the page never
            // re-renders it, so keeping it would attach a hash that a later outside edit can make stale.
            const moved = item => { const old = parseSource(item.oldSourceId); return !!old && at(old.file, old) !== at(old.file, item.newCoordinates); };
            pendingStampRemaps = composed.concat(remaps.filter(item => !carried.has(item.oldSourceId))).filter(moved);
          }
          /** The page re-rendered, so its stamps are current again. */
          function pageRendered() {
            pendingStampRemaps = [];
            // Pins drawn at startup were checked against an empty frame. The page is showing its elements now.
            if (typeof renderComments === 'function') renderComments();
            // A duplicate is selected once the page shows it, as design tools do.
            const frame = primaryPreview();
            if (selectOnRender && frame && frame.contentWindow) frame.contentWindow.postMessage({ type: 'glide:select-element-by-id', id: selectOnRender }, '*');
            selectOnRender = null;
          }

          /**
           * Waits until the page shows the last save, so its stamps need no translating. The page can render
           * before the editor hears of it, and a translated reference would then read another element.
           * shortcut: gives up after 1.5 s and translates, for a page that never re-renders the save.
           */
          const agentWaits = new Set();
          async function renderSettled() {
            for (let waited = 0; pendingStampRemaps.length && waited < 1500; waited += 50) await new Promise(done => setTimeout(done, 50));
          }

          /** Stores a file's digest under this spelling, canonical Windows drive casing, and every alias. */
          function setFileDigest(file, digest) {
            const key = normalizePathSlash(file);
            if (!key) return;
            const canon = /^[a-z]:/i.test(key) ? key.charAt(0).toLowerCase() + key.slice(1) : key;
            fileDigests.set(key, digest);
            if (canon !== key) fileDigests.set(canon, digest);
            sourceFileAliases.forEach((target, alias) => {
              if (sameSourceFile(alias, key)) {
                fileDigests.set(alias, digest);
                const aliasCanon = /^[a-z]:/i.test(alias) ? alias.charAt(0).toLowerCase() + alias.slice(1) : alias;
                if (aliasCanon !== alias) fileDigests.set(aliasCanon, digest);
              }
            });
          }

          function getFileDigest(file) {
            const key = normalizePathSlash(file);
            if (!key) return undefined;
            if (fileDigests.has(key)) return fileDigests.get(key);
            const canon = /^[a-z]:/i.test(key) ? key.charAt(0).toLowerCase() + key.slice(1) : key;
            if (fileDigests.has(canon)) return fileDigests.get(canon);
            for (const [k, v] of fileDigests.entries()) {
              if (sameSourceFile(k, key)) return v;
            }
            return undefined;
          }

          function parseSource(source) {
            return sourceMapping.parse(source, currentFile);
          }

          function applyTransactionMappings(message) {
            if (!message.success) return;
            const changedFiles = message.changedFiles || [];
            // Read before the write below. Undo of a delete comes back as these bytes and carries no anchor mapping.
            const priorDigests = changedFiles.map(file => ({
              path: file.path,
              prior: (typeof getFileDigest === 'function' ? getFileDigest(file.path) : undefined)
                || (typeof fileDigests !== 'undefined' ? fileDigests.get(normalizePathSlash(file.path)) : undefined),
              next: file.newDigest
            }));
            changedFiles.forEach(file => {
              if (typeof setFileDigest === 'function') setFileDigest(file.path, file.newDigest);
              else fileDigests.set(normalizePathSlash(file.path), file.newDigest);
            });
            const remaps = message.selectionRemaps || [];
            const deleted = new Set(message.deletedSourceIds || []);
            const isDeleted = source => {
              const parsed = parseSource(source);
              return parsed && deleted.has(parsed.file + ':' + parsed.line + ':' + parsed.column);
            };
            selectedSources = selectedSources.filter(source => !isDeleted(source));
            for (const key of Array.from(selectionSnapshots.keys())) {
              if (isDeleted(key)) selectionSnapshots.delete(key);
            }
            if (selectedElement && isDeleted(selectedElement.source)) {
              selectedElement = null;
              selectedRects = [];
              selectedComputedStyles = null;
              selectedComputedSource = null;
              clearOverlay();
              showNoSelection();
            }
            if (glideClipboard && isDeleted(glideClipboard.source)) glideClipboard = null;
            // Another element may take a deleted one's place, so a request waiting for it must fail.
            // The request names every spelling; a relative one must match an absolute deletion record.
            if (typeof agentWaits !== 'undefined') agentWaits.forEach(payload => {
              const names = [];
              if (typeof payload.source === 'string') names.push(payload.source);
              if (payload.sources && payload.sources.forEach) payload.sources.forEach(item => { if (typeof item === 'string') names.push(item); });
              if (names.some(isDeleted)) payload.deleted = true;
            });

            const remap = source => (remaps.length ? sourceMapping.remap(source, remaps, currentFile) : source);
            if (typeof stagedEdits !== 'undefined' && stagedEdits.size) {
              const sameFilePath = (a, b) => (typeof sameSourceFile === 'function' ? sameSourceFile(a, b) : normalizePathSlash(a) === normalizePathSlash(b));
              const entries = Array.from(stagedEdits.entries());
              stagedEdits.clear();
              entries.forEach(([sourceKey, propMap]) => {
                if (isDeleted(sourceKey)) return;
                const nextKey = remap(sourceKey);
                const nextParsed = parseSource(nextKey);
                const updatedMap = stagedEdits.get(nextKey) || new Map();
                propMap.forEach((item, propKey) => {
                  const baseParsed = nextParsed ? { ...item.parsed, ...nextParsed } : { ...item.parsed };
                  const changed = changedFiles.find(f => baseParsed.file && sameFilePath(f.path, baseParsed.file));
                  const remapDigest = !changed && baseParsed.file
                    ? (remaps.find(r => r.newDigest && sameFilePath((parseSource(r.oldSourceId) || {}).file, baseParsed.file)) || {}).newDigest
                    : undefined;
                  const nextDigest = (changed && changed.newDigest) || remapDigest;
                  if (nextDigest) baseParsed.expectedDigest = nextDigest;
                  const nextPreview = item.previewTarget ? remap(item.previewTarget) : nextKey;
                  updatedMap.set(propKey, { ...item, parsed: baseParsed, previewTarget: nextPreview });
                });
                if (updatedMap.size) stagedEdits.set(nextKey, updatedMap);
              });
              if (typeof updateStagingBarUI === 'function') updateStagingBarUI();
            }

            // A deleted element keeps its last reference. Remapping it would attach the request to whatever landed there.
            // shortcut: undo past the snapshot that revived a request detaches it instead of retargeting the source. Upgrade when a restoration should follow the element.
            const restoring = message.action === 'undo' || message.action === 'redo' || typeof message.action === 'number';
            const history = (typeof historyStack !== 'undefined' && historyStack) ? historyStack : null;
            const historyIndex = history && typeof historyCurrentIndex === 'number' ? historyCurrentIndex : -1;
            const historyId = history && historyIndex >= 0 && history[historyIndex] ? history[historyIndex].id : '';
            const movedSource = source => {
              if (!remaps.length) return false;
              const next = remap(source);
              const at = value => { const parsed = parseSource(value); return parsed ? parsed.line + ':' + parsed.column : ''; };
              return at(next) !== at(source);
            };
            const applyAnchor = item => {
              if (!item || !item.source) return item;
              const parsed = parseSource(item.source);
              const same = (a, b) => (typeof sameSourceFile === 'function' ? sameSourceFile(a, b) : normalizePathSlash(a) === normalizePathSlash(b));
              const file = parsed && parsed.file ? priorDigests.find(entry => same(entry.path, parsed.file)) : undefined;
              if (!item.gone && isDeleted(item.source)) {
                const next = { ...item, gone: true, goneEntry: '' };
                if (file && file.next) next.goneDigest = file.next;
                if (file && typeof file.prior === 'string') next.reviveDigest = file.prior;
                return next;
              }
              if (item.gone && file && file.next && file.next === item.reviveDigest && !isDeleted(item.source)) {
                const restored = { ...item };
                delete restored.gone;
                if (historyId) restored.verifiedEntry = historyId;
                // Status for a delete arrives before its history entry exists. Undo has the entry on the redo stack.
                if (!restored.goneEntry && history && history[historyIndex + 1] && history[historyIndex + 1].id) restored.goneEntry = history[historyIndex + 1].id;
                else if (restored.goneEntry === '') delete restored.goneEntry;
                return restored;
              }
              // The same bytes can come from deleting a different element. Only this delete's history entry counts.
              if (!item.gone && item.goneEntry && historyId && item.goneEntry === historyId) return { ...item, gone: true };
              // A jump can land past that entry. Every later snapshot still contains the deletion.
              const goneAt = (!item.gone && restoring && item.goneEntry && history) ? history.findIndex(entry => entry && entry.id === item.goneEntry) : -1;
              if (goneAt >= 0 && historyIndex >= goneAt && file && file.next && file.next !== item.reviveDigest && !movedSource(item.source)) {
                return { ...item, gone: true };
              }
              const verifiedAt = (!item.gone && restoring && item.verifiedEntry && history) ? history.findIndex(entry => entry && entry.id === item.verifiedEntry) : -1;
              if (verifiedAt >= 0 && historyIndex < verifiedAt && file && file.next && file.next !== item.reviveDigest && !movedSource(item.source)) {
                return { ...item, gone: true };
              }
              return item;
            };
            let commentsMoved = false;
            const revivedComments = new Set();
            if (typeof canvasComments !== 'undefined') {
              const detached = canvasComments.map(item => {
                const next = applyAnchor(item);
                if (item && item.gone && next && !next.gone) revivedComments.add(next);
                return next;
              });
              if (detached.some((item, index) => item !== canvasComments[index])) { canvasComments = detached; commentsMoved = true; }
            }
            let draftRevived = false;
            if (typeof draftAnchor !== 'undefined' && draftAnchor) {
              const nextDraft = applyAnchor(draftAnchor);
              if (nextDraft !== draftAnchor) {
                if (draftAnchor.gone && nextDraft && !nextDraft.gone) draftRevived = true;
                draftAnchor = nextDraft;
              }
            }
            if (!remaps.length) {
              if (commentsMoved && typeof saveComments === 'function') saveComments();
              return;
            }
            trackStaleStamps(remaps);
            if (typeof canvasComments !== 'undefined' && canvasComments.some(item => item.source && !item.gone && !revivedComments.has(item))) {
              canvasComments = canvasComments.map(item => (item.source && !item.gone && !revivedComments.has(item) ? { ...item, source: remap(item.source) } : item));
              commentsMoved = true;
            }
            if (typeof draftAnchor !== 'undefined' && draftAnchor && draftAnchor.source && !draftAnchor.gone && !draftRevived) {
              const nextSource = remap(draftAnchor.source);
              if (nextSource !== draftAnchor.source) draftAnchor = { ...draftAnchor, source: nextSource };
            }
            if (commentsMoved && typeof saveComments === 'function') saveComments();
            selectedSources = selectedSources.map(remap);
            if (selectionSnapshots.size) {
              const entries = Array.from(selectionSnapshots.entries());
              selectionSnapshots.clear();
              entries.forEach(([key, snapshot]) => { selectionSnapshots.set(remap(key), snapshot); });
            }
            if (selectedElement) selectedElement = { ...selectedElement, source: remap(selectedElement.source) };
            if (selectedComputedSource) selectedComputedSource = remap(selectedComputedSource);
            if (glideClipboard && glideClipboard.source) glideClipboard.source = remap(glideClipboard.source);
            // Edits still waiting to be sent were aimed at the coordinates before this save.
            if (_styleTimers.size) {
              const remappedTimers = Array.from(_styleTimers.entries());
              _styleTimers.clear();
              remappedTimers.forEach(([oldKey, entry]) => {
                entry.target = remap(entry.target);
                const nextKey = entry.scopeKey ? (entry.target + ' ' + entry.scopeKey) : oldKey;
                entry.key = nextKey;
                const existing = _styleTimers.get(nextKey);
                if (existing && existing !== entry) {
                  if (existing.timer) clearTimeout(existing.timer);
                  entry.change = {
                    ...entry.change,
                    value: { ...(existing.change && existing.change.value ? existing.change.value : {}), ...(entry.change && entry.change.value ? entry.change.value : {}) },
                    tokens: { ...(existing.change && existing.change.tokens ? existing.change.tokens : {}), ...(entry.change && entry.change.tokens ? entry.change.tokens : {}) }
                  };
                }
                _styleTimers.set(nextKey, entry);
              });
            }
            _pendingEdits.forEach(item => { item.source = remap(item.source); });
            if (typeof agentWaits !== 'undefined') agentWaits.forEach(payload => {
              const names = [];
              if (typeof payload.source === 'string') names.push(payload.source);
              if (payload.sources && payload.sources.forEach) payload.sources.forEach(item => { if (typeof item === 'string' && names.indexOf(item) < 0) names.push(item); });
              if (!names.length) return;
              const next = names.map(remap);
              const place = source => { const parsed = parseSource(source); return parsed ? parsed.line + ':' + parsed.column : ''; };
              const moved = next.filter((item, index) => place(item) !== place(names[index]));
              // A spelling that did not move still names the old coordinates, which may now belong to someone else.
              const kept = moved.length ? moved : next;
              payload.source = kept[0];
              payload.sources = kept;
            });
            // Digest aliases use the path spelling carried by the source stamp.
            remaps.forEach(item => {
              const target = parseSource(item.oldSourceId);
              if (target && item.newDigest) {
                if (typeof setFileDigest === 'function') setFileDigest(target.file, item.newDigest);
                else fileDigests.set(target.file, item.newDigest);
              }
            });
          }

          function isSourceMatch(a, b) {
            if (!a || !b) return false;
            if (a === b) return true;
            const normA = normalizePathSlash(String(a)).trim().toLowerCase();
            const normB = normalizePathSlash(String(b)).trim().toLowerCase();
            if (normA === normB) return true;

            const parsedA = parseSource(a);
            const parsedB = parseSource(b);
            if (parsedA && parsedB && parsedA.line && parsedB.line) {
              if (parsedA.line === parsedB.line && parsedA.column === parsedB.column) {
                if (!parsedA.file || !parsedB.file) return true;
                const fileA = normalizePathSlash(parsedA.file).toLowerCase();
                const fileB = normalizePathSlash(parsedB.file).toLowerCase();
                if (fileA === fileB || fileA.endsWith(fileB) || fileB.endsWith(fileA)) return true;
              }
            }

            const partsA = normA.split(':');
            const partsB = normB.split(':');
            if (partsA.length >= 3 && partsB.length >= 3) {
              const lineA = partsA[partsA.length - 2];
              const colA = partsA[partsA.length - 1];
              const lineB = partsB[partsB.length - 2];
              const colB = partsB[partsB.length - 1];
              if (lineA === lineB && colA === colB) {
                const fileA = partsA.slice(0, -2).join(':');
                const fileB = partsB.slice(0, -2).join(':');
                if (!fileA || !fileB || fileA === fileB || fileA.endsWith(fileB) || fileB.endsWith(fileA)) {
                  return true;
                }
              }
            } else if (partsA.length >= 2 && partsB.length >= 2) {
              const suffixA = ':' + partsA.slice(-2).join(':');
              const suffixB = ':' + partsB.slice(-2).join(':');
              if (suffixA === suffixB) {
                const fileA = partsA.slice(0, -2).join(':');
                const fileB = partsB.slice(0, -2).join(':');
                if (!fileA || !fileB || fileA === fileB || fileA.endsWith(fileB) || fileB.endsWith(fileA)) {
                  return true;
                }
              }
            }
            return false;
          }

          function isSourceSelected(src, sources) {
            if (!src || !sources || !sources.length) return false;
            return sources.some(s => isSourceMatch(src, s));
          }

          function convertNodeIdToSource(nodeId, file) {
            if (!nodeId || typeof nodeId !== 'string') return '';
            const match = nodeId.match(/^line:([0-9]+):col:([0-9]+)(?::([a-fA-F0-9]+))?$/);
            if (match) {
              const line = parseInt(match[1], 10);
              const col = parseInt(match[2], 10) + 1;
              // Omit hash — DOM data-gl-source is stamped as "file:line:col" only
              return (file ? normalizePathSlash(file) + ':' : '') + line + ':' + col;
            }
            return nodeId;
          }

          function findParentNodeInTree(tree, targetId) {
            function search(nodes, id) {
              for (const node of nodes) {
                for (const child of node.children || []) {
                  if (child.id === id) return node;
                  const found = search([child], id);
                  if (found) return found;
                }
              }
              return null;
            }
            return search(tree, targetId);
          }

          function sendLayerTextEdit(source, newText, node) {
            if (!source) return;
            const change = { type: 'text', value: newText };

            // 1. Optimistic live update to canvas
            const iframe = primaryPreview();
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'glide:optimistic-text',
                source: source,
                id: source,
                value: newText
              }, '*');
            }

            // 2. In-memory update of tree node
            if (node) {
              node.text = newText;
            }

            // 3. Staged Mode or Direct Mode
            if (stagingModeActive) {
              stageEdit(source, change);
            } else {
              if (socket && socket.readyState === WebSocket.OPEN) {
                const parsed = parseSource(source);
                if (parsed) {
                  const targetFile = parsed.file || currentFile;
                  socket.send(JSON.stringify({
                    type: 'edit',
                    file: targetFile,
                    line: parsed.line,
                    column: parsed.column,
                    hash: parsed.hash,
                    selector: parsed.cstSelector || null,
                    generation: currentGeneration,
                    viewportWidth: iframeWidth.current,
                    change: change
                  }));
                }
              }
            }

            // 4. Select element in iframe so properties panel is in sync
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'glide:select-element-by-id',
                id: source,
                isShift: false
              }, '*');
            }

            renderLayersTree(layerTree);
            showToast('success', 'Updated text to "' + (newText.length > 25 ? newText.slice(0, 22) + '…' : newText) + '"');
          }

          // ═══════════════════════════════════════════════════════════════
          // DEVICE PREVIEW
          // ═══════════════════════════════════════════════════════════════
          document.querySelectorAll('.device-btn[data-width]').forEach(btn => {
            btn.addEventListener('click', () => {
              const w = parseInt(btn.dataset.width, 10);
              setIframeWidth(w);
              document.querySelectorAll('.device-btn[data-width]').forEach(b => b.classList.remove('active'));
              btn.classList.add('active');
              document.getElementById('custom-width').value = '';
            });
          });

          document.getElementById('custom-width').addEventListener('change', (e) => {
            const w = parseInt(e.target.value, 10);
            if (w >= 100 && w <= 4000) {
              setIframeWidth(w);
              document.querySelectorAll('.device-btn[data-width]').forEach(b => b.classList.remove('active'));
            }
          });

          function setIframeWidth(px) {
            const frame = homePreview();
            if (frame && Number.isFinite(px) && px >= 100 && px <= 4000) {
              frame.style.width = px + 'px';
              iframeWidth.current = px;
              if (typeof renderBreakpointMirrors === 'function') renderBreakpointMirrors();
              drawRulers();
              if (typeof studioShell !== 'undefined' && studioShell) studioShell.syncViewport(px, parseInt(frame.style.height, 10) || frame.clientHeight || ${config.defaultViewport.height});
            }
          }

          function setIframeHeight(px) {
            const frame = homePreview();
            if (frame && Number.isFinite(px) && px >= 100 && px <= 4000) {
              frame.style.height = px + 'px';
              const wrapper = document.getElementById('frame-wrapper');
              if (wrapper) wrapper.style.removeProperty('height');
              const host = document.getElementById('breakpoint-mirrors');
              if (host) host.querySelectorAll('iframe[data-kind="breakpoint"]').forEach(mirror => { mirror.style.height = frame.style.height; });
              drawRulers();
              if (typeof studioShell !== 'undefined' && studioShell) studioShell.syncViewport(iframeWidth.current, px);
            }
          }

          // ═══════════════════════════════════════════════════════════════
          // ZOOM & PAN
          // ═══════════════════════════════════════════════════════════════
          function framePointFromClient(clientX, clientY) {
            const frame = primaryPreview();
            if (!frame) return { x: 0, y: 0 };
            const rect = frame.getBoundingClientRect();
            const scaleX = rect.width / frame.clientWidth || zoomLevel;
            const scaleY = rect.height / frame.clientHeight || zoomLevel;
            return { x: (clientX - rect.left) / scaleX, y: (clientY - rect.top) / scaleY };
          }

          function zoomCanvasTo(value, clientX, clientY) {
            if (!Number.isFinite(value)) return;
            const frame = primaryPreview();
            const viewport = document.getElementById('canvas-viewport');
            const container = document.getElementById('canvas-container');
            if (!frame || !viewport || !container) return;
            const canvasRect = container.getBoundingClientRect();
            const anchorX = Number.isFinite(clientX) ? clientX : canvasRect.left + canvasRect.width / 2;
            const anchorY = Number.isFinite(clientY) ? clientY : canvasRect.top + canvasRect.height / 2;
            const point = framePointFromClient(anchorX, anchorY);
            zoomLevel = Math.min(4, Math.max(0.1, value));
            viewport.style.transform = 'translate(' + panX + 'px,' + panY + 'px) scale(' + zoomLevel + ')';
            const nextRect = frame.getBoundingClientRect();
            panX += anchorX - (nextRect.left + point.x * (nextRect.width / frame.clientWidth));
            panY += anchorY - (nextRect.top + point.y * (nextRect.height / frame.clientHeight));
            applyTransform();
          }

          function applyTransform() {
            const vp = document.getElementById('canvas-viewport');
            vp.style.transform = 'translate(' + panX + 'px,' + panY + 'px) scale(' + zoomLevel + ')';
            document.getElementById('zoom-label').textContent = Math.round(zoomLevel * 100) + '%';
            document.querySelectorAll('.glide-selection-label').forEach(scaleSelectionLabel);
            // The page measures its drag threshold in screen pixels, so it needs the zoom.
            const appFrame = primaryPreview();
            if (appFrame && appFrame.contentWindow) appFrame.contentWindow.postMessage({ type: 'glide:set-zoom', zoom: zoomLevel }, '*');
            drawRulers();
          }

          function drawRulers() {
            if (!guidesVisible) {
              document.getElementById('glide-rulers-corner').style.display = 'none';
              document.getElementById('glide-ruler-h').style.display = 'none';
              document.getElementById('glide-ruler-v').style.display = 'none';
              return;
            }
            document.getElementById('glide-rulers-corner').style.display = 'block';
            document.getElementById('glide-ruler-h').style.display = 'block';
            document.getElementById('glide-ruler-v').style.display = 'block';

            drawRulerH();
            drawRulerV();
          }

          function drawRulerH() {
            const canvas = document.getElementById('ruler-h-canvas');
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            const dpr = window.devicePixelRatio || 1;
            const width = canvas.parentElement.clientWidth;
            const height = canvas.parentElement.clientHeight;

            canvas.width = width * dpr;
            canvas.height = height * dpr;
            ctx.scale(dpr, dpr);

            ctx.fillStyle = '#2c2c2c';
            ctx.fillRect(0, 0, width, height);

            ctx.strokeStyle = '#444444';
            ctx.fillStyle = '#888888';
            ctx.font = '9px monospace';
            ctx.lineWidth = 1;

            const iframe = primaryPreview();
            if (!iframe) return;
            const originX = iframe.getBoundingClientRect().left - canvas.getBoundingClientRect().left;

            const startX = Math.floor(-originX / zoomLevel);
            const endX = Math.ceil((width - originX) / zoomLevel);

            let step = 100;
            if (zoomLevel > 2) step = 10;
            else if (zoomLevel > 0.6) step = 50;
            else if (zoomLevel > 0.25) step = 100;
            else step = 500;

            const firstTick = Math.floor(startX / step) * step;

            for (let x = firstTick; x <= endX; x += step) {
              const rx = x * zoomLevel + originX;
              if (rx < 0 || rx > width) continue;

              ctx.beginPath();
              ctx.moveTo(rx, height);
              ctx.lineTo(rx, height - 8);
              ctx.stroke();

              ctx.fillText(x.toString(), rx + 2, height - 10);

              const subStep = step / 10;
              for (let j = 1; j < 10; j++) {
                const sx = rx + j * subStep * zoomLevel;
                if (sx >= 0 && sx <= width) {
                  ctx.beginPath();
                  ctx.moveTo(sx, height);
                  ctx.lineTo(sx, height - (j === 5 ? 5 : 3));
                  ctx.stroke();
                }
              }
            }
          }

          function drawRulerV() {
            const canvas = document.getElementById('ruler-v-canvas');
            if (!canvas) return;
            const ctx = canvas.getContext('2d');
            const dpr = window.devicePixelRatio || 1;
            const width = canvas.parentElement.clientWidth;
            const height = canvas.parentElement.clientHeight;

            canvas.width = width * dpr;
            canvas.height = height * dpr;
            ctx.scale(dpr, dpr);

            ctx.fillStyle = '#2c2c2c';
            ctx.fillRect(0, 0, width, height);

            ctx.strokeStyle = '#444444';
            ctx.fillStyle = '#888888';
            ctx.font = '9px monospace';
            ctx.lineWidth = 1;

            const iframe = primaryPreview();
            if (!iframe) return;
            const originY = iframe.getBoundingClientRect().top - canvas.getBoundingClientRect().top;

            const startY = Math.floor(-originY / zoomLevel);
            const endY = Math.ceil((height - originY) / zoomLevel);

            let step = 100;
            if (zoomLevel > 2) step = 10;
            else if (zoomLevel > 0.6) step = 50;
            else if (zoomLevel > 0.25) step = 100;
            else step = 500;

            const firstTick = Math.floor(startY / step) * step;

            for (let y = firstTick; y <= endY; y += step) {
              const ry = y * zoomLevel + originY;
              if (ry < 0 || ry > height) continue;

              ctx.beginPath();
              ctx.moveTo(width, ry);
              ctx.lineTo(width - 8, ry);
              ctx.stroke();

              ctx.save();
              ctx.translate(width - 10, ry + 2);
              ctx.rotate(-Math.PI / 2);
              ctx.fillText(y.toString(), 2, 0);
              ctx.restore();

              const subStep = step / 10;
              for (let j = 1; j < 10; j++) {
                const sy = ry + j * subStep * zoomLevel;
                if (sy >= 0 && sy <= height) {
                  ctx.beginPath();
                  ctx.moveTo(width, sy);
                  ctx.lineTo(width - (j === 5 ? 5 : 3), sy);
                  ctx.stroke();
                }
              }
            }
          }

          document.getElementById('zoom-in').addEventListener('click', () => zoomCanvasTo(zoomLevel + 0.1));
          document.getElementById('zoom-out').addEventListener('click', () => zoomCanvasTo(zoomLevel - 0.1));
          document.getElementById('zoom-fit').addEventListener('click', fitToScreen);

          function fitSelection() {
            const rects = selectedRects.length ? selectedRects : (selectedRect ? [selectedRect] : []);
            if (!rects.length) { showToast('info', 'Select an object to fit.'); return; }
            const left = Math.min(...rects.map(r => r.x));
            const top = Math.min(...rects.map(r => r.y));
            const right = Math.max(...rects.map(r => r.x + r.width));
            const bottom = Math.max(...rects.map(r => r.y + r.height));
            const container = document.getElementById('canvas-container');
            const frame = primaryPreview();
            const bounds = container.getBoundingClientRect();
            const scale = Math.min((bounds.width - 120) / Math.max(1, right - left), (bounds.height - 160) / Math.max(1, bottom - top), 4);
            zoomCanvasTo(Math.max(0.1, scale));
            const frameBounds = frame.getBoundingClientRect();
            panX += bounds.left + bounds.width / 2 - (frameBounds.left + (left + right) / 2 * zoomLevel);
            panY += bounds.top + bounds.height / 2 - (frameBounds.top + (top + bottom) / 2 * zoomLevel);
            applyTransform();
          }

          const editorNavigation = (${createEditorNavigation.toString()})(document, {
            zoom: zoomCanvasTo, fit: fitToScreen, selection: fitSelection
          });

          function fitToScreen() {
            const container = document.getElementById('canvas-container');
            const frame = homePreview();
            if (!container || !frame) return;
            const cw = Math.max(1, container.clientWidth - 80);
            const ch = Math.max(1, container.clientHeight - 80);
            const fw = frame.clientWidth;
            const fh = frame.clientHeight;
            if (!fw || !fh) return;
            zoomLevel = Math.min(cw / fw, ch / fh, 1);
            panX = 0; panY = 0;
            applyTransform();
          }

          // Ctrl+Scroll zoom, normal Scroll to scroll iframe via postMessage
          document.getElementById('canvas-container').addEventListener('wheel', (e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              zoomCanvasTo(zoomLevel - e.deltaY * 0.001, e.clientX, e.clientY);
            } else {
              e.preventDefault();
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({
                  type: 'glide:scroll-by',
                  x: e.deltaX,
                  y: e.deltaY
                }, '*');
              }
            }
          }, { passive: false });

          // Snapping state
          let snapObjectEnabled = true;
          let snapPixelEnabled = true;

          const btnSnapObject = document.getElementById('btn-snap-object');
          const btnSnapPixel = document.getElementById('btn-snap-pixel');

          if (btnSnapObject) {
            btnSnapObject.addEventListener('click', () => {
              snapObjectEnabled = !snapObjectEnabled;
              btnSnapObject.classList.toggle('active', snapObjectEnabled);
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({
                  type: 'glide:set-snap-object',
                  enabled: snapObjectEnabled
                }, '*');
              }
            });
          }

          if (btnSnapPixel) {
            btnSnapPixel.addEventListener('click', () => {
              snapPixelEnabled = !snapPixelEnabled;
              btnSnapPixel.classList.toggle('active', snapPixelEnabled);
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({
                  type: 'glide:set-snap-pixel',
                  enabled: snapPixelEnabled
                }, '*');
              }
            });
          }

          // ═══════════════════════════════════════════════════════════════
          // ═══════════════════════════════════════════════════════════════
          // TOOL DEFINITIONS & STATE MACHINE
          // ═══════════════════════════════════════════════════════════════
          const TOOL_CONFIGS = {
            select: {
              cursor: 'default',
              needsBlocker: false,
              toast: null
            },
            hand: {
              cursor: 'grab',
              needsBlocker: true,
              toast: null
            },
            frame: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: '📐 Click & drag to draw a frame container'
            },
            rect: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: '▭ Click & drag to draw a rectangle'
            },
            ellipse: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: '⬭ Click & drag to draw an ellipse'
            },
            text: {
              cursor: 'text',
              needsBlocker: true,
              toast: 'T Click & drag to add text'
            },
            line: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: 'Click and drag to draw a line'
            },
            arrow: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: 'Click and drag to draw an arrow'
            },
            polygon: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: 'Click and drag to draw a polygon'
            },
            star: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: 'Click and drag to draw a star'
            },
            pen: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: 'Click to add points. Enter writes the path.'
            },
            comment: {
              cursor: 'crosshair',
              needsBlocker: true,
              toast: '💬 Click canvas to drop a comment pin'
            }
          };
          const DRAW_TOOLS = ['frame', 'rect', 'ellipse', 'text', 'line', 'arrow', 'polygon', 'star'];
          let penPoints = [];
          let penDrag = null;

          function setTool(name) {
            if (name === 'reaction') {
              toggleReactionSelector();
              return;
            }
            currentTool = name;
            syncMirrorInput();
            if (name !== 'pen') {
              penPoints = [];
              const penEl = document.getElementById('pen-overlay');
              if (penEl) { penEl.style.display = 'none'; penEl.innerHTML = ''; }
            }
            document.querySelectorAll('.tool-btn').forEach(b => {
              b.classList.remove('active');
              b.setAttribute('aria-pressed', String(b.dataset.tool === name));
            });
            const btn = document.querySelector('[data-tool="' + name + '"]');
            if (btn) btn.classList.add('active');

            const config = TOOL_CONFIGS[name] || TOOL_CONFIGS.select;
            const container = document.getElementById('canvas-container');
            const blocker = document.getElementById('iframe-blocker');

            if (container) container.style.cursor = config.cursor;
            if (blocker) {
              if (config.needsBlocker) {
                blocker.style.display = 'block';
                blocker.style.cursor = config.cursor;
              } else if (!isResizing && !isDragging && !isDrawingShape) {
                blocker.style.display = 'none';
                blocker.style.cursor = 'default';
              }
            }
            if (config.toast) {
              showToast('info', config.toast);
            }
          }

          document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.tool === currentTool));
            btn.addEventListener('click', () => setTool(btn.dataset.tool));
          });

          // ═══════════════════════════════════════════════════════════════
          // KEYBOARD SHORTCUTS
          // ═══════════════════════════════════════════════════════════════
          document.addEventListener('keydown', (e) => {
            // Don't fire if typing in an input
            if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog[open]')) return;
            if (document.querySelector('#editor-zoom-menu:popover-open')) return;

            const key = e.key;
            const ctrl = e.ctrlKey || e.metaKey;

            if (!ctrl && key === '?') { e.preventDefault(); editorNavigation.showHelp(); return; }
            if (!ctrl && e.shiftKey && e.code === 'Digit1') { e.preventDefault(); fitToScreen(); return; }
            if (!ctrl && e.shiftKey && e.code === 'Digit2') { e.preventDefault(); fitSelection(); return; }

            // Grid has its own shortcut; Ctrl+G is reserved for grouping.
            if (!ctrl && e.shiftKey && key.toLowerCase() === 'g') {
              e.preventDefault();
              const gridBtn = document.getElementById('btn-toggle-grid');
              if (gridBtn) gridBtn.click();
              if (typeof studioShell !== 'undefined' && studioShell && studioShell.syncPrefsMenuLabels) studioShell.syncPrefsMenuLabels();
              return;
            }

            // Toggle guides: Ctrl+;
            if (ctrl && key === ';') {
              e.preventDefault();
              const guidesBtn = document.getElementById('btn-toggle-guides');
              if (guidesBtn) guidesBtn.click();
              if (typeof studioShell !== 'undefined' && studioShell && studioShell.syncPrefsMenuLabels) studioShell.syncPrefsMenuLabels();
              return;
            }

            // Tool shortcuts
            if (!ctrl && key === 'v') { setTool('select'); return; }
            if (!ctrl && (key === 'h' || key === 'H')) { setTool('hand'); return; }
            if (!ctrl && (key === 'f' || key === 'F' || key === 'a' || key === 'A')) { setTool('frame'); return; }
            if (!ctrl && (key === 'r' || key === 'R')) { setTool('rect'); return; }
            if (!ctrl && (key === 'o' || key === 'O')) { setTool('ellipse'); return; }
            if (!ctrl && (key === 't' || key === 'T')) { setTool('text'); return; }
            if (typeof currentTool !== 'undefined' && currentTool === 'pen' && key === 'Enter') {
              e.preventDefault();
              if (typeof penPoints !== 'undefined' && penPoints.length >= 2) commitPen();
              return;
            }
            if (!ctrl && e.shiftKey && (key === 'l' || key === 'L')) { setTool('arrow'); return; }
            if (!ctrl && (key === 'l' || key === 'L')) { setTool('line'); return; }
            if (!ctrl && (key === 'p' || key === 'P')) { setTool('pen'); return; }
            if (!ctrl && (key === 'c' || key === 'C')) { setTool('comment'); return; }
            if (!ctrl && (key === 'e' || key === 'E')) { toggleReactionSelector(); return; }

            // Number keys 1-8 for reaction picker
            const reactionEmojis = ['👍', '❤️', '🔥', '🎉', '🚀', '👀', '💡', '💯'];
            const numKey = parseInt(key, 10);
            if (!ctrl && numKey >= 1 && numKey <= 8) {
              const bar = document.getElementById('reaction-selector-bar');
              if (bar && bar.style.display !== 'none') {
                e.preventDefault();
                triggerFlyingReaction(reactionEmojis[numKey - 1]);
                return;
              }
            }

            // Escape = cancel drawing / deselect / reset tool
            if (key === 'Escape') {
              if (typeof currentTool !== 'undefined' && currentTool === 'pen' && typeof penPoints !== 'undefined' && penPoints.length >= 2) {
                e.preventDefault();
                commitPen();
                return;
              }
              if (isDrawingShape) {
                isDrawingShape = false;
                const dp = document.getElementById('draw-preview');
                if (dp) dp.style.display = 'none';
              }
              if (currentTool !== 'select') {
                setTool('select');
                return;
              }
              selectedElement = null;
              selectedRect = null;
              selectedComputedStyles = null;
              selectedComputedSource = null;
              selectedSources = [];
              selectedRects = [];
              selectionSnapshots.clear();
              hoveredElement = null;
              hoveredRect = null;
              resetEditScope();
              clearOverlay();
              showNoSelection();
              document.querySelectorAll('.layer-item.active').forEach(item => item.classList.remove('active'));
              if (typeof workspaceCanvas !== 'undefined' && workspaceCanvas) {
                workspaceCanvas.clearSelection();
                workspaceCanvas.refresh();
              }
              const escFrame = primaryPreview();
              if (escFrame && escFrame.contentWindow) {
                escFrame.contentWindow.postMessage({ type: 'glide:clear-selection' }, '*');
              }
              return;
            }

            // Toggle left sidebar [ / Send to Back
            if (!ctrl && key === '[') {
              e.preventDefault();
              if (selectedSources.length > 0) {
                triggerArrange('back');
              } else {
                toggleLeft();
              }
              return;
            }
            // Toggle right sidebar ] / Bring to Front
            if (!ctrl && key === ']') {
              e.preventDefault();
              if (selectedSources.length > 0) {
                triggerArrange('front');
              } else {
                toggleRight();
              }
              return;
            }
            // Bring Forward Ctrl+]
            if (ctrl && key === ']') {
              e.preventDefault();
              if (selectedSources.length > 0) {
                triggerArrange('forward');
              }
              return;
            }
            // Send Backward Ctrl+[
            if (ctrl && key === '[') {
              e.preventDefault();
              if (selectedSources.length > 0) {
                triggerArrange('backward');
              }
              return;
            }
            // Toggle both sidebars \\\\
            if (key === '\\\\') {
              e.preventDefault();
              if (!leftSidebar || !rightSidebar) return;
              const leftState = leftSidebar.classList.contains('collapsed');
              const rightState = rightSidebar.classList.contains('collapsed');
              const expand = leftState && rightState;
              leftSidebar.classList.toggle('collapsed', !expand);
              rightSidebar.classList.toggle('collapsed', !expand);
              if (btnLeft) btnLeft.classList.toggle('active', expand);
              if (btnRight) btnRight.classList.toggle('active', expand);
              return;
            }

            // Ctrl+G = Group, Ctrl+Shift+G = Ungroup
            if (ctrl && (key === 'g' || key === 'G') && !e.shiftKey) {
              e.preventDefault();
              triggerGroup();
              return;
            }
            if (ctrl && (key === 'g' || key === 'G') && e.shiftKey) {
              e.preventDefault();
              triggerUngroup();
              return;
            }

            // Toggle history panel: Ctrl+Alt+H
            if (ctrl && e.altKey && (key === 'h' || key === 'H')) {
              e.preventDefault();
              toggleHistory();
              return;
            }
            // Toggle code panel: Ctrl+Alt+C
            if (ctrl && e.altKey && (key === 'c' || key === 'C')) {
              e.preventDefault();
              toggleCodePanel();
              return;
            }
            // Toggle assets board: Ctrl+Alt+A
            if (ctrl && e.altKey && (key === 'a' || key === 'A')) {
              e.preventDefault();
              toggleAssets();
              return;
            }

            // Ctrl+Z = undo, Ctrl+Shift+Z / Ctrl+Y = redo
            if (ctrl && (key === 'z' || key === 'Z') && !e.shiftKey) {
              e.preventDefault();
              if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: 'undo' }));
                showToast('info', 'Undoing last change...');
              }
              return;
            }
            if (ctrl && (((key === 'z' || key === 'Z') && e.shiftKey) || key === 'y' || key === 'Y')) {
              e.preventDefault();
              if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: 'redo' }));
                showToast('info', 'Redoing last change...');
              }
              return;
            }

            // Ctrl+0 = fit, Ctrl+1 = 100%
            if (ctrl && key === '0') { e.preventDefault(); fitToScreen(); return; }
            if (ctrl && key === '1') { e.preventDefault(); zoomLevel = 1; panX = 0; panY = 0; applyTransform(); return; }

            // Arrow nudge (needs selected element)
            if (!selectedElement) return;
            const nudge = e.shiftKey ? 10 : 1;
            if (key === 'ArrowUp')    { e.preventDefault(); sendEdit({ type: 'class', property: 'marginTop', value: '-=' + nudge + 'px' }); return; }
            if (key === 'ArrowDown')  { e.preventDefault(); sendEdit({ type: 'class', property: 'marginTop', value: '+=' + nudge + 'px' }); return; }
            if (key === 'ArrowLeft')  { e.preventDefault(); sendEdit({ type: 'class', property: 'marginLeft', value: '-=' + nudge + 'px' }); return; }
            if (key === 'ArrowRight') { e.preventDefault(); sendEdit({ type: 'class', property: 'marginLeft', value: '+=' + nudge + 'px' }); return; }

            // Copy / Duplicate / Delete / Export (Ctrl+V leaves native paste event unblocked for system clipboard)
            if (ctrl && !e.altKey && (key === 'c' || key === 'C') && !e.shiftKey) { e.preventDefault(); triggerCopy(); return; }
            if (ctrl && (key === 'd' || key === 'D') && !e.shiftKey) { e.preventDefault(); triggerDuplicate(); return; }
            if (ctrl && (key === 'e' || key === 'E') && !e.shiftKey) { e.preventDefault(); triggerExport(); return; }
            if ((key === 'Delete' || key === 'Backspace') && !ctrl) { e.preventDefault(); triggerDelete(); return; }
          });

          // ═══════════════════════════════════════════════════════════════
          // ═══════════════════════════════════════════════════════════════
          // CANVAS INTERACTIONS & SHAPE DRAWING
          // ═══════════════════════════════════════════════════════════════
          const canvasContainer = document.getElementById('canvas-container');
          // Only the Select tool works inside an artboard other than the page. Any other tool acts on the
          // page alone: the stage goes back to it and the other artboards stop taking pointer events.
          function syncMirrorInput() {
            const pageOnly = currentTool !== 'select';
            if (pageOnly && activeArtboard) activateArtboard(homePreview());
            const mirrors = document.getElementById('breakpoint-mirrors');
            if (mirrors) mirrors.classList.toggle('inert', pageOnly);
          }

          // ── E2 LIVE PREVIEW PANEL & POP-OUT ──────────────────────────────
          // Artboards stay frozen in design mode; the running app lives in #live-preview-iframe
          // (or a popped-out window) and is never trusted to send edits or selection to the editor.
          let livePreviewOpen = false;
          let livePreviewReloadTimer = null;
          const livePreviewWidthKey = 'glide_live_preview_width_v1';
          function resolveLivePreviewTarget() {
            const home = homePreview();
            const homeUrl = (home && (home.getAttribute('data-glide-src') || home.src)) || '';
            if (!homeUrl) return null;
            const active = primaryPreview();
            let activeUrl = homeUrl;
            if (active && active !== home && active.dataset && active.dataset.kind === 'route') {
              activeUrl = active.getAttribute('data-glide-src') || active.src || homeUrl;
            } else if (typeof mirrorPageSrc === 'function') {
              activeUrl = mirrorPageSrc() || homeUrl;
            }
            return (${resolveLivePreviewUrl.toString()})(activeUrl, homeUrl, window.location.href, ${JSON.stringify(appBase)});
          }
          function syncLivePreview(forceReload) {
            const panel = document.getElementById('live-preview-panel');
            const frame = document.getElementById('live-preview-iframe');
            const routeEl = document.getElementById('live-preview-route');
            const btn = document.getElementById('btn-live-preview');
            if (btn) btn.setAttribute('aria-pressed', String(livePreviewOpen));
            if (panel) panel.classList.toggle('open', livePreviewOpen);
            if (!livePreviewOpen) {
              if (frame && frame.getAttribute('src') && frame.getAttribute('src') !== 'about:blank') {
                frame.removeAttribute('data-glide-src');
                frame.src = 'about:blank';
              }
              return;
            }
            const target = resolveLivePreviewTarget();
            if (!target || !frame) return;
            if (routeEl) routeEl.textContent = target.routeLabel || '/';
            const prevSrc = frame.getAttribute('data-glide-src') || '';
            if (prevSrc !== target.iframeUrl) {
              frame.setAttribute('data-glide-src', target.iframeUrl);
              frame.src = target.iframeUrl;
            } else if (forceReload) {
              if (frame.contentWindow) {
                frame.contentWindow.postMessage({ type: 'glide:reload' }, '*');
              } else {
                frame.src = target.iframeUrl;
              }
            }
          }
          function setLivePreviewOpen(open) {
            livePreviewOpen = !!open;
            if (livePreviewOpen) {
              const panel = document.getElementById('live-preview-panel');
              try {
                const saved = Number(window.localStorage.getItem(livePreviewWidthKey));
                if (panel && Number.isFinite(saved) && saved >= 280 && saved <= 960) panel.style.width = saved + 'px';
              } catch (_) {}
            }
            syncLivePreview(false);
            if (typeof drawRulers === 'function') drawRulers();
          }
          function scheduleLivePreviewReload() {
            if (!livePreviewOpen) return;
            if (livePreviewReloadTimer) clearTimeout(livePreviewReloadTimer);
            livePreviewReloadTimer = setTimeout(() => {
              livePreviewReloadTimer = null;
              syncLivePreview(true);
            }, 150);
          }
          function popOutLivePreview() {
            const target = resolveLivePreviewTarget();
            if (!target) { showToast('info', 'Load the app before popping out Live Preview.'); return; }
            window.open(target.popoutUrl, '_blank', 'noopener,noreferrer');
          }
          const livePreviewBtn = document.getElementById('btn-live-preview');
          if (livePreviewBtn) livePreviewBtn.addEventListener('click', () => setLivePreviewOpen(!livePreviewOpen));
          const livePreviewCloseBtn = document.getElementById('btn-live-preview-close');
          if (livePreviewCloseBtn) livePreviewCloseBtn.addEventListener('click', () => setLivePreviewOpen(false));
          const livePreviewReloadBtn = document.getElementById('btn-live-preview-reload');
          if (livePreviewReloadBtn) livePreviewReloadBtn.addEventListener('click', () => syncLivePreview(true));
          const livePreviewPopoutBtn = document.getElementById('btn-live-preview-popout');
          if (livePreviewPopoutBtn) livePreviewPopoutBtn.addEventListener('click', popOutLivePreview);
          const livePreviewResizer = document.getElementById('live-preview-resizer');
          if (livePreviewResizer) {
            livePreviewResizer.addEventListener('pointerdown', (e) => {
              const panel = document.getElementById('live-preview-panel');
              if (!panel || e.button !== 0) return;
              e.preventDefault();
              const startX = e.clientX;
              const startWidth = panel.getBoundingClientRect().width || 420;
              panel.classList.add('resizing');
              let finalWidth = startWidth;
              const onMove = (ev) => {
                const maxW = Math.min(960, Math.max(320, Math.round(window.innerWidth * 0.6)));
                finalWidth = Math.max(280, Math.min(maxW, Math.round(startWidth + (startX - ev.clientX))));
                panel.style.width = finalWidth + 'px';
              };
              const onUp = () => {
                panel.classList.remove('resizing');
                window.removeEventListener('pointermove', onMove);
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                try { window.localStorage.setItem(livePreviewWidthKey, String(finalWidth)); } catch (_) {}
                if (typeof drawRulers === 'function') drawRulers();
              };
              window.addEventListener('pointermove', onMove);
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onUp);
            });
          }
          // A gesture that begins in the editor (a handle, a tool, a pan) must not be handed to the page it passes over.
          // Pages never deliver their own pointer events to the editor, so a press seen here began on the editor.
          let activePointerGesture = false;
          function flushDeferredStyleTimers() {
            _styleTimers.forEach(entry => {
              if (!entry.deferred) return;
              entry.deferred = false;
              if (entry.timer) clearTimeout(entry.timer);
              if (typeof entry.flush === 'function') entry.timer = setTimeout(entry.flush, 0);
            });
          }
          const setGesture = on => {
            activePointerGesture = !!on;
            const mirrors = document.getElementById('breakpoint-mirrors');
            if (mirrors) mirrors.classList.toggle('gesture', on);
            if (!on) flushDeferredStyleTimers();
          };
          window.addEventListener('pointerdown', () => setGesture(true), true);
          ['pointerup', 'pointercancel', 'blur'].forEach(type => window.addEventListener(type, () => setGesture(false), true));
          function canvasPoint(event) {
            return framePointFromClient(event.clientX, event.clientY);
          }
          function insideFrame(x, y) {
            const frame = primaryPreview();
            return x >= 0 && y >= 0 && x < frame.clientWidth && y < frame.clientHeight;
          }
          function mutateWorkspace(source, change) {
            const parsed = parseSource(source);
            if (!parsed || !socket || socket.readyState !== WebSocket.OPEN) return;
            // The server rejects edits whose digest does not match the file on disk.
            const expectedDigest = typeof getFileDigest === 'function' ? getFileDigest(parsed.file) : fileDigests.get(normalizePathSlash(parsed.file));
            if (!expectedDigest) { showToast('error', 'Source mapping is not ready. Select the element again.'); return; }
            socket.send(JSON.stringify({ type: 'edit', ...parsed, expectedDigest, change }));
          }
          const workspaceCanvas = (${createWorkspaceCanvas.toString()})({
            host: document.getElementById('workspace-objects'), layers: document.getElementById('workspace-layers'),
            point: canvasPoint, inside: insideFrame, destination: resolveParentAtPoint, mutate: mutateWorkspace,
            error: message => showToast('error', message),
            select: source => { selectedElement = { source }; selectedSources = [source]; selectionSnapshots.clear(); selectedComputedStyles = null; selectedComputedSource = null; clearOverlay(); showNoSelection(); },
            sameFile: sameSourceFile
          });
          function detachToCanvas(source, x, y) {
            mutateWorkspace(source, { type: 'detach', workspaceId: crypto.randomUUID(), x: Math.round(x), y: Math.round(y) });
          }
          document.getElementById('btn-move-to-canvas').addEventListener('click', () => {
            if (!selectedElement) { showToast('info', 'Select an authored element first'); return; }
            const frame = primaryPreview();
            detachToCanvas(selectedElement.source, frame.clientWidth + 40, selectedRect ? selectedRect.y : 0);
          });

          function handleShapeDrawStart(e) {
            if (!DRAW_TOOLS.includes(currentTool)) return;
            if (e.button !== 0) return;
            const fw = document.getElementById('frame-wrapper');
            if (!fw) return;
            const fwRect = fw.getBoundingClientRect();
            const startX = Math.round((e.clientX - fwRect.left) / zoomLevel);
            const startY = Math.round((e.clientY - fwRect.top) / zoomLevel);

            isDrawingShape = true;
            drawStart = { x: startX, y: startY };

            const previewEl = document.getElementById('draw-preview');
            if (previewEl) {
              if (currentTool === 'rect') {
                previewEl.style.border = '2px solid #38bdf8';
                previewEl.style.background = 'rgba(56, 189, 248, 0.15)';
                previewEl.style.borderRadius = '0px';
              } else if (currentTool === 'ellipse') {
                previewEl.style.border = '2px solid #a78bfa';
                previewEl.style.background = 'rgba(167, 139, 250, 0.15)';
                previewEl.style.borderRadius = '50%';
              } else if (currentTool === 'frame') {
                previewEl.style.border = '2px dashed #94a3b8';
                previewEl.style.background = 'rgba(148, 163, 184, 0.1)';
                previewEl.style.borderRadius = '0px';
              } else if (currentTool === 'text') {
                previewEl.style.border = '1.5px dashed #38bdf8';
                previewEl.style.background = 'rgba(56, 189, 248, 0.08)';
                previewEl.style.borderRadius = '2px';
              } else if (currentTool === 'line' || currentTool === 'arrow') {
                previewEl.style.border = '1px solid #e2e8f0';
                previewEl.style.background = 'transparent';
                previewEl.style.borderRadius = '0px';
              } else if (currentTool === 'polygon' || currentTool === 'star') {
                previewEl.style.border = '2px solid #fbbf24';
                previewEl.style.background = 'rgba(251, 191, 36, 0.15)';
                previewEl.style.borderRadius = '0px';
              }
              previewEl.style.left = startX + 'px';
              previewEl.style.top = startY + 'px';
              previewEl.style.width = '0px';
              previewEl.style.height = '0px';
              previewEl.style.display = 'block';
            }
          }

          canvasContainer.addEventListener('pointerdown', (e) => {
            if (e.target && e.target.closest && e.target.closest('#figma-toolbar, #staging-bar, #reaction-selector-bar, #toast-container, .modal-overlay, #glide-rulers-corner, #glide-ruler-h, #glide-ruler-v, #artboard-chrome-bar')) return;
            if (currentTool === 'hand' || spaceHeld || e.button === 1) {
              isPanning = true;
              panStart = { x: e.clientX - panX, y: e.clientY - panY };
              canvasContainer.style.cursor = 'grabbing';
              const blocker = document.getElementById('iframe-blocker');
              if (blocker && blocker.style.display !== 'none') blocker.style.cursor = 'grabbing';
              try { canvasContainer.setPointerCapture(e.pointerId); } catch (err) {}
              e.preventDefault();
              return;
            }
            if (currentTool === 'pen' && e.button === 0) {
              const point = penFramePoint(e);
              if (!point) return;
              penPoints.push(point);
              showPen();
              e.preventDefault();
              return;
            }
            if (DRAW_TOOLS.includes(currentTool) && !isDrawingShape) {
              handleShapeDrawStart(e);
              if (isDrawingShape) {
                try { canvasContainer.setPointerCapture(e.pointerId); } catch (err) {}
                e.preventDefault();
              }
            }
          });

          window.addEventListener('resize', () => {
            drawRulers();
          });

          document.addEventListener('pointermove', (e) => {
            if (penDrag) {
              const dx = (e.clientX - penDrag.x) / zoomLevel;
              const dy = (e.clientY - penDrag.y) / zoomLevel;
              const box = penDrag.box;
              const rect = penDrag.rect;
              const point = penDrag.points[penDrag.index];
              point.x = Math.round((penDrag.origin.x + (rect.width ? dx * box.w / rect.width : 0)) * 100) / 100;
              point.y = Math.round((penDrag.origin.y + (rect.height ? dy * box.h / rect.height : 0)) * 100) / 100;
              if (penDrag.handle) {
                const at = penAnchorOverlay(point, box, rect);
                penDrag.handle.setAttribute('cx', at.x);
                penDrag.handle.setAttribute('cy', at.y);
              }
            }
            if (isDrawingShape) {
              const fw = document.getElementById('frame-wrapper');
              if (fw) {
                const fwRect = fw.getBoundingClientRect();
                const curX = Math.round((e.clientX - fwRect.left) / zoomLevel);
                const curY = Math.round((e.clientY - fwRect.top) / zoomLevel);
                const left = Math.min(drawStart.x, curX);
                const top = Math.min(drawStart.y, curY);
                const width = Math.abs(curX - drawStart.x);
                const height = Math.abs(curY - drawStart.y);

                const previewEl = document.getElementById('draw-preview');
                if (previewEl) {
                  previewEl.style.left = left + 'px';
                  previewEl.style.top = top + 'px';
                  previewEl.style.width = width + 'px';
                  previewEl.style.height = height + 'px';
                }
              }
            }
            if (isPanning) {
              panX = e.clientX - panStart.x;
              panY = e.clientY - panStart.y;
              applyTransform();
            }
            if (draggingGuide) {
              const iframe = primaryPreview();
              if (iframe) {
                const point = framePointFromClient(e.clientX, e.clientY);
                if (draggingGuide.axis === 'x') {
                  const pageX = Math.round(point.x / 8) * 8;
                  guides[draggingGuide.index].position = pageX;
                } else {
                  const pageY = Math.round(point.y / 8) * 8;
                  guides[draggingGuide.index].position = pageY;
                }
                drawOverlay();
                syncUserGuidesToIframe();
              }
            }
            if (isResizing && startRect && selectedElement) {
              const dx = (e.clientX - startPointerX) / zoomLevel;
              const dy = (e.clientY - startPointerY) / zoomLevel;
              const resizesX = resizeDir.includes('l') || resizeDir.includes('r');
              const resizesY = resizeDir.includes('t') || resizeDir.includes('b');

              let width = startRect.width;
              let height = startRect.height;
              let x = startRect.x;
              let y = startRect.y;

              if (resizeDir.includes('r')) {
                width = Math.max(10, startRect.width + dx);
              } else if (resizeDir.includes('l')) {
                width = Math.max(10, startRect.width - dx);
                x = startRect.x + (startRect.width - width);
              }

              if (resizeDir.includes('b')) {
                height = Math.max(10, startRect.height + dy);
              } else if (resizeDir.includes('t')) {
                height = Math.max(10, startRect.height - dy);
                y = startRect.y + (startRect.height - height);
              }

              const g = document.getElementById('selection-group');
              if (g) {
                g.innerHTML = '';
                const outline = document.createElementNS('http://www.w3.org/2000/svg','rect');
                outline.setAttribute('x', x);
                outline.setAttribute('y', y);
                outline.setAttribute('width', width);
                outline.setAttribute('height', height);
                outline.setAttribute('fill', 'none');
                outline.setAttribute('stroke', '#0d99ff');
                outline.setAttribute('stroke-width', '1');
                g.appendChild(outline);
              }

              // Track final dimensions for commit on pointerup
              resizeFinalW = Math.round(width);
              resizeFinalH = Math.round(height);

              const previewStyles = {};
              if (resizesX) previewStyles.width = resizeFinalW + 'px';
              if (resizesY) previewStyles.height = resizeFinalH + 'px';
              if (Object.keys(previewStyles).length > 0) {
                applyOptimisticStyle(selectedElement.source, previewStyles);
              }

              const propX = document.getElementById('prop-x');
              if (propX) propX.value = Math.round(x);
              const propY = document.getElementById('prop-y');
              if (propY) propY.value = Math.round(y);
              const propW = document.getElementById('prop-w');
              if (propW && resizesX) propW.value = resizeFinalW;
              const propH = document.getElementById('prop-h');
              if (propH && resizesY) propH.value = resizeFinalH;
            }
            // Update cursor coords in status bar
            const cursorPoint = framePointFromClient(e.clientX, e.clientY);
            const cx = Math.round(cursorPoint.x);
            const cy = Math.round(cursorPoint.y);
            document.getElementById('cursor-pos').textContent = cx + ', ' + cy + ' px';
          });

          document.addEventListener('pointerup', (e) => {
            if (penDrag && selectedElement) {
              const drag = penDrag;
              penDrag = null;
              const point = drag.points[drag.index];
              if (point.x !== drag.origin.x || point.y !== drag.origin.y) {
                sendEdit({ type: 'attribute', property: 'd', value: formatPen(drag.points) });
              }
            }
            if (isDrawingShape) {
              isDrawingShape = false;
              const previewEl = document.getElementById('draw-preview');
              if (previewEl) previewEl.style.display = 'none';
              handleFinishShapeDraw(e);
              if (canvasContainer.hasPointerCapture(e.pointerId)) canvasContainer.releasePointerCapture(e.pointerId);
            }
            if (isPanning) {
              isPanning = false;
              const nextCursor = (currentTool === 'hand' || spaceHeld) ? 'grab' : ((TOOL_CONFIGS[currentTool] && TOOL_CONFIGS[currentTool].cursor) || 'default');
              canvasContainer.style.cursor = nextCursor;
              const blocker = document.getElementById('iframe-blocker');
              if (blocker && blocker.style.display !== 'none') blocker.style.cursor = nextCursor;
              try { canvasContainer.releasePointerCapture(e.pointerId); } catch (err) {}
            }
            if (isResizing && startRect && selectedElement) {
              isResizing = false;
              const resizesX = resizeDir.includes('l') || resizeDir.includes('r');
              const resizesY = resizeDir.includes('t') || resizeDir.includes('b');
              // Release capture and hide iframe blocker unless active tool requires it
              const blocker = document.getElementById('iframe-blocker');
              if (blocker) {
                if (resizePointerId !== null) {
                  try {
                    if (blocker.hasPointerCapture && blocker.hasPointerCapture(resizePointerId)) {
                      blocker.releasePointerCapture(resizePointerId);
                    }
                  } catch (err) {}
                }
                const keepBlocker = (typeof TOOL_CONFIGS !== 'undefined' && typeof currentTool !== 'undefined' && TOOL_CONFIGS[currentTool] && TOOL_CONFIGS[currentTool].needsBlocker)
                  || (typeof spaceHeld !== 'undefined' && spaceHeld);
                if (!keepBlocker) blocker.style.display = 'none';
              }
              resizePointerId = null;

              // Commit resize — emit only the resized axes plus leading-edge offset
              if (resizeFinalW > 0 || resizeFinalH > 0) {
                const movedDx = resizeDir.includes('l') ? (startRect.width - resizeFinalW) : 0;
                const movedDy = resizeDir.includes('t') ? (startRect.height - resizeFinalH) : 0;

                // Size and leading-edge offsets form one undoable source mutation.
                const sizeChanged = (resizesX && Math.abs(resizeFinalW - startRect.width) > 1)
                  || (resizesY && Math.abs(resizeFinalH - startRect.height) > 1);
                if (sizeChanged) {
                  const styles = {};
                  if (resizesX) styles.width = resizeFinalW + 'px';
                  if (resizesY) styles.height = resizeFinalH + 'px';
                  if (movedDx) styles.left = Math.round(resizeInitialLeft + movedDx) + 'px';
                  if (movedDy) styles.top = Math.round(resizeInitialTop + movedDy) + 'px';
                  sendPositionChange(selectedElement.source, styles);
                }

                // ── Immediately update local rects so canvas handles redraw
                // at the correct new size (before HMR fires). This prevents
                // a second resize from starting with stale startRect dimensions.
                const newX = resizeDir.includes('l') ? startRect.x + (startRect.width - resizeFinalW) : startRect.x;
                const newY = resizeDir.includes('t') ? startRect.y + (startRect.height - resizeFinalH) : startRect.y;
                const freshRect = {
                  x: newX,
                  y: newY,
                  width: resizesX ? resizeFinalW : startRect.width,
                  height: resizesY ? resizeFinalH : startRect.height
                };
                selectedRect = freshRect;
                if (selectedRects.length > 0) selectedRects[0] = freshRect;

                // Ask iframe to re-report the element after HMR settles (gives
                // fresh computed styles and confirms actual rendered dimensions)
                const rIframe = primaryPreview();
                if (rIframe && rIframe.contentWindow && selectedElement) {
                  isPendingPositionUpdate = true;
                  clearTimeout(window.__glide_pending_position_timeout);
                  window.__glide_pending_position_timeout = setTimeout(() => {
                    isPendingPositionUpdate = false;
                  }, 1000);

                  rIframe.contentWindow.postMessage({
                    type: 'glide:resize-end',
                    source: selectedElement.source
                  }, '*');
                }
              }
              startRect = null;
              resizeDir = '';
              resizeFinalW = 0;
              resizeFinalH = 0;
              drawOverlay();
            }
            if (draggingGuide) {
              const g = guides[draggingGuide.index];
              if (g && (g.position < -5000 || g.position > 5000)) {
                guides.splice(draggingGuide.index, 1);
              }
              draggingGuide = null;
              drawOverlay();
              syncUserGuidesToIframe();
            }
          });

          document.addEventListener('pointercancel', (e) => {
            if (isDrawingShape) {
              isDrawingShape = false;
              const previewEl = document.getElementById('draw-preview');
              if (previewEl) previewEl.style.display = 'none';
              try { if (canvasContainer.hasPointerCapture(e.pointerId)) canvasContainer.releasePointerCapture(e.pointerId); } catch (err) {}
            }
            if (isPanning) {
              isPanning = false;
              const nextCursor = (currentTool === 'hand' || spaceHeld) ? 'grab' : ((TOOL_CONFIGS[currentTool] && TOOL_CONFIGS[currentTool].cursor) || 'default');
              canvasContainer.style.cursor = nextCursor;
              try { canvasContainer.releasePointerCapture(e.pointerId); } catch (err) {}
            }
            if (isResizing) {
              isResizing = false;
              const blocker = document.getElementById('iframe-blocker');
              if (blocker) {
                if (resizePointerId !== null) {
                  try { if (blocker.hasPointerCapture(resizePointerId)) blocker.releasePointerCapture(resizePointerId); } catch (err) {}
                }
                if (!(TOOL_CONFIGS[currentTool] && TOOL_CONFIGS[currentTool].needsBlocker) && !spaceHeld) blocker.style.display = 'none';
              }
              resizePointerId = null;
              if (selectedElement) {
                const rIframe = primaryPreview();
                if (rIframe && rIframe.contentWindow) {
                  rIframe.contentWindow.postMessage({ type: 'glide:resize-end', source: selectedElement.source }, '*');
                }
              }
              startRect = null;
              resizeDir = '';
              resizeFinalW = 0;
              resizeFinalH = 0;
              drawOverlay();
            }
          });

          function penFramePoint(e) {
            const fw = document.getElementById('frame-wrapper');
            if (!fw) return null;
            const r = fw.getBoundingClientRect();
            return { x: Math.round((e.clientX - r.left) / zoomLevel), y: Math.round((e.clientY - r.top) / zoomLevel) };
          }
          function showPen() {
            const el = document.getElementById('pen-overlay');
            if (!el) return;
            if (!penPoints.length) { el.style.display = 'none'; el.innerHTML = ''; return; }
            const marks = penPoints.map(p => '<circle cx="' + p.x + '" cy="' + p.y + '" r="3" fill="#fbbf24"></circle>').join('');
            const line = penPoints.length > 1
              ? '<polyline points="' + penPoints.map(p => p.x + ',' + p.y).join(' ') + '" fill="none" stroke="#fbbf24" stroke-width="1.5"></polyline>'
              : '';
            el.innerHTML = line + marks;
            el.style.display = 'block';
          }
          function commitPen() {
            const points = penPoints.slice();
            penPoints = [];
            showPen();
            if (points.length < 2) return;
            let minX = points[0].x, minY = points[0].y, maxX = minX, maxY = minY;
            for (let i = 1; i < points.length; i++) {
              minX = Math.min(minX, points[i].x);
              minY = Math.min(minY, points[i].y);
              maxX = Math.max(maxX, points[i].x);
              maxY = Math.max(maxY, points[i].y);
            }
            let width = maxX - minX;
            let height = maxY - minY;
            if (width < 1) width = 1;
            if (height < 1) height = 1;
            drawStart = { x: minX, y: minY };
            dispatchShapeInsert('pen', minX, minY, width, height, true, {
              anchors: points.map(p => (p.x - minX) + ',' + (p.y - minY)).join(' ')
            });
          }
          function readPen(d) {
            const tokens = String(d || '').trim().split(/\\s+/);
            if (tokens.length < 5 || tokens[0] !== 'M') return null;
            const points = [];
            let i = 1;
            const take = () => {
              const x = Number(tokens[i++]);
              const y = Number(tokens[i++]);
              if (!isFinite(x) || !isFinite(y)) return null;
              return { x: x, y: y };
            };
            const first = take();
            if (!first) return null;
            points.push(first);
            while (i < tokens.length) {
              if (tokens[i++] !== 'L') return null;
              const next = take();
              if (!next) return null;
              points.push(next);
            }
            return points;
          }
          function formatPen(points) {
            let d = 'M ' + points[0].x + ' ' + points[0].y;
            for (let i = 1; i < points.length; i++) d += ' L ' + points[i].x + ' ' + points[i].y;
            return d;
          }
          function readPenBox(text) {
            const bits = String(text || '').split(',');
            if (bits.length !== 4) return null;
            const n = bits.map(Number);
            if (n.some(v => !isFinite(v))) return null;
            return { x: n[0], y: n[1], w: n[2], h: n[3] };
          }
          function penAnchorOverlay(point, box, rect) {
            const rx = rect.x !== undefined ? rect.x : (rect.left || 0);
            const ry = rect.y !== undefined ? rect.y : (rect.top || 0);
            const rw = rect.width || 0;
            const rh = rect.height || 0;
            return {
              x: box.w === 0 || rw === 0 ? rx + rw / 2 : rx + (point.x - box.x) / box.w * rw,
              y: box.h === 0 || rh === 0 ? ry + rh / 2 : ry + (point.y - box.y) / box.h * rh
            };
          }
          function drawPenAnchors(rect) {
            if (penDrag || !selectedComputedStyles || !selectedElement) return;
            const points = readPen(selectedComputedStyles.pathD);
            const box = readPenBox(selectedComputedStyles.pathBox);
            if (!points || !box) return;
            const group = document.getElementById('selection-group') || createSelectionGroup();
            points.forEach((p, index) => {
              const at = penAnchorOverlay(p, box, rect);
              const h = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
              h.setAttribute('cx', at.x);
              h.setAttribute('cy', at.y);
              h.setAttribute('r', '4');
              h.setAttribute('fill', '#fbbf24');
              h.setAttribute('stroke', '#0b0e14');
              h.style.pointerEvents = 'auto';
              h.addEventListener('pointerdown', (e) => {
                e.stopPropagation();
                e.preventDefault();
                penDrag = {
                  index: index,
                  points: points.map(q => ({ x: q.x, y: q.y })),
                  origin: { x: p.x, y: p.y },
                  box: box,
                  rect: { x: rect.x !== undefined ? rect.x : rect.left, y: rect.y !== undefined ? rect.y : rect.top, width: rect.width, height: rect.height },
                  x: e.clientX,
                  y: e.clientY,
                  handle: h
                };
              });
              group.appendChild(h);
            });
          }

          function handleFinishShapeDraw(e) {
            const fw = document.getElementById('frame-wrapper');
            if (!fw) return;
            const fwRect = fw.getBoundingClientRect();
            const endX = Math.round((e.clientX - fwRect.left) / zoomLevel);
            const endY = Math.round((e.clientY - fwRect.top) / zoomLevel);
            const left = Math.min(drawStart.x, endX);
            let top = Math.min(drawStart.y, endY);
            let width = Math.abs(endX - drawStart.x);
            let height = Math.abs(endY - drawStart.y);

            // Minimum dimensions threshold: if clicked without dragging, use default size
            const drawn = width >= 10 || height >= 10;
            const shape = {};
            if (currentTool === 'line' || currentTool === 'arrow') {
              if (!drawn) {
                width = 100;
                height = currentTool === 'line' ? 1 : 12;
                shape.axis = 'horizontal';
                shape.x1 = 0;
                shape.y1 = currentTool === 'line' ? 0 : 6;
                shape.x2 = 100;
                shape.y2 = shape.y1;
              } else if (currentTool === 'line' && Math.abs(endY - drawStart.y) <= 8) {
                shape.axis = 'horizontal';
                height = 0;
                shape.x1 = 0; shape.y1 = 0; shape.x2 = width; shape.y2 = 0;
              } else if (currentTool === 'line' && Math.abs(endX - drawStart.x) <= 8) {
                shape.axis = 'vertical';
                width = 0;
                shape.x1 = 0; shape.y1 = 0; shape.x2 = 0; shape.y2 = height;
              } else {
                shape.axis = 'diagonal';
                if (width < 1) width = 1;
                if (currentTool === 'arrow' && height < 12) {
                  top = Math.round(top + height / 2 - 6);
                  height = 12;
                }
                if (height < 1) height = 1;
                shape.x1 = drawStart.x - left;
                shape.y1 = drawStart.y - top;
                shape.x2 = endX - left;
                shape.y2 = endY - top;
              }
            } else if (!drawn) {
              width = currentTool === 'text' ? 120 : 100;
              height = currentTool === 'text' ? 32 : 100;
            }
            if (currentTool === 'polygon') shape.sides = 3;
            if (currentTool === 'star') { shape.sides = 5; shape.inner = 0.4; }
            dispatchShapeInsert(currentTool, left, top, width, height, drawn, shape);
          }

          // Ask the app page a question. With the editor's origin the document is read directly;
          // with another origin (the hosted editor) the bridge in the page answers.
          var frameQueryWaiters = new Map();
          var frameQuerySequence = 0;
          function frameAskTo(frame, query, payload) {
            if (!frame || !frame.contentWindow) return Promise.resolve(null);
            let doc = null;
            try { doc = frame.contentDocument; } catch (_) {}
            if (doc) {
              try {
                return Promise.resolve((${createFrameQueries.toString()})(frame.contentWindow, ${JSON.stringify({ source: config.sourceAttribute, selected: config.selectedAttribute, hover: config.hoverAttribute })})(query, payload || {}));
              } catch (_) { return Promise.resolve(null); }
            }
            return new Promise(resolve => {
              const id = ++frameQuerySequence;
              frameQueryWaiters.set(id, { frame, resolve });
              frame.contentWindow.postMessage({ type: 'glide:query', id, query, payload: payload || {} }, '*');
              setTimeout(() => { if (frameQueryWaiters.delete(id)) resolve(null); }, 3000);
            });
          }
          function frameAsk(query, payload) {
            return frameAskTo(primaryPreview(), query, payload);
          }

          function resolveParentAtPoint(x, y) {
            if (!insideFrame(x, y)) return Promise.resolve(null);
            return frameAsk('container-at', { x, y }).then(hit => {
              // A page that has not re-rendered a save yet reports the coordinates from before it.
              const current = id => id && pendingStampRemaps.length ? sourceMapping.remap(id, pendingStampRemaps, currentFile) : id;
              const parentId = hit && current(hit.parentId);
              const parsed = parentId && parseSource(parentId);
              return parsed ? { parentId, file: parsed.file, x: hit.x, y: hit.y,
                siblingId: current(hit.siblingId), position: hit.position } : null;
            });
          }

          // The editor has a digest only for a file whose tree it loaded, and every source edit needs one.
          async function ensureDigest(file) {
            if (getFileDigest(file) || !socket || socket.readyState !== WebSocket.OPEN) return;
            socket.send(JSON.stringify({ type: 'get-tree', file }));
            for (let tries = 0; tries < 30 && !getFileDigest(file); tries++) await new Promise(resolve => setTimeout(resolve, 100));
          }

          async function dispatchShapeInsert(tool, x, y, width, height, drawn = true, shape) {
            // A new drawing may start while the page answers; keep the point where this one started.
            const origin = { x: drawStart.x, y: drawStart.y };
            const detached = !insideFrame(origin.x, origin.y);
            let resolved = detached ? null : await resolveParentAtPoint(origin.x, origin.y);
            if (!detached && !resolved) {
              resolved = await resolveParentAtPoint(Math.round(x + width / 2), Math.round(y + height / 2));
            }
            if (detached || !resolved) {
              const root = await frameAsk('first-container');
              const parsed = root && parseSource(root.parentId);
              if (parsed) resolved = { parentId: root.parentId, file: parsed.file, x, y };
            }
            if (!resolved) {
              showToast('error', 'Choose a mapped source container before drawing.'); setTool('select'); return;
            }
            const targetFile = resolved.file;
            const parentId = resolved.parentId;

            const elemTypeMap = {
              rect: 'rectangle',
              ellipse: 'ellipse',
              frame: 'frame',
              text: 'text',
              line: 'line',
              arrow: 'arrow',
              polygon: 'polygon',
              star: 'star',
              pen: 'path'
            };
            const elementType = elemTypeMap[tool] || 'rectangle';

            await ensureDigest(targetFile);
            if (socket && socket.readyState === WebSocket.OPEN) {
              insertTransaction = !detached ? 'edit:' + crypto.randomUUID() : null;
              // Inside the page a new element joins the layout next to the nearest child instead of
              // floating at the drawn point, so it moves with the content around it.
              socket.send(JSON.stringify({
                type: 'insert',
                file: targetFile,
                parentId: parentId,
                elementType: elementType,
                ...(insertTransaction ? { transactionId: insertTransaction } : {}),
                ...(detached ? { x, y, workspaceId: crypto.randomUUID() }
                  : { siblingId: resolved.siblingId, position: resolved.position }),
                detached,
                authoringRepresentation: mutationScope.capture({ type: 'style' }).authoringRepresentation,
                drawn,
                width: Math.round(width),
                height: Math.round(height),
                ...(shape || {})
              }));
              showToast('info', 'Saving ' + elementType + ' to source…');
            } else {
              showToast('error', 'Server connection not ready');
            }

            setTool('select');
          }

          // Spacebar = temp hand tool
          let spaceHeld = false;
          function releaseSpacePan() {
            if (!spaceHeld) return;
            spaceHeld = false;
            canvasContainer.classList.remove('panning');
            const cfg = TOOL_CONFIGS[currentTool] || TOOL_CONFIGS.select;
            canvasContainer.style.cursor = cfg.cursor;
            const blocker = document.getElementById('iframe-blocker');
            if (blocker) {
              if (cfg.needsBlocker) {
                blocker.style.display = 'block';
                blocker.style.cursor = cfg.cursor;
              } else if (!isResizing && !isDragging && !isDrawingShape) {
                blocker.style.display = 'none';
                blocker.style.cursor = 'default';
              }
            }
          }
          document.addEventListener('keydown', (e) => {
            if (e.key === 'Alt') {
              altPressed = true;
              drawOverlay();
            }
            // No pan while the page drags an element: the pan's pointer blocker would take the rest of that drag.
            if (e.code === 'Space' && !spaceHeld && !isDragging && !(e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), dialog[open], button'))) {
              spaceHeld = true;
              canvasContainer.classList.add('panning');
              canvasContainer.style.cursor = 'grab';
              const blocker = document.getElementById('iframe-blocker');
              if (blocker) {
                blocker.style.display = 'block';
                blocker.style.cursor = 'grab';
              }
              e.preventDefault();
            }
          });
          // A release that lands on the editor, not the page (a tool's pointer blocker covers it), still ends the
          // page's drag; otherwise the element stays dragged and the editor waits for an end that never comes.
          document.addEventListener('pointerup', (e) => {
            const frame = primaryPreview();
            if (isDragging && frame && frame.contentWindow) frame.contentWindow.postMessage({ type: 'glide:end-drag', pointerId: e.pointerId }, '*');
          }, true);
          document.addEventListener('keyup', (e) => {
            if (e.key === 'Alt') {
              altPressed = false;
              drawOverlay();
            }
            if (e.code === 'Space') {
              releaseSpacePan();
            }
          });
          window.addEventListener('blur', () => {
            releaseSpacePan();
          });

          // Click out of frame (empty canvas background) clears selection
          document.addEventListener('click', (e) => {
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';

            const isSidebar = e.target.closest('.sidebar');
            const isHeader = e.target.closest('header');
            const isToolbar = e.target.closest('#figma-toolbar');
            const isIframe = e.target.closest('#app-iframe');
            if (e.target.closest('#workspace-objects, #workspace-layers, #btn-move-to-canvas, #editor-zoom-menu, #editor-shortcut-dialog, #staging-bar')) return;

            if (!isSidebar && !isHeader && !isToolbar && !isIframe) {
              selectedSources = [];
              selectedRects = [];
              selectionSnapshots.clear();
              selectedElement = null;
              selectedRect = null;
              selectedComputedStyles = null;
              selectedComputedSource = null;
              clearOverlay();
              showNoSelection();
              document.querySelectorAll('.layer-item').forEach(item => item.classList.remove('active'));

              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({ type: 'glide:clear-selection' }, '*');
              }
            }
          });

          // ═══════════════════════════════════════════════════════════════
          // OVERLAY SVG — selection + hover
          // ═══════════════════════════════════════════════════════════════
          const svg = document.getElementById('overlay-svg');

          function clearOverlay() {
            const g = document.getElementById('selection-group');
            if (g) {
              g.innerHTML = '';
              g.removeAttribute('transform');
            }
            const hoverRects = Array.from(svg.querySelectorAll('.glide-hover-rect'));
            hoverRects.forEach(r => svg.removeChild(r));

            const gGroup = document.getElementById('snap-guides-group');
            if (gGroup) {
              gGroup.innerHTML = '';
            }

            // Clear distance measures
            document.querySelectorAll('.glide-measure-element').forEach(el => el.remove());
          }

          function createSelectionGroup() {
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            g.id = 'selection-group';
            svg.appendChild(g);
            return g;
          }

          function drawSelectionBox(rect, isHover, label) {
            const container = isHover ? svg : (document.getElementById('selection-group') || createSelectionGroup());

            const rx = rect.x !== undefined ? rect.x : (rect.left !== undefined ? rect.left : 0);
            const ry = rect.y !== undefined ? rect.y : (rect.top !== undefined ? rect.top : 0);
            const rw = rect.width || 0;
            const rh = rect.height || 0;

            const r = document.createElementNS('http://www.w3.org/2000/svg','rect');
            r.setAttribute('x', rx);
            r.setAttribute('y', ry);
            r.setAttribute('width', rw);
            r.setAttribute('height', rh);
            r.setAttribute('fill', isHover ? 'none' : 'rgba(56,189,248,0.06)');
            r.setAttribute('stroke', '#38bdf8');
            r.setAttribute('stroke-width', isHover ? '1' : '1.5');
            if (isHover) {
              r.setAttribute('stroke-dasharray', '4 2');
              r.setAttribute('opacity', '0.5');
              r.setAttribute('class', 'glide-hover-rect');
            }
            container.appendChild(r);

            // A resize writes one element's size, so a box around several elements has no handles:
            // dragging one would give a single element the size of the whole group.
            if (!isHover && !rect.group) {
              // Add corners resize handles
              const handles = [
                { x: rx, y: ry, cursor: 'nwse-resize', dir: 'tl' },
                { x: rx + rw, y: ry, cursor: 'nesw-resize', dir: 'tr' },
                { x: rx + rw, y: ry + rh, cursor: 'nwse-resize', dir: 'br' },
                { x: rx, y: ry + rh, cursor: 'nesw-resize', dir: 'bl' },
                { x: rx + rw/2, y: ry, cursor: 'ns-resize', dir: 'tc' },
                { x: rx + rw, y: ry + rh/2, cursor: 'ew-resize', dir: 'mr' },
                { x: rx + rw/2, y: ry + rh, cursor: 'ns-resize', dir: 'bc' },
                { x: rx, y: ry + rh/2, cursor: 'ew-resize', dir: 'ml' },
              ];
              handles.forEach((pos) => {
                const h = document.createElementNS('http://www.w3.org/2000/svg','rect');
                h.setAttribute('x', pos.x - 4);
                h.setAttribute('y', pos.y - 4);
                h.setAttribute('width', '8');
                h.setAttribute('height', '8');
                h.setAttribute('fill', '#0b0e14');
                h.setAttribute('stroke', '#38bdf8');
                h.setAttribute('stroke-width', '1.5');
                h.style.cursor = pos.cursor;
                h.style.pointerEvents = 'auto';

                h.addEventListener('pointerdown', (e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  isResizing = true;
                  resizeDir = pos.dir;
                  resizePointerId = e.pointerId;
                  startPointerX = e.clientX;
                  startPointerY = e.clientY;
                  startRect = { ...rect };
                  resizeFinalW = Math.round(rect.width);
                  resizeFinalH = Math.round(rect.height);

                  const styleLeft = selectedComputedStyles ? selectedComputedStyles.left : 'auto';
                  const styleTop = selectedComputedStyles ? selectedComputedStyles.top : 'auto';
                  resizeInitialLeft = styleLeft === 'auto' ? 0 : (parseInt(styleLeft, 10) || 0);
                  resizeInitialTop = styleTop === 'auto' ? 0 : (parseInt(styleTop, 10) || 0);

                  // Block iframe from stealing pointer events and capture pointer on the persistent blocker
                  // (handle h is detached on the first pointermove redraw).
                  const blocker = document.getElementById('iframe-blocker');
                  if (blocker) {
                    blocker.style.display = 'block';
                    blocker.style.cursor = pos.cursor;
                    try { blocker.setPointerCapture(e.pointerId); } catch(err) {}
                  }

                  const rIframe = primaryPreview();
                  if (rIframe && rIframe.contentWindow && selectedElement) {
                    rIframe.contentWindow.postMessage({
                      type: 'glide:resize-start',
                      source: selectedElement.source
                    }, '*');
                  }
                });
                container.appendChild(h);
              });
            }

            if (label) {
              // A pill under the box names the element and where it is in source, like "h1  Hero.tsx:10".
              // It is drawn at screen size in its own group, anchored at the box's bottom centre.
              const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
              group.setAttribute('class', 'glide-selection-label');
              group.dataset.x = rx + rw / 2;
              group.dataset.y = ry + rh;
              const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
              text.setAttribute('y', '24');
              text.setAttribute('text-anchor', 'middle');
              text.setAttribute('font-size', '11');
              text.setAttribute('font-weight', '500');
              text.setAttribute('fill', '#0b0e14');
              text.style.fontFamily = "'JetBrains Mono', 'Fira Code', monospace";
              text.style.whiteSpace = 'pre';
              text.textContent = label;
              group.appendChild(text);
              container.appendChild(group);
              const width = (text.getComputedTextLength() || label.length * 6.6) + 16;
              const pill = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
              pill.setAttribute('x', -width / 2);
              pill.setAttribute('y', '10');
              pill.setAttribute('width', width);
              pill.setAttribute('height', '20');
              pill.setAttribute('rx', '3');
              pill.setAttribute('fill', '#38bdf8');
              group.insertBefore(pill, text);
              scaleSelectionLabel(group);
            }
          }

          /** The canvas is zoomed, so the label is scaled by the inverse to keep a fixed screen size. */
          function scaleSelectionLabel(group) {
            group.setAttribute('transform', 'translate(' + group.dataset.x + ',' + group.dataset.y + ') scale(' + (1 / (zoomLevel || 1)) + ')');
          }

          /** "h1  Hero.tsx:10" for the selected element, or '' when its source is unknown. */
          function selectionLabel() {
            const parsed = selectedElement && parseSource(selectedElement.source);
            if (!parsed) return '';
            const place = String(parsed.file).split(/[\\\\/]/).pop() + ':' + parsed.line;
            return selectedElement.tagName ? selectedElement.tagName + '  ' + place : place;
          }

          function drawDistanceIndicators(selRect, refRect) {
            if (!selRect || !refRect) return;
            const svgEl = document.getElementById('overlay-svg');
            if (!svgEl) return;

            let lines = [];

            // horizontal distance
            if (selRect.x + selRect.width <= refRect.x) {
              const y = selRect.y + selRect.height / 2;
              lines.push({ x1: selRect.x + selRect.width, y1: y, x2: refRect.x, y2: y, label: Math.round(refRect.x - (selRect.x + selRect.width)) });
            } else if (refRect.x + refRect.width <= selRect.x) {
              const y = selRect.y + selRect.height / 2;
              lines.push({ x1: refRect.x + refRect.width, y1: y, x2: selRect.x, y2: y, label: Math.round(selRect.x - (refRect.x + refRect.width)) });
            }

            // vertical distance
            if (selRect.y + selRect.height <= refRect.y) {
              const x = selRect.x + selRect.width / 2;
              lines.push({ x1: x, y1: selRect.y + selRect.height, x2: x, y2: refRect.y, label: Math.round(refRect.y - (selRect.y + selRect.height)) });
            } else if (refRect.y + refRect.height <= selRect.y) {
              const x = selRect.x + selRect.width / 2;
              lines.push({ x1: x, y1: refRect.y + refRect.height, x2: x, y2: selRect.y, label: Math.round(selRect.y - (refRect.y + refRect.height)) });
            }

            lines.forEach(l => {
              if (l.label <= 0) return;
              const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
              line.setAttribute('x1', l.x1);
              line.setAttribute('y1', l.y1);
              line.setAttribute('x2', l.x2);
              line.setAttribute('y2', l.y2);
              line.setAttribute('stroke', '#ff4444');
              line.setAttribute('stroke-width', '1.5');
              line.classList.add('glide-measure-element');
              svgEl.appendChild(line);

              const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
              txt.setAttribute('x', (l.x1 + l.x2) / 2);
              txt.setAttribute('y', (l.y1 + l.y2) / 2 - 4);
              txt.setAttribute('fill', '#ff4444');
              txt.setAttribute('font-size', '10');
              txt.setAttribute('font-family', 'monospace');
              txt.setAttribute('font-weight', 'bold');
              txt.setAttribute('text-anchor', 'middle');
              txt.textContent = l.label + 'px';
              txt.classList.add('glide-measure-element');
              svgEl.appendChild(txt);
            });
          }

          function drawGuides() {
            const svgEl = document.getElementById('overlay-svg');
            if (!svgEl) return;

            document.querySelectorAll('.glide-guide-line').forEach(el => el.remove());
            if (!guidesVisible) return;

            guides.forEach((g, idx) => {
              const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
              line.classList.add('glide-guide-line');
              line.dataset.index = idx;

              if (g.axis === 'x') {
                line.setAttribute('x1', g.position);
                line.setAttribute('y1', -5000);
                line.setAttribute('x2', g.position);
                line.setAttribute('y2', 5000);
                line.style.cursor = 'ew-resize';
              } else {
                line.setAttribute('x1', -5000);
                line.setAttribute('y1', g.position);
                line.setAttribute('x2', 5000);
                line.setAttribute('y2', g.position);
                line.style.cursor = 'ns-resize';
              }
              line.setAttribute('stroke', '#38bdf8'); // sky blue Figma style
              line.setAttribute('stroke-width', '1.5');
              line.setAttribute('pointer-events', 'auto');

              line.addEventListener('pointerdown', (e) => {
                e.stopPropagation();
                draggingGuide = { index: idx, axis: g.axis };
                line.setPointerCapture(e.pointerId);
              });

              line.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                guides.splice(idx, 1);
                drawGuides();
                syncUserGuidesToIframe();
              });

              svgEl.appendChild(line);
            });
          }

          function drawOverlay() {
            clearOverlay();
            if (selectedRects && selectedRects.length > 0) {
              if (selectedRects.length === 1) {
                if (selectedRects[0]) {
                  drawSelectionBox(selectedRects[0], false, selectionLabel());
                  drawPenAnchors(selectedRects[0]);
                  if (altPressed && hoveredRect && hoveredElement && !isSourceSelected(hoveredElement.source, selectedSources)) {
                    drawDistanceIndicators(selectedRects[0], hoveredRect);
                  }
                }
              } else {
                let minX = Infinity;
                let minY = Infinity;
                let maxX = -Infinity;
                let maxY = -Infinity;
                selectedRects.forEach(r => {
                  if (r) {
                    const rx = r.x !== undefined ? r.x : (r.left !== undefined ? r.left : 0);
                    const ry = r.y !== undefined ? r.y : (r.top !== undefined ? r.top : 0);
                    const rw = r.width || 0;
                    const rh = r.height || 0;
                    minX = Math.min(minX, rx);
                    minY = Math.min(minY, ry);
                    maxX = Math.max(maxX, rx + rw);
                    maxY = Math.max(maxY, ry + rh);
                  }
                });
                if (minX !== Infinity) {
                  drawSelectionBox({
                    x: minX,
                    y: minY,
                    width: maxX - minX,
                    height: maxY - minY,
                    group: true
                  }, false);
                }
              }
            }
            if (hoveredRect && (!hoveredElement || !isSourceSelected(hoveredElement.source, selectedSources))) {
              drawSelectionBox(hoveredRect, true);
            }
            drawGuides();
          }

          function renderSnapGuides(guides) {
            let gGroup = document.getElementById('snap-guides-group');
            if (!gGroup) {
              gGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
              gGroup.id = 'snap-guides-group';
              svg.appendChild(gGroup);
            }
            gGroup.innerHTML = '';

            guides.forEach(guide => {
              if (guide.type === 'distance-indicator') {
                // Distance indicator line
                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                line.setAttribute('x1', guide.x1);
                line.setAttribute('y1', guide.y1);
                line.setAttribute('x2', guide.x2);
                line.setAttribute('y2', guide.y2);
                line.setAttribute('stroke', '#ff4444');
                line.setAttribute('stroke-width', '1.5');
                gGroup.appendChild(line);

                // Start cross-tick
                const tick1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                if (guide.y1 === guide.y2) {
                  // Horizontal line, vertical ticks
                  tick1.setAttribute('x1', guide.x1);
                  tick1.setAttribute('y1', guide.y1 - 4);
                  tick1.setAttribute('x2', guide.x1);
                  tick1.setAttribute('y2', guide.y1 + 4);
                } else {
                  // Vertical line, horizontal ticks
                  tick1.setAttribute('x1', guide.x1 - 4);
                  tick1.setAttribute('y1', guide.y1);
                  tick1.setAttribute('x2', guide.x1 + 4);
                  tick1.setAttribute('y2', guide.y1);
                }
                tick1.setAttribute('stroke', '#ff4444');
                tick1.setAttribute('stroke-width', '1.5');
                gGroup.appendChild(tick1);

                // End cross-tick
                const tick2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                if (guide.y1 === guide.y2) {
                  tick2.setAttribute('x1', guide.x2);
                  tick2.setAttribute('y1', guide.y2 - 4);
                  tick2.setAttribute('x2', guide.x2);
                  tick2.setAttribute('y2', guide.y2 + 4);
                } else {
                  tick2.setAttribute('x1', guide.x2 - 4);
                  tick2.setAttribute('y1', guide.y2);
                  tick2.setAttribute('x2', guide.x2 + 4);
                  tick2.setAttribute('y2', guide.y2);
                }
                tick2.setAttribute('stroke', '#ff4444');
                tick2.setAttribute('stroke-width', '1.5');
                gGroup.appendChild(tick2);

                // Text background rect
                const midX = (parseFloat(guide.x1) + parseFloat(guide.x2)) / 2;
                const midY = (parseFloat(guide.y1) + parseFloat(guide.y2)) / 2;

                const textBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                textBg.setAttribute('x', midX - 16);
                textBg.setAttribute('y', midY - 8);
                textBg.setAttribute('width', '32');
                textBg.setAttribute('height', '16');
                textBg.setAttribute('fill', '#ff4444');
                textBg.setAttribute('rx', '3');
                gGroup.appendChild(textBg);

                // Text node
                const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                text.setAttribute('x', midX);
                text.setAttribute('y', midY + 4);
                text.setAttribute('text-anchor', 'middle');
                text.setAttribute('fill', '#ffffff');
                text.setAttribute('font-size', '9px');
                text.setAttribute('font-family', 'monospace');
                text.setAttribute('font-weight', '700');
                text.textContent = guide.text.replace('px', '');
                gGroup.appendChild(text);
              } else {
                // Snap line
                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                if (guide.x1 !== undefined) {
                  line.setAttribute('x1', guide.x1);
                  line.setAttribute('y1', guide.y1);
                  line.setAttribute('x2', guide.x2);
                  line.setAttribute('y2', guide.y2);
                } else {
                  if (guide.axis === 'x') {
                    line.setAttribute('x1', guide.position);
                    line.setAttribute('y1', '0');
                    line.setAttribute('x2', guide.position);
                    line.setAttribute('y2', '100%');
                  } else {
                    line.setAttribute('x1', '0');
                    line.setAttribute('y1', guide.position);
                    line.setAttribute('x2', '100%');
                    line.setAttribute('y2', guide.position);
                  }
                }
                line.setAttribute('stroke', '#ff4444');
                line.setAttribute('stroke-width', '1');
                gGroup.appendChild(line);
              }
            });
          }

          function syncUserGuidesToIframe() {
            const iframe = primaryPreview();
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'glide:update-user-guides',
                guides: guides
              }, '*');
            }
          }

          window.addEventListener('glide-jump-history', (e) => {
            const index = e.detail?.index;
            if (typeof index === 'number' && socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'JUMP_TO_HISTORY', index }));
            }
          });

          // ═══════════════════════════════════════════════════════════════
          // BRIDGE COMMUNICATION (postMessage from iframe)
          // ═══════════════════════════════════════════════════════════════

          /**
           * A click on the page does not take focus from the properties panel. Blur the field being edited while the
           * old element is still selected: it commits there, and stops holding that element's value for the next one.
           */
          function commitFocusedField() {
            const focused = document.activeElement;
            if (focused && focused.closest && focused.closest('.sidebar-right')) focused.blur();
          }

          /** Applies a selection the page reports; a refresh re-reports an element already selected and is not a click. */
          function acceptSelection(data) {
            if (!data.refresh) commitFocusedField();
            const isShift = data.isShift;
            // A page that has not re-rendered a save yet reports the coordinates from before it.
            const source = pendingStampRemaps.length ? sourceMapping.remap(data.source, pendingStampRemaps, currentFile) : data.source;
            const rect = data.rect;

            if (source) {
              const parsed = parseSource(source);
              if (parsed && parsed.file && !parsed.cstSelector) {
                currentFile = parsed.file;
                if (typeof ownerProofs !== 'undefined') ownerProofs.delete(parsed.file + ':' + parsed.line + ':' + parsed.column);
              }
            }

            const refreshed = data.refresh ? selectedSources.findIndex(item => isSourceMatch(item, source)) : -1;
            if (refreshed !== -1) {
              // The element moved or re-rendered: keep a shift-click multi-selection.
              selectedRects[refreshed] = rect;
            } else if (!isShift) {
              selectedSources = [source];
              selectedRects = [rect];
              selectionSnapshots.clear();
            } else {
              if (!isSourceSelected(source, selectedSources)) {
                selectedSources.push(source);
                selectedRects.push(rect);
              }
            }

            // The bridges send the tag inside computedStyles on overlay messages.
            const tagName = (data.computedStyles && data.computedStyles.tagName) || data.tagName;
            const owners = data.owners || [];
            const snapshotKey = refreshed !== -1 ? selectedSources[refreshed] : source;
            selectionSnapshots.set(snapshotKey, {
              tagName: tagName,
              owners: owners,
              computedStyles: data.computedStyles || null,
              textContent: data.textContent,
            });
            selectedElement = { source: source, owners: owners, tagName: tagName };
            selectedRect = rect;
            selectedComputedStyles = data.computedStyles;
            selectedComputedSource = source;
            populatePropsFromComputed(data.computedStyles || {}, rect || {}, data.textContent);

            // Highlight selected items in layers tree
            document.querySelectorAll('.layer-item').forEach(item => {
              if (isSourceSelected(item.dataset.source, selectedSources)) {
                item.classList.add('active');
              } else {
                item.classList.remove('active');
              }
            });
          }

          // A save can reach the page before its confirmation reaches the editor. When the page reports a
          // re-render while a save is in flight, its messages wait for that confirmation and then run in order,
          // so a stamp it already moved is not remapped a second time.
          const heldPageMessages = [];
          let holdingPage = false;
          let resolveSeq = 0;
          let pendingResolve = null;
          let ownerProofs = new Map();
          function applyResolvedSource(message) {
            if (!pendingResolve || message.requestId !== pendingResolve.id) return;
            const previous = pendingResolve.source;
            pendingResolve = null;
            if (!message.success || typeof message.stamp !== 'string' || !message.stamp) return;
            if (!selectedElement || selectedElement.source !== previous) return;
            if (typeof ownerProofs !== 'undefined') {
              if (typeof message.digest === 'string' && typeof message.hash === 'string') {
                ownerProofs.delete(message.stamp);
                ownerProofs.set(message.stamp, { digest: message.digest, hash: message.hash });
                if (ownerProofs.size > 500) ownerProofs.delete(ownerProofs.keys().next().value);
              } else {
                ownerProofs.delete(message.stamp);
              }
            }
            const index = selectedSources.indexOf(previous);
            if (index !== -1) selectedSources[index] = message.stamp;
            if (selectedComputedSource === previous) selectedComputedSource = message.stamp;
            if (selectionSnapshots.has(previous)) {
              selectionSnapshots.set(message.stamp, selectionSnapshots.get(previous));
              selectionSnapshots.delete(previous);
            }
            selectedElement = { source: message.stamp, owners: selectedElement.owners || [], tagName: selectedElement.tagName };
            drawOverlay();
            updateLayersPanel({ type: 'glide:element-selected', source: message.stamp });
            if (typeof refreshCodePanel === 'function') refreshCodePanel();
            if (typeof refreshAnimationPanel === 'function') refreshAnimationPanel();
          }
          // The duplicate in flight, then the copy its save made, which the next render selects.
          let duplicateTransaction = null;
          let insertTransaction = null;
          let selectOnRender = null;
          let selectOnRenderTimer = null;
          function holdPageMessage(event) {
            const data = event.data || {};
            if (!holdingPage && data.type === 'glide:dom-tree' && data.rendered && sourceTransport && sourceTransport.pending() > 0) {
              holdingPage = true;
              setTimeout(releasePageMessages, 2000); // a lost confirmation must not freeze the selection
            }
            if (!holdingPage || !['glide:dom-tree', 'glide:overlay', 'glide:element-selected', 'glide:element-deselected',
              'glide:clear-selection', 'glide:resolve-source'].includes(data.type)) return false;
            heldPageMessages.push(event);
            return true;
          }
          function releasePageMessages() {
            if (!holdingPage) return;
            holdingPage = false;
            heldPageMessages.splice(0).forEach(event => onPageMessage(event));
          }

          window.addEventListener('message', onPageMessage);
          function onPageMessage(event) {
            // Each artboard is trusted on its own window and origin; see trustedArtboard. Only the active one is heard in full.
            const sender = (${trustedArtboard.toString()})(event, artboardFrames(), ${trustedWindowMessage.toString()}, window.location.href);
            if (!sender) return;
            const data = event.data;
            if (!data || !data.type) return;
            const action = (${artboardMessageAction.toString()})(data, sender === primaryPreview(), stageLocked());
            if (action === 'ignore') return;
            if (action === 'ready') {
              syncArtboard(sender);
              if (typeof requestArtboardTree === 'function') requestArtboardTree(sender);
              return;
            }
            if (action === 'size') {
              setArtboardHeight(sender, data.height);
              if (typeof requestArtboardTree === 'function' && typeof artboardTrees !== 'undefined' && !(artboardTrees.get(artboardKeyForFrame(sender)) || []).length) {
                requestArtboardTree(sender);
              }
              return;
            }
            if (holdPageMessage(event)) return;
            if (action === 'activate') activateArtboard(sender);

            if (data.type === 'glide:query-result') {
              const waiter = frameQueryWaiters.get(data.id);
              // Only the artboard that was asked can answer.
              if (waiter && waiter.frame === sender) { frameQueryWaiters.delete(data.id); waiter.resolve(data.result === undefined ? null : data.result); }
              return;
            }

            if (data.type === 'glide:ready') {
              if (data.href) {
                if (lastBridgeHref && data.href !== lastBridgeHref) {
                  resetNavigationState();
                }
                lastBridgeHref = data.href;
              }
              syncArtboard(sender);
              if (typeof sender !== 'undefined' && sender && sender !== homePreview() && typeof requestArtboardTree === 'function') requestArtboardTree(sender);
              syncMirrorInput();
              importPageNotes();
              const loadingEl = document.getElementById('canvas-loading');
              if (loadingEl) loadingEl.style.display = 'none';

              // Request fresh DOM tree from bridge — works with CST (no file needed)
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({ type: 'glide:request-dom-tree' }, '*');
                // Ready can come before the load event; the drag threshold needs the zoom from the first click.
                iframe.contentWindow.postMessage({ type: 'glide:set-zoom', zoom: zoomLevel }, '*');
              }
              // Also try AST path if we have a file source
              const parsed = parseSource(data.source);
              if (parsed && parsed.file && !parsed.cstSelector && socket && socket.readyState === WebSocket.OPEN) {
                currentFile = parsed.file;
                socket.send(JSON.stringify({ type: 'get-tree', file: parsed.file }));
              }
              mirrorFollowPrimary = false;
              syncMirrorSrc();
              highlightMirrors();
              return;
            }

            if (data.type === 'glide:alt-state') {
              altPressed = !!data.pressed;
              drawOverlay();
              return;
            }

            if (data.type === 'glide:document-height') {
              const iframe = primaryPreview();
              // Content extent is metadata. The selected viewport controls layout and media queries; only an artboard set to fit its content follows it.
              if (iframe) setArtboardHeight(iframe, data.height);
              return;
            }

            if (data.type === 'glide:marquee-start') {
              let rect = document.getElementById('marquee-select-rect');
              if (!rect) {
                rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                rect.id = 'marquee-select-rect';
                rect.setAttribute('fill', 'rgba(13, 153, 255, 0.08)');
                rect.setAttribute('stroke', '#0d99ff');
                rect.setAttribute('stroke-width', '1');
                rect.setAttribute('stroke-dasharray', '3 3');
                svg.appendChild(rect);
              }
              rect.setAttribute('x', data.x);
              rect.setAttribute('y', data.y);
              rect.setAttribute('width', '0');
              rect.setAttribute('height', '0');
            }
            if (data.type === 'glide:marquee-move') {
              const rect = document.getElementById('marquee-select-rect');
              if (rect) {
                const startX = data.startX;
                const startY = data.startY;
                const curX = data.x;
                const curY = data.y;
                const x = Math.min(startX, curX);
                const y = Math.min(startY, curY);
                const w = Math.abs(startX - curX);
                const h = Math.abs(startY - curY);
                rect.setAttribute('x', x);
                rect.setAttribute('y', y);
                rect.setAttribute('width', w);
                rect.setAttribute('height', h);
              }
            }
            if (data.type === 'glide:marquee-cancel') {
              const rect = document.getElementById('marquee-select-rect');
              if (rect) rect.remove();
            }
            if (data.type === 'glide:shortcut') {
              // Undo and redo write files on disk, so an untrusted preview page must never trigger them by postMessage.
              if (data.action === 'escape') {
                (document.body || document).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
              }
              return;
            }
            if (data.type === 'glide:marquee-end') {
              const rect = document.getElementById('marquee-select-rect');
              if (rect) {
                rect.remove();
              }
              const startX = data.startX;
              const startY = data.startY;
              const endX = data.endX;
              const endY = data.endY;
              const isRightToLeft = data.isRightToLeft;
              const isShift = data.isShift;

              const x = Math.min(startX, endX);
              const y = Math.min(startY, endY);
              const w = Math.abs(startX - endX);
              const h = Math.abs(startY - endY);

              if (w > 3 || h > 3) {
                const iframe = primaryPreview();
                if (iframe && iframe.contentWindow) {
                  iframe.contentWindow.postMessage({
                    type: 'glide:select-marquee',
                    x: x,
                    y: y,
                    w: w,
                    h: h,
                    isRightToLeft: isRightToLeft,
                    isShift: isShift
                  }, '*');
                }
              }
            }

            if (data.type === 'glide:scene-nodes') {
              return;
            }

            // ── DOM tree from proxy bridge (CST mode, no AST needed) ──
            if (data.type === 'glide:dom-tree') {
              if (data.rendered) pageRendered();
              const loadingEl = document.getElementById('canvas-loading');
              if (loadingEl) loadingEl.style.display = 'none';

              if (!data.tree || !Array.isArray(data.tree)) return;
              if (typeof sender !== 'undefined' && sender && sender !== homePreview() && typeof artboardTrees !== 'undefined' && typeof artboardKeyForFrame === 'function') {
                const senderKey = artboardKeyForFrame(sender);
                if (data.tree.length > 0) {
                  artboardTrees.set(senderKey, data.tree);
                  const expandMirror = list => {
                    (list || []).forEach(n => {
                      expandedNodeIds.add(senderKey + ':' + n.id);
                      if (n.children && n.children.length) expandMirror(n.children);
                    });
                  };
                  expandMirror(data.tree);
                  renderLayersTree(layerTree);
                }
              } else {
                if (data.tree.length > 0 && typeof artboardTrees !== 'undefined') artboardTrees.set('home', data.tree);
                // Only adopt DOM tree if layerTree is currently empty
                if (!layerTree || layerTree.length === 0) {
                  layerTree = data.tree;
                  if (expandedNodeIds.size === 0 && layerTree.length > 0) {
                    function expandAllCST(nodes) {
                      if (!nodes || !Array.isArray(nodes)) return;
                      nodes.forEach(function(n) {
                        expandedNodeIds.add(n.id);
                        if (n.children && n.children.length > 0) expandAllCST(n.children);
                      });
                    }
                    expandAllCST(layerTree);
                  }
                  renderLayersTree(layerTree);
                }
              }
              drawRulers();
              // Sync iframe with current snap settings
              const ifrDOM = primaryPreview();
              if (ifrDOM && ifrDOM.contentWindow) {
                ifrDOM.contentWindow.postMessage({ type: 'glide:set-snap-object', enabled: snapObjectEnabled }, '*');
                ifrDOM.contentWindow.postMessage({ type: 'glide:set-snap-pixel', enabled: snapPixelEnabled }, '*');
              }
              return;
            }

            if (data.type === 'glide:resolve-source') {
              if (socket && socket.readyState === WebSocket.OPEN && data.source) {
                resolveSeq += 1;
                pendingResolve = { id: resolveSeq, source: data.source };
                socket.send(JSON.stringify({
                  type: 'resolve-source', requestId: resolveSeq, source: data.source,
                  tagName: typeof data.tagName === 'string' ? data.tagName.slice(0, 64) : '',
                  frames: Array.isArray(data.frames) ? data.frames.slice(0, 8) : undefined,
                  fileName: typeof data.fileName === 'string' ? data.fileName.slice(0, 2048) : undefined,
                  lineNumber: data.lineNumber, columnNumber: data.columnNumber,
                }));
              }
              return;
            }
            if (data.type === 'glide:element-selected') {
              if (selectOnRender && data.source && isSourceMatch(data.source, selectOnRender)) {
                selectOnRender = null;
                if (selectOnRenderTimer) { clearTimeout(selectOnRenderTimer); selectOnRenderTimer = null; }
              }
              updateLayersPanel(data);
            }
            if (data.type === 'glide:overlay') {
              // Bounds are runtime observations, not source writes. Never discard
              // the final observation during a save: the bridge may not send it again.
              if (isResizing || isDragging) return;
              if (data.isHover) {
                hoveredElement = { source: data.source };
                hoveredRect = data.rect;
                document.querySelectorAll('.layer-item.hovered').forEach(el => el.classList.remove('hovered'));
                document.querySelectorAll('.layer-item').forEach(el => {
                  if (isSourceMatch(el.dataset.source, data.source)) {
                    el.classList.add('hovered');
                  }
                });
              } else {
                acceptSelection(data);
              }
              drawOverlay();
            }
            if (data.type === 'glide:element-deselected') {
              commitFocusedField();
              isPendingPositionUpdate = false;
              const source = data.source;
              const idx = selectedSources.findIndex(s => isSourceMatch(s, source));
              if (idx !== -1) {
                selectionSnapshots.delete(selectedSources[idx]);
                selectedSources.splice(idx, 1);
                selectedRects.splice(idx, 1);
              }
              if (selectedSources.length > 0) {
                const remaining = selectedSources[selectedSources.length - 1];
                const snapshot = selectionSnapshots.get(remaining);
                selectedElement = {
                  source: remaining,
                  owners: (snapshot && snapshot.owners) || [],
                  tagName: snapshot ? snapshot.tagName : undefined,
                };
                selectedRect = selectedRects[selectedRects.length - 1];
                selectedComputedStyles = (snapshot && snapshot.computedStyles) || null;
                selectedComputedSource = snapshot && snapshot.computedStyles ? remaining : null;
                populatePropsFromComputed(selectedComputedStyles || {}, selectedRect || {}, snapshot ? snapshot.textContent : undefined);
                resetEditScope();
              } else {
                selectedElement = null;
                selectedRect = null;
                selectedComputedStyles = null;
                selectedComputedSource = null;
                showNoSelection();
              }
              drawOverlay();

              // Update highlights in layers tree
              document.querySelectorAll('.layer-item').forEach(item => {
                if (isSourceSelected(item.dataset.source, selectedSources)) {
                  item.classList.add('active');
                } else {
                  item.classList.remove('active');
                }
              });
            }
            if (data.type === 'glide:clear-selection') {
              clearEditorSelection();
            }
            if (data.type === 'glide:element-hover-exit') {
              hoveredElement = null;
              hoveredRect = null;
              document.querySelectorAll('.layer-item.hovered').forEach(el => el.classList.remove('hovered'));
              drawOverlay();
            }
            if (data.type === 'glide:inline-text-edit' || data.type === 'glide:text-edited') {
              if (data.source && data.value !== undefined) {
                const remapped = pendingStampRemaps.length
                  ? sourceMapping.remap(data.source, pendingStampRemaps, currentFile)
                  : data.source;
                const keepExisting = selectedElement && (selectedElement.source === remapped || selectedElement.source === data.source);
                selectedElement = keepExisting
                  ? { ...selectedElement, source: remapped }
                  : { source: remapped };
                sendEdit({ type: 'text', value: data.value }, true);
              }
            }

            if (data.type === 'glide:element-drag-start') {
              isDragging = true;
            }
            if (data.type === 'glide:element-drag-cancel') {
              isDragging = false;
              const g = document.getElementById('selection-group');
              if (g) g.removeAttribute('transform');
              renderSnapGuides([]);
              drawOverlay();
            }

            if (data.type === 'glide:drag-delta') {
              const g = document.getElementById('selection-group');
              if (g) {
                g.setAttribute('transform', 'translate(' + data.dx + ', ' + data.dy + ')');
              }
              renderSnapGuides(data.guides || []);
            }
             if (data.type === 'glide:element-drag-end') {
              isDragging = false;
              if (data.outsideViewport && data.source && data.rect) {
                stageEdit(data.source, { type: 'detach', workspaceId: crypto.randomUUID(), x: Math.round(data.rect.x), y: Math.round(data.rect.y) }, data.source, true);
                clearOverlay(); renderSnapGuides([]); highlightMirrors(); return;
              }
              isPendingPositionUpdate = true;
              clearTimeout(window.__glide_pending_position_timeout);
              window.__glide_pending_position_timeout = setTimeout(() => {
                isPendingPositionUpdate = false;
              }, 1000);

              // Moving on the page changes position. DOM overlap cannot establish
              // JSX ownership (component roots and repeated templates share DOM space).
              // Reparenting remains an explicit layers operation.
              sendPositionChange(data.source, {
                left: data.dx + 'px',
                top: data.dy + 'px'
              }, data.layoutPosition, true);

              if (data.rect) {
                selectedRect = data.rect;
                if (selectedRects && selectedRects.length > 0) {
                  selectedRects[0] = data.rect;
                }
              }

              const g = document.getElementById('selection-group');
              if (g) {
                g.removeAttribute('transform');
              }
              renderSnapGuides([]);
              drawOverlay();
            }
            if (data.type === 'glide:positions-applied') {
              isPendingPositionUpdate = false;
              clearTimeout(window.__glide_pending_position_timeout);
              // Tell iframe to refresh selection coordinates now that positions styles are fully applied
              const iframe = primaryPreview();
              if (iframe && iframe.contentWindow) {
                iframe.contentWindow.postMessage({ type: 'glide:refresh-selection' }, '*');
              }
            }
            if (data.type === 'glide:snap-guides-clear') {
              renderSnapGuides([]);
            }
            if (data.type === 'glide:contextmenu') {
              const iframe = primaryPreview();
              const rect = iframe.getBoundingClientRect();
              const menu = document.getElementById('glide-context-menu');
              if (menu) {
                const layersContainer = document.getElementById('glide-context-menu-layers');
                if (layersContainer) {
                  layersContainer.innerHTML = '';
                  if (data.layerStack && data.layerStack.length > 0) {
                    const header = document.createElement('div');
                    header.style.cssText = 'font-size:10px; font-weight:600; text-transform:uppercase; color:var(--text-secondary); padding:6px 12px 2px; letter-spacing:0.05em;';
                    header.textContent = 'Select Layer';
                    layersContainer.appendChild(header);

                    data.layerStack.forEach((layer) => {
                      const item = document.createElement('div');
                      item.className = 'context-menu-item';
                      item.style.cssText = 'display:flex; align-items:center; gap:6px; font-size:11px; padding:4px 12px;';
                      const tagLabel = document.createElement('span');
                      tagLabel.textContent = '<' + layer.tagName + '>';
                      const layerLabel = document.createElement('span');
                      layerLabel.textContent = layer.name || layer.source;
                      item.append(tagLabel, layerLabel);
                      item.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        menu.style.display = 'none';
                        const iframeEl = primaryPreview();
                        if (iframeEl && iframeEl.contentWindow) {
                          iframeEl.contentWindow.postMessage({
                            type: 'glide:select-element-by-id',
                            id: layer.source,
                          }, '*');
                        }
                      });
                      layersContainer.appendChild(item);
                    });

                    const sep = document.createElement('div');
                    sep.className = 'context-menu-separator';
                    layersContainer.appendChild(sep);
                  }
                }

                const mGroup = document.getElementById('menu-group');
                const mUngroup = document.getElementById('menu-ungroup');

                if (selectedSources.length > 1) {
                  if (mGroup) mGroup.classList.remove('disabled');
                } else {
                  if (mGroup) mGroup.classList.add('disabled');
                }

                if (selectedElement && selectedElement.source) {
                  if (mUngroup) mUngroup.classList.remove('disabled');
                } else {
                  if (mUngroup) mUngroup.classList.add('disabled');
                }

                menu.style.display = 'block';
                // The page reports frame coordinates; the canvas zoom scales them on screen. Keep the menu in the window.
                const zoom = rect.width / iframe.offsetWidth || 1;
                menu.style.left = Math.max(0, Math.min(rect.left + data.clientX * zoom, window.innerWidth - menu.offsetWidth)) + 'px';
                menu.style.top = Math.max(0, Math.min(rect.top + data.clientY * zoom, window.innerHeight - menu.offsetHeight)) + 'px';
              }
            }
            if (data.type === 'glide:element-selected-by-id') {
              selectedElement = { source: data.source };
            }
            highlightMirrors();
          }

          let lastRequestedTreeFile = null;

          function updateLayersPanel(data) {
            if (data.type !== 'glide:element-selected') return;
            if (!data.source) return;
            const parsed = parseSource(data.source);
            const newFile = (parsed && parsed.file && !parsed.cstSelector) ? parsed.file : null;

            // Request get-tree when tree is empty OR when the selected element lives in a different file
            if (socket && socket.readyState === WebSocket.OPEN && newFile) {
              const fileChanged = !sameSourceFile(newFile, currentFile);
              if (fileChanged || !layerTree || layerTree.length === 0) {
                const normLast = lastRequestedTreeFile ? normalizePathSlash(lastRequestedTreeFile).toLowerCase() : null;
                const normNew = normalizePathSlash(newFile).toLowerCase();
                if (normNew !== normLast) {
                  lastRequestedTreeFile = newFile;
                  socket.send(JSON.stringify({ type: 'get-tree', file: newFile }));
                  // currentFile updated in the tree response handler
                  return; // wait for tree response which will re-render and highlight
                }
              } else {
                currentFile = newFile;
              }
            } else if (newFile) {
              currentFile = newFile;
            }

            // Highlight active layer node in current tree
            const targetSrc = data.source;
            document.querySelectorAll('.layer-item').forEach(item => {
              const itemSrc = item.dataset.source || item.dataset.nodeSource || '';
              const matches = isSourceMatch(itemSrc, targetSrc);
              if (matches) {
                const newlySelected = !item.classList.contains('active');
                item.classList.add('active');
                if (newlySelected) item.scrollIntoView({ block: 'nearest', behavior: 'instant' });
              } else if (!isSourceSelected(itemSrc, selectedSources)) {
                item.classList.remove('active');
              }
            });
          }

          // ═══════════════════════════════════════════════════════════════
          // LAYERS TREE RENDERING
          // ═══════════════════════════════════════════════════════════════
          /* ── Layer icon SVGs — 8-bit Crisp Pixel Suite ── */
          const LAYER_ICONS = {
            frame:     pixelIcons.render('frame', 12),
            text:      pixelIcons.render('type', 12),
            button:    pixelIcons.render('button', 12),
            image:     pixelIcons.render('image', 12),
            list:      pixelIcons.render('list', 12),
            input:     pixelIcons.render('input', 12),
            nav:       pixelIcons.render('nav', 12),
            section:   pixelIcons.render('section', 12),
            svg:       pixelIcons.render('triangle', 12),
            link:      pixelIcons.render('link', 12),
            component: pixelIcons.render('component', 12),
            div:       pixelIcons.render('square', 12),
            group:     pixelIcons.render('layers', 12),
          };

          function getLayerIconSVG(name) {
            const n = name.toLowerCase();
            if (n === 'svg') return LAYER_ICONS.svg;
            if (n === 'img') return LAYER_ICONS.image;
            if (n === 'a') return LAYER_ICONS.link;
            if (n === 'button') return LAYER_ICONS.button;
            if (['input','textarea','select'].includes(n)) return LAYER_ICONS.input;
            if (['p','span','h1','h2','h3','h4','h5','h6','label','em','strong','small','b','i','code','pre','blockquote','kbd','samp','q','cite','abbr','time','sub','sup','mark','del','s','ins'].includes(n)) return LAYER_ICONS.text;
            if (['ul','ol','li'].includes(n)) return LAYER_ICONS.list;
            if (n === 'nav') return LAYER_ICONS.nav;
            if (['section','article','header','footer','main','aside'].includes(n)) return LAYER_ICONS.section;
            if (name[0] === name[0].toUpperCase() && name[0] !== name[0].toLowerCase()) return LAYER_ICONS.component;
            return LAYER_ICONS.div;
          }

          function isGroupNode(node) {
            return node.name.toLowerCase() === 'div' && node.id && String(node.id).includes('group');
          }

          let historyStack = [];
          let historyCurrentIndex = -1;
          let historyPanelVisible = false;

          function toggleHistory(forceState) {
            historyPanelVisible = typeof forceState === 'boolean' ? forceState : !historyPanelVisible;
            if (historyPanelVisible && typeof assetsPanelVisible !== 'undefined' && assetsPanelVisible && typeof toggleAssets === 'function') {
              toggleAssets(false);
            }
            const historyEl = document.getElementById('glide-history');
            const toggleBtn = document.getElementById('btn-toggle-history');
            if (historyEl) historyEl.style.display = historyPanelVisible ? 'flex' : 'none';
            if (toggleBtn) {
              toggleBtn.classList.toggle('active', historyPanelVisible);
              toggleBtn.setAttribute('aria-pressed', String(historyPanelVisible));
            }
            if (typeof studioShell !== 'undefined' && studioShell) studioShell.setRailMode(historyPanelVisible ? 'history' : 'layers', true);

            // If opening, request the latest history
            if (historyPanelVisible && socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'GET_HISTORY' }));
            }
          }

          function updateHistoryUI(stack, currentIndex) {
            const incoming = stack && stack[currentIndex];
            const incomingId = incoming && incoming.id;
            let known = false;
            if (incomingId) for (let i = 0; i < historyStack.length; i++) if (historyStack[i] && historyStack[i].id === incomingId) known = true;
            // A delete's status is handled before this entry exists, so the anchor learns the entry id here.
            if (incomingId && !known) {
              const stamp = item => (item && item.goneEntry === '' ? { ...item, goneEntry: incomingId } : item);
              if (typeof canvasComments !== 'undefined' && canvasComments.some(item => item && item.goneEntry === '')) {
                canvasComments = canvasComments.map(stamp);
                if (typeof saveComments === 'function') saveComments();
              }
              if (typeof draftAnchor !== 'undefined' && draftAnchor && draftAnchor.goneEntry === '') draftAnchor = stamp(draftAnchor);
            }
            historyStack = stack;
            historyCurrentIndex = currentIndex;

            const panel = document.getElementById('glide-history');
            if (!panel) return;

            const list = document.getElementById('history-list');
            if (!list) return;

            list.innerHTML = '';

            if (stack.length === 0) {
              list.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px;line-height:1.5;">No edits yet.<br>Make a change on the canvas to start building history.</div>';
              return;
            }

            const getRelativeTime = (timestamp) => {
              const diff = Date.now() - timestamp;
              if (diff < 60000) return 'just now';
              const mins = Math.floor(diff / 60000);
              if (mins < 60) return mins + 'm ago';
              const hours = Math.floor(mins / 60);
              return hours + 'h ago';
            };

            // Add Initial State Row
            const isInitialCurrent = currentIndex === -1;
            const initRow = document.createElement('div');
            initRow.className = 'history-row' + (isInitialCurrent ? ' current' : '');
            initRow.style.cssText = 'padding: 8px 14px; cursor: pointer; display: flex; align-items: center; gap: 8px; border-left: 2px solid ' + (isInitialCurrent ? '#0d99ff' : 'transparent') + '; background: ' + (isInitialCurrent ? 'rgba(13, 153, 255, 0.1)' : 'transparent') + '; color: ' + (isInitialCurrent ? 'var(--text-primary)' : 'var(--text-secondary)') + ';';
            initRow.innerHTML = '<span style="color: #0d99ff">●</span><span style="font-size: 11px;">[initial state]</span>';
            initRow.addEventListener('click', () => {
              if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: 'JUMP_TO_HISTORY', index: -1 }));
              }
            });
            list.appendChild(initRow);

            // Add each stack entry
            stack.forEach((entry, index) => {
              const isCurrent = index === currentIndex;
              const isPast = index < currentIndex;
              const isFuture = index > currentIndex;

              const row = document.createElement('div');
              row.className = 'history-row' + (isCurrent ? ' current' : '');
              row.style.cssText = 'padding: 8px 14px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; border-left: 2px solid ' + (isCurrent ? '#0d99ff' : 'transparent') + '; background: ' + (isCurrent ? 'rgba(13, 153, 255, 0.1)' : 'transparent') + '; opacity: ' + (isFuture ? '0.4' : '1') + '; color: ' + (isCurrent ? 'var(--text-primary)' : 'var(--text-secondary)') + ';';

              row.innerHTML = '<div style="display: flex; align-items: center; gap: 8px;"><span style="color: ' + (isCurrent ? '#0d99ff' : '#888') + '">' + (isPast || isCurrent ? '●' : '○') + '</span><span style="font-size: 11px; font-style: ' + (isFuture ? 'italic' : 'normal') + '">' + escapeHtml(entry.description) + '</span></div><span style="font-size: 10px; color: #666">' + getRelativeTime(entry.timestamp) + '</span>';

              row.addEventListener('click', () => {
                if (socket && socket.readyState === WebSocket.OPEN) {
                  socket.send(JSON.stringify({ type: 'JUMP_TO_HISTORY', index: index }));
                }
              });

              list.appendChild(row);
            });
            if (typeof studioShell !== 'undefined' && studioShell) {
              studioShell.syncHistoryDiff(stack, currentIndex, typeof getStagedCount === 'function' ? getStagedCount() : 0);
              if (incomingId && !known && incoming) {
                const diffFile = incoming.diffs && incoming.diffs[0] ? incoming.diffs[0].file : (currentFile || '');
                studioShell.recordAgentActivity('AST', incoming.description || 'Source edit', diffFile);
              }
            }
          }

          // ── E3 LAYER SEPARATION (WORKSPACE-ONLY LOCK/HIDE + ARTBOARD TREES) ──
          const layerStorage = (() => { try { return window.localStorage; } catch (_) { return null; } })();
          const layerStorageKey = ${JSON.stringify(layerWorkspaceKey)};
          const layerSeparation = (${createLayerSeparation.toString()})(layerStorage, layerStorageKey);
          const artboardTrees = new Map();
          const expandedArtboards = new Set(['home']);

          function artboardKeyForFrame(frame) {
            if (!frame || frame === homePreview()) return 'home';
            return (frame.dataset && frame.dataset.key) || 'home';
          }

          function syncArtboardLayerFlags(frame) {
            if (!frame || !frame.contentWindow) return;
            const key = artboardKeyForFrame(frame);
            const flags = layerSeparation.flagsFor(key);
            frame.contentWindow.postMessage({ type: 'glide:set-layer-flags', locked: flags.locked, hidden: flags.hidden }, '*');
          }

          function requestArtboardTree(frame) {
            if (!frame || !frame.contentWindow) return;
            try {
              if (frame.contentDocument && frame.contentDocument.URL === 'about:blank' && frame.getAttribute('src')) return;
            } catch (_) {}
            const key = artboardKeyForFrame(frame);
            frameAskTo(frame, 'dom-tree').then(nodes => {
              if (!Array.isArray(nodes) || nodes.length === 0) return;
              artboardTrees.set(key, nodes);
              if (!expandedNodeIds.has(key + ':' + nodes[0].id)) {
                const expandTop = list => {
                  (list || []).forEach(n => {
                    expandedNodeIds.add(key + ':' + n.id);
                    if (n.children && n.children.length) expandTop(n.children);
                  });
                };
                expandTop(nodes);
              }
              if (layerTree !== null || artboardTrees.size > 0) renderLayersTree(layerTree);
            });
          }

          function syncArtboardLayersAfterRender(wantedKeys) {
            const valid = ['home'];
            wantedKeys.forEach(k => valid.push(k));
            for (const k of Array.from(artboardTrees.keys())) {
              if (!valid.includes(k)) artboardTrees.delete(k);
            }
            const host = document.getElementById('breakpoint-mirrors');
            if (host) {
              host.querySelectorAll('iframe.breakpoint-mirror').forEach(frame => {
                const key = artboardKeyForFrame(frame);
                if (!artboardTrees.has(key)) requestArtboardTree(frame);
                syncArtboardLayerFlags(frame);
              });
            }
            if (layerTree !== null || artboardTrees.size > 0) renderLayersTree(layerTree);
          }

          let layerTree = null;

          function renderLayersTree(tree) {
            layerTree = tree;
            const list = document.getElementById('layers-list');
            list.innerHTML = '';

            componentRootSources.clear();

            const filterInput = document.getElementById('layer-search-input');
            const filterVal = (filterInput ? filterInput.value : '').trim().toLowerCase();

            function nodeMatchesQuery(n, q) {
              if (n.name.toLowerCase().includes(q)) return true;
              if (n.className && n.className.toLowerCase().includes(q)) return true;
              if (n.text && n.text.toLowerCase().includes(q)) return true;
              return false;
            }
            function hasMatchingDescendant(n, q) {
              if (nodeMatchesQuery(n, q)) return true;
              if (n.children) {
                for (const child of n.children) {
                  if (hasMatchingDescendant(child, q)) return true;
                }
              }
              return false;
            }

            const activeFrame = primaryPreview();
            const hostEl = document.getElementById('breakpoint-mirrors');
            const homeLabel = currentFile ? currentFile.replace(/\\\\/g, '/').split('/').pop() : 'Page';
            const groups = [{
              key: 'home',
              label: homeLabel || 'Page',
              meta: iframeWidth.current + 'px',
              frame: homePreview(),
              nodes: (tree && tree.length) ? tree : (artboardTrees.get('home') || []),
            }];
            artboardSpecs().forEach(spec => {
              const mirrorFrame = hostEl ? hostEl.querySelector('iframe[data-key="' + spec.key.replace(/"/g, '') + '"]') : null;
              groups.push({
                key: spec.key,
                label: spec.name,
                meta: spec.width + 'px',
                frame: mirrorFrame,
                nodes: artboardTrees.get(spec.key) || [],
              });
            });

            let totalCount = 0;
            function renderNode(node, depth, group, ancestorLastFlags = [], isLastSibling = true) {
              if (filterVal && !hasMatchingDescendant(node, filterVal)) {
                return;
              }
              totalCount++;

              const isHome = group.key === 'home';
              const expandKey = isHome ? node.id : (group.key + ':' + node.id);

              const item = document.createElement('div');
              item.className = 'layer-item';
              item.tabIndex = 0;
              item.setAttribute('aria-label', 'Select ' + node.name);
              item.addEventListener('keydown', event => {
                if (event.target === item && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault(); event.stopPropagation(); item.click();
                }
              });
              item.dataset.nodeId = node.id;
              item.dataset.artboardKey = group.key;

              const nodeSource = isHome ? convertNodeIdToSource(node.id, currentFile) : node.id;
              item.dataset.source = nodeSource;

              const isLocked = layerSeparation.isLocked(group.key, nodeSource);
              if (isLocked) item.classList.add('locked-node');

              // Component root highlight
              const isComponent = node.name.length > 0 && node.name[0].toUpperCase() === node.name[0] && node.name[0] !== node.name[0].toLowerCase();
              if (isComponent) {
                item.classList.add('component-root');
                if (isHome) componentRootSources.add(nodeSource);
              }

              // Group container highlight
              if (isGroupNode(node)) {
                item.classList.add('group-container');
              }

              // Active state (belongs to the artboard that holds the editing stage)
              if (group.frame === activeFrame && isSourceSelected(nodeSource, selectedSources)) {
                item.classList.add('active');
              }

              const hasChildren = node.children && node.children.length > 0;
              item.style.paddingLeft = '6px';
              let guidesHTML = '';
              if (depth > 1) {
                let slots = '';
                for (let gi = 0; gi < ancestorLastFlags.length; gi++) {
                  slots += ancestorLastFlags[gi] ? '<span class="lg-slot"></span>' : '<span class="lg-slot lg-v"></span>';
                }
                slots += '<span class="lg-slot ' + (isLastSibling ? 'lg-last' : 'lg-branch') + '"></span>';
                guidesHTML = '<span class="layer-guides" aria-hidden="true">' + slots + '</span>';
              }

              const iconSVG = getLayerIconSVG(node.name);

              // Determine element category
              const nodeNameLower = (node.name || '').toLowerCase();
              const isImage = nodeNameLower === 'img' || nodeNameLower === 'image';
              const textTags = ['p', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'button', 'a', 'label', 'strong', 'em', 'b', 'i', 'small', 'sub', 'sup', 'caption', 'li', 'code', 'pre', 'blockquote', 'kbd', 'samp', 'q', 'cite', 'abbr', 'time', 'mark', 'del', 's', 'ins'];
              const isTextTag = textTags.includes(nodeNameLower);
              const hasText = typeof node.text === 'string' && node.text.trim().length > 0;
              const isText = hasText || isTextTag;

              let primaryLabel = '';
              let secondaryType = '';

              const firstClass = (node.className && typeof node.className === 'string')
                ? node.className.split(' ').filter(Boolean)[0]
                : '';
              const classTag = firstClass ? '.' + firstClass : '';

              if (isText && hasText) {
                // Text element with text: Text first, then type + class
                primaryLabel = node.text.trim();
                secondaryType = node.name + classTag;
              } else if (isImage) {
                // Image element: image name/alt first, then 'img' + class
                let imgName = node.imageLabel || node.alt || '';
                if (!imgName && node.src) {
                  try {
                    const clean = node.src.split('?')[0].split('#')[0].split(String.fromCharCode(92)).join('/');
                    imgName = clean.substring(clean.lastIndexOf('/') + 1);
                  } catch (e) {}
                }
                primaryLabel = imgName || 'Image';
                secondaryType = 'img' + classTag;
              } else {
                // Generic / container / text element without text yet
                primaryLabel = node.name;
                secondaryType = classTag;
              }

              const isHidden = layerSeparation.isHidden(group.key, nodeSource);
              if (isHidden) item.classList.add('hidden-node');

              const isExpanded = expandedNodeIds.has(expandKey);
              const caretSVG = hasChildren
                ? '<span class="layer-caret">' + pixelIcons.render(isExpanded ? 'chevron-down' : 'chevron-right', 10) + '</span>'
                : '<span class="layer-caret" style="visibility:hidden">' + pixelIcons.render('chevron-right', 10) + '</span>';

              // Eye icon SVG
              const eyeSVG = isHidden
                ? '<i data-lucide="eye-off" style="width: 12px; height: 12px;"></i>'
                : '<i data-lucide="eye" style="width: 12px; height: 12px;"></i>';

              // Lock icon SVG
              const lockSVG = isLocked
                ? '<i data-lucide="lock" style="width: 12px; height: 12px;"></i>'
                : '<i data-lucide="unlock" style="width: 12px; height: 12px;"></i>';

              const editSVG = pixelIcons.render('edit', 11);
              const jumpSVG = pixelIcons.render('arrow-up-right', 11);
              const jumpActionHTML = isComponent
                ? '<button class="layer-action-btn jump-btn" data-component-name="' + escapeHtml(node.name) + '" title="Jump to <' + escapeHtml(node.name) + '> definition">' + jumpSVG + '</button>'
                : '';

              item.innerHTML =
                guidesHTML +
                caretSVG +
                '<span class="layer-icon-svg">' + iconSVG + '</span>' +
                '<span class="layer-label">' +
                  '<span class="layer-name layer-name-text" title="' + escapeHtml(primaryLabel) + '">' + escapeHtml(primaryLabel) + '</span>' +
                  (secondaryType ? '<span class="layer-tag" title="' + escapeHtml(secondaryType) + '">' + escapeHtml(secondaryType) + '</span>' : '') +
                '</span>' +
                '<div class="layer-actions">' +
                  jumpActionHTML +
                  '<button class="layer-action-btn edit-btn" data-node-id="' + escapeHtml(node.id) + '" title="Edit text directly">' + editSVG + '</button>' +
                  '<button class="layer-action-btn lock-btn' + (isLocked ? ' locked-state' : '') + '" data-node-id="' + escapeHtml(node.id) + '" title="' + (isLocked ? 'Unlock layer on canvas' : 'Lock layer (clicks pass through on canvas)') + '" aria-pressed="' + String(isLocked) + '">' + lockSVG + '</button>' +
                  '<button class="layer-action-btn eye-btn' + (isHidden ? ' hidden-state' : '') + '" data-node-id="' + escapeHtml(node.id) + '" title="' + (isHidden ? 'Show layer on canvas' : 'Hide layer on canvas only (never edits source)') + '" aria-pressed="' + String(isHidden) + '">' + eyeSVG + '</button>' +
                '</div>';

              if (isComponent) {
                const jBtn = item.querySelector('.jump-btn');
                if (jBtn) {
                  jBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const cName = jBtn.dataset.componentName;
                    if (cName && socket && socket.readyState === WebSocket.OPEN) {
                      socket.send(JSON.stringify({
                        type: 'resolve_component',
                        file: currentFile,
                        componentName: cName,
                        openInEditor: true
                      }));
                    }
                  });
                }
              }

              // Caret click to toggle collapse/expand
              if (hasChildren) {
                item.querySelector('.layer-caret').addEventListener('click', (e) => {
                  e.stopPropagation();
                  if (expandedNodeIds.has(expandKey)) {
                    expandedNodeIds.delete(expandKey);
                  } else {
                    expandedNodeIds.add(expandKey);
                  }
                  renderLayersTree(layerTree);
                });
              }

              // Click → activate owning artboard if needed, then select
              item.addEventListener('click', (e) => {
                if (e.target.closest('.layer-actions') || e.target.closest('.layer-caret')) return;
                if (group.frame && group.frame !== primaryPreview()) {
                  activateArtboard(group.frame);
                }
                if (isComponent) {
                  selectedElement = { source: nodeSource };
                  selectedSources = [nodeSource];
                  selectedRect = null;
                  selectedRects = [];
                  selectionSnapshots.clear();
                  selectedComputedStyles = null;
                  selectedComputedSource = null;
                  resetEditScope();
                  clearOverlay();
                  document.querySelectorAll('.layer-item.active').forEach(el => el.classList.remove('active'));
                  item.classList.add('active');
                  const compIframe = primaryPreview();
                  if (compIframe && compIframe.contentWindow) {
                    compIframe.contentWindow.postMessage({ type: 'glide:clear-selection' }, '*');
                  }
                  showPropsPanel(node.name || node.tagName);
                  return;
                }
                const isShift = e.shiftKey || e.ctrlKey || e.metaKey;
                if (!isShift) {
                  document.querySelectorAll('.layer-item.active').forEach(el => el.classList.remove('active'));
                  item.classList.add('active');
                } else {
                  item.classList.toggle('active');
                }
                const iframe = group.frame || primaryPreview();
                if (iframe && iframe.contentWindow) {
                  iframe.contentWindow.postMessage({
                    type: 'glide:select-element-by-id',
                    id: nodeSource,
                    isShift: isShift
                  }, '*');
                }
              });

              // Hover handlers to sync with canvas
              item.addEventListener('mouseenter', () => {
                const iframe = group.frame;
                if (iframe && iframe === primaryPreview() && iframe.contentWindow) {
                  iframe.contentWindow.postMessage({
                    type: 'glide:hover-element-by-id',
                    id: nodeSource
                  }, '*');
                }
              });
              item.addEventListener('mouseleave', () => {
                const iframe = group.frame;
                if (iframe && iframe === primaryPreview() && iframe.contentWindow) {
                  iframe.contentWindow.postMessage({
                    type: 'glide:hover-element-exit'
                  }, '*');
                }
              });

              // Workspace-only Lock button (clicks pass through on canvas; never touches source)
              item.querySelector('.lock-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                layerSeparation.toggleLock(group.key, nodeSource);
                if (group.frame) syncArtboardLayerFlags(group.frame);
                renderLayersTree(layerTree);
              });

              // Workspace-only Hide button (hides on canvas only; never touches source)
              item.querySelector('.eye-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                layerSeparation.toggleHide(group.key, nodeSource);
                if (group.frame) syncArtboardLayerFlags(group.frame);
                renderLayersTree(layerTree);
              });
              // Drag-and-drop reorder (home artboard source tree only)
              if (isHome) {
                item.setAttribute('draggable', 'true');
                item.addEventListener('dragstart', (e) => {
                  e.dataTransfer.setData('text/plain', nodeSource);
                  item.style.opacity = '0.4';
                  e.stopPropagation();
                });
                item.addEventListener('dragend', () => { item.style.opacity = ''; });
                item.addEventListener('dragover', (e) => {
                  e.preventDefault();
                  const rect = item.getBoundingClientRect();
                  const mid = (e.clientY - rect.top) < rect.height / 2;
                  item.style.borderTop = mid ? '2px solid var(--accent-color)' : '';
                  item.style.borderBottom = mid ? '' : '2px solid var(--accent-color)';
                });
                item.addEventListener('dragleave', () => {
                  item.style.borderTop = '';
                  item.style.borderBottom = '';
                });
                item.addEventListener('drop', (e) => {
                  e.preventDefault();
                  item.style.borderTop = '';
                  item.style.borderBottom = '';
                  const draggedSource = e.dataTransfer.getData('text/plain');
                  if (!draggedSource || draggedSource === nodeSource) return;
                  const rect = item.getBoundingClientRect();

                  // Direct DOM order matching (natural visual order)
                  const mid = (e.clientY - rect.top) < rect.height / 2;
                  const position = mid ? 'before' : 'after';

                  const parentNode = findParentNodeInTree(layerTree, node.id);
                  if (parentNode && socket && socket.readyState === WebSocket.OPEN) {
                    const parentSource = convertNodeIdToSource(parentNode.id, currentFile);
                    socket.send(JSON.stringify({
                      type: 'reorder',
                      file: currentFile,
                      targetId: draggedSource,
                      parentId: parentSource,
                      siblingId: nodeSource,
                      position
                    }));
                  }
                });
              }

              // Direct inline text editing from Layers tab
              function startInlineTextEdit() {
                if (item.querySelector('.layer-inline-input')) return;

                const nameSpan = item.querySelector('.layer-name-text');
                const tagSpan = item.querySelector('.layer-tag');
                if (!nameSpan) return;

                const initialVal = (typeof node.text === 'string') ? node.text : (hasText ? primaryLabel : '');

                const inp = document.createElement('input');
                inp.type = 'text';
                inp.className = 'layer-inline-input';
                inp.value = initialVal;
                inp.setAttribute('spellcheck', 'false');

                if (tagSpan) tagSpan.style.display = 'none';
                nameSpan.innerHTML = '';
                nameSpan.appendChild(inp);

                inp.focus();
                inp.select();

                let isCommitted = false;

                const commit = () => {
                  if (isCommitted) return;
                  isCommitted = true;
                  const newText = inp.value;
                  if (newText !== initialVal) {
                    sendLayerTextEdit(nodeSource, newText, node);
                  } else {
                    renderLayersTree(layerTree);
                  }
                };

                const cancel = () => {
                  if (isCommitted) return;
                  isCommitted = true;
                  renderLayersTree(layerTree);
                };

                inp.addEventListener('click', (ev) => ev.stopPropagation());
                inp.addEventListener('dblclick', (ev) => ev.stopPropagation());
                inp.addEventListener('mousedown', (ev) => ev.stopPropagation());

                inp.addEventListener('keydown', (ev) => {
                  if (ev.key === 'Enter') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    commit();
                  } else if (ev.key === 'Escape') {
                    ev.preventDefault();
                    ev.stopPropagation();
                    cancel();
                  }
                });

                inp.addEventListener('blur', () => {
                  commit();
                });
              }

              // Double-click on item → inline edit
              item.addEventListener('dblclick', (e) => {
                if (e.target.closest('.layer-actions') || e.target.closest('.layer-caret') || e.target.closest('.layer-inline-input')) return;
                e.preventDefault();
                e.stopPropagation();
                startInlineTextEdit();
              });

              // Edit button click in actions
              const editBtn = item.querySelector('.edit-btn');
              if (editBtn) {
                editBtn.addEventListener('click', (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  startInlineTextEdit();
                });
              }

              list.appendChild(item);

              if (hasChildren && expandedNodeIds.has(expandKey)) {
                // Natural DOM order (top-to-bottom) for easy web-page hierarchy
                const nextAncestorFlags = depth === 1 ? [] : ancestorLastFlags.concat([isLastSibling]);
                node.children.forEach((child, idx, arr) => renderNode(child, depth + 1, group, nextAncestorFlags, idx === arr.length - 1));
              }
            }

            groups.forEach(group => {
              const groupExpanded = expandedArtboards.has(group.key) || (!!filterVal && group.nodes.some(n => hasMatchingDescendant(n, filterVal)));
              const flags = layerSeparation.flagsFor(group.key);
              const flagCount = flags.locked.length + flags.hidden.length;
              const header = document.createElement('div');
              header.className = 'layer-artboard-row' + (group.frame === activeFrame ? ' active' : '');
              header.dataset.artboardKey = group.key;
              header.setAttribute('role', 'button');
              header.tabIndex = 0;

              const caret = document.createElement('span');
              caret.className = 'layer-caret';
              caret.innerHTML = '<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="transform:' + (groupExpanded ? 'rotate(90deg)' : 'none') + ';transition:transform 0.15s ease"><polyline points="9 18 15 12 9 6"></polyline></svg>';
              caret.addEventListener('click', e => {
                e.stopPropagation();
                if (expandedArtboards.has(group.key)) {
                  expandedArtboards.delete(group.key);
                } else {
                  expandedArtboards.add(group.key);
                  if (!group.nodes.length && group.frame) requestArtboardTree(group.frame);
                }
                renderLayersTree(layerTree);
              });

              const title = document.createElement('span');
              title.textContent = group.label;
              title.style.overflow = 'hidden';
              title.style.textOverflow = 'ellipsis';
              title.style.whiteSpace = 'nowrap';

              header.append(caret, title);
              if (flagCount > 0) {
                const badge = document.createElement('span');
                badge.className = 'layer-artboard-badge';
                badge.textContent = flagCount + ' hidden/locked';
                badge.title = flags.locked.length + ' locked, ' + flags.hidden.length + ' hidden on canvas';
                header.append(badge);
              }
              const meta = document.createElement('span');
              meta.className = 'layer-artboard-meta';
              meta.textContent = group.meta;
              header.append(meta);

              header.addEventListener('click', () => {
                if (group.frame && group.frame !== primaryPreview()) activateArtboard(group.frame);
                if (!expandedArtboards.has(group.key)) {
                  expandedArtboards.add(group.key);
                  if (!group.nodes.length && group.frame) requestArtboardTree(group.frame);
                  renderLayersTree(layerTree);
                }
              });
              header.addEventListener('keydown', e => {
                if (e.target === header && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault(); header.click();
                }
              });
              list.appendChild(header);

              if (groupExpanded && group.nodes && group.nodes.length > 0) {
                group.nodes.forEach((node, idx, arr) => renderNode(node, 1, group, [], idx === arr.length - 1));
              }
            });

            const countEl = document.getElementById('layer-count');
            if (countEl) {
              countEl.textContent = groups.length > 1
                ? groups.length + ' artboards · ' + totalCount + ' elements'
                : totalCount + ' elements';
            }
            if (totalCount === 0 && groups.length <= 1) {
              const empty = document.createElement('div');
              empty.style.cssText = 'padding:16px;text-align:center;color:var(--text-secondary);font-size:12px;';
              empty.textContent = 'No elements found';
              list.appendChild(empty);
            }

            // Sync component roots list to iframe
            const iframe = primaryPreview();
            if (iframe && iframe.contentWindow) {
              iframe.contentWindow.postMessage({
                type: 'glide:update-component-roots',
                roots: Array.from(componentRootSources)
              }, '*');
            }
            if (typeof hydrateIcons === 'function') hydrateIcons(list);
          }

          // ═══════════════════════════════════════════════════════════════
          // LOAD APP IFRAME
          // ═══════════════════════════════════════════════════════════════
          // ── PORT PROBE ──────────────────────────────────────────────────
          // fetch() with no-cors resolves for any live server (even if CORS
          // blocks the response body) and rejects only on connection refused.
          var proxyTargetPort = ${JSON.stringify(Number(config.targetPort) || 5173)};
          var pendingTargetLoad = null;

          function probePort(port, timeoutMs) {
            timeoutMs = timeoutMs || 800;
            return new Promise(function(resolve) {
              var settled = false;
              var timer = setTimeout(function() {
                if (!settled) { settled = true; resolve(false); }
              }, timeoutMs);
              fetch('http://localhost:' + port + '/', {
                mode: 'no-cors',
                cache: 'no-store'
              }).then(function() {
                if (!settled) { settled = true; clearTimeout(timer); resolve(true); }
              }).catch(function() {
                if (!settled) { settled = true; clearTimeout(timer); resolve(false); }
              });
            });
          }

          // Common ports used by Vite, CRA, Next, Nuxt, SvelteKit, etc.
          var COMMON_DEV_PORTS = [5173, 5174, 5175, 5176, 3000, 3001, 4173, 4174, 8080, 8000, 4000, 9000];

          function autoDetectPort(preferredPort) {
            // Try preferred port first, then scan common ports in parallel
            return probePort(preferredPort, 800).then(function(ok) {
              if (ok) return preferredPort;
              // Probe all common ports in parallel, resolve with first winner
              return new Promise(function(resolve) {
                var remaining = COMMON_DEV_PORTS.filter(function(p) { return p !== preferredPort; });
                var settled = false;
                if (remaining.length === 0) { resolve(null); return; }
                var done = 0;
                remaining.forEach(function(port) {
                  probePort(port, 500).then(function(ok) {
                    done++;
                    if (ok && !settled) { settled = true; resolve(port); return; }
                    if (done === remaining.length && !settled) { settled = true; resolve(null); }
                  });
                });
              });
            });
          }

          let lastLoadedAppUrl = '';
          let lastBridgeHref = '';

          function resetNavigationState() {
            selectedElement = null;
            selectedSources = [];
            selectedRect = null;
            selectedRects = [];
            selectionSnapshots.clear();
            selectedComputedStyles = null;
            selectedComputedSource = null;
            hoveredElement = null;
            hoveredRect = null;
            layerTree = null;
            lastRequestedTreeFile = null;
            isPendingPositionUpdate = false;
            resetEditScope();
            clearOverlay();
            showNoSelection();
            document.querySelectorAll('.layer-item.active').forEach(el => el.classList.remove('active'));
          }

          function _doLoadApp(url, iframe, loading, statusEl) {
            if (loading) loading.style.display = 'flex';
            if (statusEl) statusEl.textContent = 'Loading ' + url + '...';
            if (lastLoadedAppUrl && lastLoadedAppUrl !== url) {
              resetNavigationState();
            }
            lastLoadedAppUrl = url;
            iframe.onload = function() {
              // Same-URL HMR reload invalidates screen rects without kicking the user out of the inspector;
              // navigating to a different route clears stale selection and layers tree.
              // Ignore overlay resets while another artboard (mirror/route) holds the active editing stage.
              if (iframe === primaryPreview()) {
                let nextHref = '';
                try { nextHref = (iframe.contentWindow && iframe.contentWindow.location && iframe.contentWindow.location.href) || ''; } catch (_) {}
                if (nextHref && lastBridgeHref && nextHref !== lastBridgeHref) {
                  resetNavigationState();
                  lastBridgeHref = nextHref;
                } else {
                  selectedRect = null; selectedRects = []; hoveredRect = null;
                  isPendingPositionUpdate = false;
                  clearOverlay();
                }
              } else {
                highlightMirrors();
              }
              setTimeout(function() { if (loading) loading.style.display = 'none'; }, 300);
              if (iframe.contentWindow) {
                // Request fresh DOM tree — fixes layer panel after page refresh
                iframe.contentWindow.postMessage({ type: 'glide:request-dom-tree' }, '*');
                iframe.contentWindow.postMessage({
                  type: 'glide:update-component-roots',
                  roots: Array.from(componentRootSources)
                }, '*');
                iframe.contentWindow.postMessage({ type: 'glide:set-snap-object', enabled: snapObjectEnabled }, '*');
                iframe.contentWindow.postMessage({ type: 'glide:set-snap-pixel', enabled: snapPixelEnabled }, '*');
                iframe.contentWindow.postMessage({ type: 'glide:set-zoom', zoom: zoomLevel }, '*');
              }
            };
            iframe.onerror = function() {
              if (statusEl) statusEl.textContent = '\u274c Failed to load. Is the app running at ' + url + '?';
            };
            iframe.setAttribute('data-glide-src', url);
            mirrorFollowPrimary = true;
            iframe.src = url;
            syncMirrorSrc();
            // Page artboards restored before the app had an address get theirs now.
            if (routeArtboards.length) renderBreakpointMirrors();
          }

          function loadApp(url) {
            // The route belongs to the page: its ready message has to be heard in full, so the page takes the stage back first.
            if (activeArtboard) activateArtboard(homePreview());
            var iframe = homePreview();
            var loading = document.getElementById('canvas-loading');
            var statusEl = document.getElementById('load-status');

            if (loading) loading.style.display = 'flex';

            // ── Proxy rewrite: always load through Glide's built-in proxy ──
            // This ensures the bridge script is injected without any user
            // plugin config. Direct localhost URLs are rewritten to the proxy
            // path; relative proxy paths are used as-is.
            // If user enters pure numeric port e.g. "4321", expand to http://localhost:4321
            if (/^\\d+$/.test(url)) {
              url = 'http://localhost:' + url;
            }

            // Hosted by the dev server, the app is on this origin and needs no proxy prefix.
            var appBase = ${JSON.stringify(appBase)};
            // Served on a loopback IP, the app runs on "localhost": another origin, so its scripts cannot reach the editor.
            // A remoteAccess configuration names its own hosts and keeps one origin.
            if (${JSON.stringify(!config.remoteAccess)} && /^(127\\.0\\.0\\.1|\\[::1\\])$/.test(window.location.hostname)) {
              appBase = window.location.protocol + '//localhost' + (window.location.port ? ':' + window.location.port : '') + appBase;
            }
            var proxyUrl = url;
            if (url.startsWith('http://') || url.startsWith('https://')) {
              // Extract path from absolute URL and route via proxy
              try {
                var parsed = new URL(url);
                proxyUrl = appBase + (parsed.pathname || '/');
                if (parsed.search) proxyUrl += parsed.search;
              } catch(e) { proxyUrl = appBase + '/'; }
            } else {
              var relPath = (!${JSON.stringify(!!options.hosted)} && url.startsWith('/__glide_proxy__'))
                ? (url.slice('/__glide_proxy__'.length) || '/')
                : url;
              if (!appBase || !relPath.startsWith(appBase)) {
                // Relative path — prefix with proxy base
                proxyUrl = appBase + '/' + (relPath.startsWith('/') ? relPath.slice(1) : relPath);
              } else {
                proxyUrl = relPath;
              }
            }

            // Sync text input to normalized URL if user typed pure port or full URL
            var urlInput = document.getElementById('app-url');
            if (urlInput && url.startsWith('http')) {
              urlInput.value = url;
            }

            if (statusEl) statusEl.textContent = ${JSON.stringify(options.hosted ? 'Loading app...' : 'Connecting via Glide proxy...')};

            // Remove stale retry button if present
            var oldBtn = document.getElementById('glide-retry-btn');
            if (oldBtn) oldBtn.remove();

            // The proxy shows one dev server port. An address with another port moves the proxy first;
            // without this the preview kept showing the old port, whatever the field said.
            var wanted = null;
            try {
              var asked = new URL(url);
              if (!${JSON.stringify(!!options.hosted)} && ['localhost', '127.0.0.1'].includes(asked.hostname) && asked.port) wanted = Number(asked.port);
            } catch (e) {}
            if (wanted && wanted !== proxyTargetPort) {
              if (!socket || socket.readyState !== WebSocket.OPEN) {
                // Not connected yet (first load): try again when the socket is ready.
                setTimeout(function() { loadApp(url); }, 300);
                return;
              }
              pendingTargetLoad = function() { _doLoadApp(proxyUrl, iframe, loading, statusEl); };
              socket.send(JSON.stringify({ type: 'set-target-port', port: wanted }));
              return;
            }
            _doLoadApp(proxyUrl, iframe, loading, statusEl);
          }

          // ═══════════════════════════════════════════════════════════════
          // PROPERTIES PANEL
          // ═══════════════════════════════════════════════════════════════
          function showNoSelection() {
            selectionFeedback(false, false);
            resetEditScope();
            document.getElementById('no-selection-msg').style.display = 'flex';
            document.getElementById('props-content').style.display = 'none';
            document.getElementById('selected-tag').textContent = '';
            const jumpBtn = document.getElementById('btn-jump-definition');
            if (jumpBtn) jumpBtn.style.display = 'none';
            highlightMirrors();
            if (typeof codePanelActive !== 'undefined' && codePanelActive && typeof renderCodePanelEmpty === 'function') {
              renderCodePanelEmpty('Select an element on the canvas to inspect its source code.');
            }
            if (typeof assetsPanelVisible !== 'undefined' && assetsPanelVisible && typeof renderAssetsPanel === 'function') {
              renderAssetsPanel(cachedProjectAssets);
            }
            const animSection = document.getElementById('section-animation');
            if (animSection) animSection.style.display = 'none';
          }

          function showPropsPanel(tagName) {
            highlightMirrors();
            selectionFeedback(!!selectedElement, !!(selectedElement && parseSource(selectedElement.source)));
            // A mapped template can render more than one element. Make the scope
            // of source edits visible instead of implying an instance-only edit.
            if (selectedElement && parseSource(selectedElement.source)) {
              const asked = selectedElement.source;
              frameAsk('sources').then(sources => {
                // The selection may have changed while the page answered.
                if (!sources || !selectedElement || selectedElement.source !== asked) return;
                const count = sources.filter(source => isSourceMatch(source, asked)).length;
                // When the edit scope picker is shown, it states where edits go instead.
                if (count > 1 && document.getElementById('edit-scope-row').style.display !== 'block') {
                  const banner = document.getElementById('source-mapping-error');
                  banner.hidden = false;
                  banner.textContent = 'Shared source: edits affect all ' + count + ' rendered instances. Individual instances cannot be moved between layers.';
                }
              });
            }
            sourceProps.request();
            requestEditScopes();
            if (typeof refreshCodePanel === 'function') refreshCodePanel();
            if (typeof assetsPanelVisible !== 'undefined' && assetsPanelVisible && typeof renderAssetsPanel === 'function') {
              renderAssetsPanel(cachedProjectAssets);
            }
            document.getElementById('no-selection-msg').style.display = 'none';
            document.getElementById('props-content').style.display = 'block';
            document.getElementById('selected-tag').textContent = '<' + (tagName || '?') + '>';
            // HTML elements can switch to another tag; components render what they decide.
            const tagPicker = document.getElementById('selected-tag-picker');
            const tag = String(tagName || '').toLowerCase();
            const retaggable = !!(selectedElement && parseSource(selectedElement.source)) && RETAG_TAGS.includes(tag);
            tagPicker.style.display = retaggable ? '' : 'none';
            document.getElementById('selected-tag').style.display = retaggable ? 'none' : '';
            if (retaggable) {
              tagPicker.replaceChildren(...RETAG_TAGS.map(name => { const option = document.createElement('option'); option.value = name; option.textContent = '<' + name + '>'; return option; }));
              tagPicker.value = tag;
              tagPicker.dataset.current = tag;
            }
            refreshInteractions();
            if (typeof refreshAnimationPanel === 'function') refreshAnimationPanel();
            // Extraction writes a function component, so only JSX and TSX files offer it.
            const jsxSource = !!(selectedElement && /\\.[jt]sx?$/i.test((parseSource(selectedElement.source) || {}).file || ''));
            document.getElementById('section-extract').style.display = retaggable && jsxSource ? 'block' : 'none';

            const isComponent = tagName && /^[A-Z]/.test(tagName);
            const jumpBtn = document.getElementById('btn-jump-definition');
            if (jumpBtn) {
              jumpBtn.style.display = isComponent ? 'inline-flex' : 'none';
              if (isComponent) jumpBtn.dataset.component = tagName;
            }

            const nameMap = {
              'div': 'Frame',
              'section': 'Frame',
              'span': 'Text',
              'p': 'Text',
              'h1': 'Heading 1',
              'h2': 'Heading 2',
              'h3': 'Heading 3',
              'h4': 'Heading 4',
              'h5': 'Heading 5',
              'h6': 'Heading 6',
              'img': 'Image',
              'button': 'Button',
              'input': 'Input',
              'a': 'Link'
            };
            const friendlyName = nameMap[tagName?.toLowerCase()] || (tagName ? tagName.charAt(0).toUpperCase() + tagName.slice(1).toLowerCase() : 'Rectangle');
            const sidebarTitle = document.getElementById('selected-element-title-sidebar');
            if (sidebarTitle) sidebarTitle.textContent = friendlyName;
          }

          function populatePropsFromComputed(styles, rect, textContent) {
            showPropsPanel(styles.tagName);
            const activeEl = document.activeElement;

            const setVal = (id, val) => {
              const el = document.getElementById(id);
              if (el) el.value = val;
            };

            // Content Section
            const contentSec = document.getElementById('section-content');
            const contentInput = document.getElementById('prop-text-content');
            if (contentSec) {
              if (textContent !== undefined && textContent !== null) {
                contentSec.style.display = 'block';
                if (contentInput && activeEl?.id !== 'prop-text-content') {
                  contentInput.value = textContent;
                }
                const charCount = document.getElementById('prop-text-char-count');
                if (charCount) charCount.textContent = textContent.length + ' chars';
                const previewLabel = document.getElementById('prop-text-preview-label');
                if (previewLabel) {
                  const size = parsePixels(styles.fontSize) || 12;
                  const family = styles.fontFamily ? styles.fontFamily.split(',')[0].replace(/['"]/g, '') : 'Inter';
                  previewLabel.textContent = size + 'px ' + family;
                }
              } else {
                contentSec.style.display = 'none';
              }
            }

            // Position & Size
            if (rect) {
              setVal('prop-x', Math.round(rect.x || 0));
              setVal('prop-y', Math.round(rect.y || 0));
              setVal('prop-w', Math.round(rect.width || 0));
              setVal('prop-h', Math.round(rect.height || 0));
            }

            // Width & Height Modes (inspect authored inline style & Tailwind classes before resolved computed px)
            const inlineStr = styles.inlineStyle || '';
            const inlineProp = (prop) => {
              const parts = inlineStr.split(';');
              for (let i = 0; i < parts.length; i++) {
                const idx = parts[i].indexOf(':');
                if (idx > 0 && parts[i].slice(0, idx).trim().toLowerCase() === prop) {
                  return parts[i].slice(idx + 1).trim();
                }
              }
              return '';
            };
            const classTokens = String(styles.className || '').split(/\\s+/).filter(Boolean);
            const hasClass = (tokens) => classTokens.some(t => tokens.includes(t.replace(/^!|!$/g, '')));

            const widthVal = inlineProp('width') || styles.width || '';
            const wModeSelect = document.getElementById('prop-w-mode');
            const wInput = document.getElementById('prop-w');
            if (widthVal === 'fit-content' || widthVal === 'auto' || widthVal.includes('fit-content') || hasClass(['w-fit', 'w-auto', 'w-max', 'w-min'])) {
              if (wModeSelect) wModeSelect.value = 'hug';
              if (wInput) wInput.disabled = true;
            } else if (widthVal === '100%' || hasClass(['w-full', 'flex-1', 'grow', 'self-stretch']) || styles.flexGrow === '1' || styles.flex === '1' || styles.alignSelf === 'stretch') {
              if (wModeSelect) wModeSelect.value = 'fill';
              if (wInput) wInput.disabled = true;
            } else {
              if (wModeSelect) wModeSelect.value = 'fixed';
              if (wInput) wInput.disabled = false;
            }

            const heightVal = inlineProp('height') || styles.height || '';
            const hModeSelect = document.getElementById('prop-h-mode');
            const hInput = document.getElementById('prop-h');
            if (heightVal === 'fit-content' || heightVal === 'auto' || heightVal.includes('fit-content') || hasClass(['h-fit', 'h-auto', 'h-max', 'h-min'])) {
              if (hModeSelect) hModeSelect.value = 'hug';
              if (hInput) hInput.disabled = true;
            } else if (heightVal === '100%' || hasClass(['h-full', 'flex-1', 'grow', 'self-stretch']) || styles.flexGrow === '1' || styles.flex === '1' || styles.alignSelf === 'stretch') {
              if (hModeSelect) hModeSelect.value = 'fill';
              if (hInput) hInput.disabled = true;
            } else {
              if (hModeSelect) hModeSelect.value = 'fixed';
              if (hInput) hInput.disabled = false;
            }

            // Rotation
            setVal('prop-rotation', rotationFromTransform(styles.transform || ''));

            // Flex section
            const isFlexContainer = styles.display === 'flex' || styles.display === 'inline-flex';
            const flexSec = document.getElementById('section-flex');
            if (flexSec) flexSec.style.display = isFlexContainer ? 'block' : 'none';
            const autoSec = document.getElementById('section-auto-layout');
            if (autoSec) autoSec.style.display = isFlexContainer || styles.display === 'none' ? 'none' : 'block';
            if (isFlexContainer) {
              setActiveBtn(['flex-row','flex-col'], styles.flexDirection === 'column' ? 'flex-col' : 'flex-row');
              const jcMap = {'flex-start':'jc-start','center':'jc-center','flex-end':'jc-end','space-between':'jc-between','space-around':'jc-around'};
              setActiveBtn(Object.values(jcMap), jcMap[styles.justifyContent] || '');
              const aiMap = {'flex-start':'ai-start','center':'ai-center','flex-end':'ai-end','stretch':'ai-stretch'};
              setActiveBtn(Object.values(aiMap), aiMap[styles.alignItems] || '');
              setVal('prop-gap', parsePixels(styles.gap) || '');
              setVal('prop-row-gap', parsePixels(styles.rowGap) || '');
            }

            // Spacing
            setVal('prop-mt', parsePixels(styles.marginTop));
            setVal('prop-mb', parsePixels(styles.marginBottom));
            setVal('prop-ml', parsePixels(styles.marginLeft));
            setVal('prop-mr', parsePixels(styles.marginRight));
            setVal('prop-pt', parsePixels(styles.paddingTop));
            setVal('prop-pb', parsePixels(styles.paddingBottom));
            setVal('prop-pl', parsePixels(styles.paddingLeft));
            setVal('prop-pr', parsePixels(styles.paddingRight));

            // Typography
            if (styles.fontFamily) setVal('prop-font-family', styles.fontFamily);
            if (styles.fontSize)   setVal('prop-font-size', parsePixels(styles.fontSize));
            if (styles.fontWeight) setVal('prop-font-weight', styles.fontWeight);
            if (styles.lineHeight) setVal('prop-line-height', formatComputedLineHeight(styles.lineHeight));
            if (styles.letterSpacing) setVal('prop-letter-spacing', parsePixels(styles.letterSpacing));

            const taMap = {'left':'ta-left','center':'ta-center','right':'ta-right','justify':'ta-justify'};
            setActiveBtn(Object.values(taMap), taMap[styles.textAlign] || 'ta-left');

            if (styles.color) {
              const hex = rgbToHex(styles.color);
              const elColor = document.getElementById('prop-color');
              if (elColor && activeEl?.id !== 'prop-color') elColor.value = hex;
              const elColorHex = document.getElementById('prop-color-hex');
              if (elColorHex && activeEl?.id !== 'prop-color-hex') elColorHex.value = hex;
              const swatchText = document.getElementById('color-swatch-text');
              if (swatchText) swatchText.style.background = hex;
            }

            // Fill / Background
            const bgImg = styles.backgroundImage || '';
            const bg = styles.backgroundColor;
            if (bgImg && bgImg.includes('gradient')) {
              setFillMode('gradient');
              if (bgImg.includes('radial-gradient')) {
                gradType = 'radial';
                setActiveBtn(['grad-linear', 'grad-radial'], 'grad-radial');
              } else {
                gradType = 'linear';
                setActiveBtn(['grad-linear', 'grad-radial'], 'grad-linear');
                const angleMatch = bgImg.match(/(\\d+)deg/);
                const angleEl = document.getElementById('prop-grad-angle');
                if (angleMatch && angleEl) {
                  angleEl.value = angleMatch[1];
                }
              }
              const colors = bgImg.match(/(#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\\(.*?\\))/g);
              if (colors && colors.length >= 2) {
                const startHex = rgbToHex(colors[0]);
                const endHex = rgbToHex(colors[1]);

                const elStart = document.getElementById('prop-grad-start');
                if (elStart && activeEl?.id !== 'prop-grad-start') elStart.value = startHex;
                const elStartHex = document.getElementById('prop-grad-start-hex');
                if (elStartHex && activeEl?.id !== 'prop-grad-start-hex') elStartHex.value = startHex;
                const swatchStart = document.getElementById('color-swatch-grad-start');
                if (swatchStart) swatchStart.style.background = startHex;

                const elEnd = document.getElementById('prop-grad-end');
                if (elEnd && activeEl?.id !== 'prop-grad-end') elEnd.value = endHex;
                const elEndHex = document.getElementById('prop-grad-end-hex');
                if (elEndHex && activeEl?.id !== 'prop-grad-end-hex') elEndHex.value = endHex;
                const swatchEnd = document.getElementById('color-swatch-grad-end');
                if (swatchEnd) swatchEnd.style.background = endHex;
              }
              const preview = document.getElementById('grad-preview');
              if (preview) preview.style.background = bgImg;
            } else if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
              const hex = rgbToHex(bg);
              const elBg = document.getElementById('prop-bg-color');
              if (elBg && activeEl?.id !== 'prop-bg-color') elBg.value = hex;
              const elBgHex = document.getElementById('prop-bg-hex');
              if (elBgHex && activeEl?.id !== 'prop-bg-hex') elBgHex.value = hex;
              const swatchBg = document.getElementById('color-swatch-bg');
              if (swatchBg) swatchBg.style.background = hex;
              setFillMode('solid');
            } else {
              setFillMode('none');
            }

            // Border
            if (styles.borderColor) {
              const hex = rgbToHex(styles.borderColor);
              const elBorderColor = document.getElementById('prop-border-color');
              if (elBorderColor && activeEl?.id !== 'prop-border-color') elBorderColor.value = hex;
              const swatchBorder = document.getElementById('color-swatch-border');
              if (swatchBorder) swatchBorder.style.background = hex;
            }
            const elBorderWidth = document.getElementById('prop-border-width');
            if (elBorderWidth) elBorderWidth.value = parsePixels(styles.borderWidth) || 0;
            const elBorderStyle = document.getElementById('prop-border-style');
            if (styles.borderStyle && elBorderStyle) elBorderStyle.value = styles.borderStyle;

            // Radius
            const elBrTl = document.getElementById('prop-br-tl');
            if (elBrTl) elBrTl.value = parsePixels(styles.borderTopLeftRadius) || 0;
            const elBrTr = document.getElementById('prop-br-tr');
            if (elBrTr) elBrTr.value = parsePixels(styles.borderTopRightRadius) || 0;
            const elBrBr = document.getElementById('prop-br-br');
            if (elBrBr) elBrBr.value = parsePixels(styles.borderBottomRightRadius) || 0;
            const elBrBl = document.getElementById('prop-br-bl');
            if (elBrBl) elBrBl.value = parsePixels(styles.borderBottomLeftRadius) || 0;

            // Opacity
            const opacity = styles.opacity !== undefined ? Math.round(parseFloat(styles.opacity || 1) * 100) : 100;
            const elOpacity = document.getElementById('prop-opacity');
            if (elOpacity) elOpacity.value = opacity;
            const elOpacitySlider = document.getElementById('prop-opacity-slider');
            if (elOpacitySlider) elOpacitySlider.value = opacity;
            // Visibility eye icon status update
            const iconVisibility = document.getElementById('icon-visibility');
            if (iconVisibility && typeof pixelIcons !== 'undefined' && pixelIcons && pixelIcons.setIcon) {
              const isHidden = styles.display === 'none';
              pixelIcons.setIcon(iconVisibility, isHidden ? 'eye-off' : 'eye');
            }

            const shapeSec = document.getElementById('section-shape');
            if (shapeSec) {
              const sides = styles.shapeSides || '';
              shapeSec.style.display = sides ? 'block' : 'none';
              if (sides && activeEl?.id !== 'prop-sides') setVal('prop-sides', sides);
              const innerRow = document.getElementById('shape-inner-row');
              if (innerRow) innerRow.style.display = styles.shapeInner ? '' : 'none';
              if (styles.shapeInner && activeEl?.id !== 'prop-inner') setVal('prop-inner', styles.shapeInner);
            }

            renderEffects(styles || {});
            const strokePos = document.getElementById('prop-stroke-position');
            if (strokePos && document.activeElement !== strokePos) {
              const outside = styles.outlineStyle && styles.outlineStyle !== 'none' && styles.outlineWidth && styles.outlineWidth !== '0px';
              strokePos.value = outside ? 'outside' : 'inside';
              if (strokePos.dataset) strokePos.dataset.prev = strokePos.value;
            }
          }

          function setActiveBtn(ids, activeId) {
            ids.forEach(id => {
              const el = document.getElementById(id);
              if (el) el.classList.toggle('active', id === activeId);
            });
          }

          function setFillMode(mode) {
            const select = document.getElementById('fill-mode-select');
            if (select) select.value = mode;
            document.getElementById('fill-solid-controls').style.display = mode === 'solid' ? 'block' : 'none';
            document.getElementById('fill-gradient-controls').style.display = mode === 'gradient' ? 'block' : 'none';
          }

          // Any CSS color the browser knows, such as the oklch() Tailwind 4 serves, as #rrggbb: paint one pixel and read it.
          let colorProbe = null;
          function rgbToHex(rgb) {
            if (!rgb) return '#000000';
            if (rgb.startsWith('#')) return rgb;
            colorProbe = colorProbe || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
            colorProbe.clearRect(0, 0, 1, 1);
            colorProbe.fillStyle = '#000000';
            colorProbe.fillStyle = rgb; // a color the browser cannot parse leaves the black
            colorProbe.fillRect(0, 0, 1, 1);
            const pixel = colorProbe.getImageData(0, 0, 1, 1).data;
            return '#' + [pixel[0], pixel[1], pixel[2]].map(x => x.toString(16).padStart(2, '0')).join('');
          }

          function updateGradientFill() {
            if (!selectedElement) return;
            const angleEl = document.getElementById('prop-grad-angle');
            const angle = (angleEl ? angleEl.value : '90') || '90';
            const startEl = document.getElementById('prop-grad-start');
            const startHexEl = document.getElementById('prop-grad-start-hex');
            const start = (startEl ? startEl.value : (startHexEl ? startHexEl.value : '#000000')) || '#000000';
            const endEl = document.getElementById('prop-grad-end');
            const endHexEl = document.getElementById('prop-grad-end-hex');
            const end = (endEl ? endEl.value : (endHexEl ? endHexEl.value : '#ffffff')) || '#ffffff';

            let gradVal = '';
            if (gradType === 'linear') {
              gradVal = 'linear-gradient(' + angle + 'deg, ' + start + ', ' + end + ')';
            } else {
              gradVal = 'radial-gradient(circle, ' + start + ', ' + end + ')';
            }

            const previewEl = document.getElementById('grad-preview');
            if (previewEl) previewEl.style.background = gradVal;
            sendMultiClassChange(selectedElement.source, {
              backgroundImage: gradVal,
              backgroundColor: 'transparent'
            });
          }

          // Fill mode buttons
          // Swatch click → custom colour popup (no native OS dialog = no crash)
          document.getElementById('color-swatch-text').addEventListener('click', (e) => {
            openColorPopup(e.currentTarget, { swatchId:'color-swatch-text', styleProp:'color', hexInputId:'prop-color-hex', isGradient:false, isGradEnd:false });
          });
          document.getElementById('color-swatch-bg').addEventListener('click', (e) => {
            openColorPopup(e.currentTarget, { swatchId:'color-swatch-bg', styleProp:'backgroundColor', hexInputId:'prop-bg-hex', isGradient:false, isGradEnd:false });
          });
          document.getElementById('color-swatch-grad-start').addEventListener('click', (e) => {
            openColorPopup(e.currentTarget, { swatchId:'color-swatch-grad-start', styleProp:null, hexInputId:'prop-grad-start-hex', isGradient:true, isGradEnd:false });
          });
          document.getElementById('color-swatch-grad-end').addEventListener('click', (e) => {
            openColorPopup(e.currentTarget, { swatchId:'color-swatch-grad-end', styleProp:null, hexInputId:'prop-grad-end-hex', isGradient:true, isGradEnd:true });
          });
          document.getElementById('color-swatch-border').addEventListener('click', (e) => {
            openColorPopup(e.currentTarget, { swatchId:'color-swatch-border', styleProp:'borderColor', hexInputId:'prop-border-color', isGradient:false, isGradEnd:false, onSelect: applyBorderColor });
          });

          const btnAddFill = document.getElementById('btn-add-fill');
          if (btnAddFill) {
            btnAddFill.addEventListener('click', (e) => {
              e.stopPropagation();
              if (!selectedElement) return;
              const bgHexEl = document.getElementById('prop-bg-hex');
              const val = (bgHexEl && bgHexEl.value.trim()) || '#38bdf8';
              if (bgHexEl && !bgHexEl.value.trim()) bgHexEl.value = val;
              const swatchBg = document.getElementById('color-swatch-bg');
              if (swatchBg) swatchBg.style.background = val;
              setFillMode('solid');
              sendMultiClassChange(selectedElement.source, {
                backgroundImage: 'none',
                backgroundColor: val
              });
            });
          }
          const btnRemoveFill = document.getElementById('btn-remove-fill');
          if (btnRemoveFill) {
            btnRemoveFill.addEventListener('click', (e) => {
              e.stopPropagation();
              if (!selectedElement) return;
              setFillMode('none');
              sendMultiClassChange(selectedElement.source, {
                backgroundImage: 'none',
                backgroundColor: 'transparent'
              });
            });
          }

          const fillModeSelect = document.getElementById('fill-mode-select');
          if (fillModeSelect) {
            fillModeSelect.addEventListener('change', (e) => {
              if (!selectedElement) return;
              const mode = e.target.value;
              setFillMode(mode);
              if (mode === 'none') {
                sendMultiClassChange(selectedElement.source, {
                  backgroundImage: 'none',
                  backgroundColor: 'transparent'
                });
              } else if (mode === 'solid') {
                const bgHexEl = document.getElementById('prop-bg-hex');
                const val = (bgHexEl ? bgHexEl.value : '#000000') || '#000000';
                sendMultiClassChange(selectedElement.source, {
                  backgroundImage: 'none',
                  backgroundColor: val
                });
              } else if (mode === 'gradient') {
                updateGradientFill();
              }
            });
          }

          // Gradient type & angle
          document.getElementById('grad-linear').addEventListener('click', () => {
            gradType = 'linear';
            setActiveBtn(['grad-linear','grad-radial'],'grad-linear');
            updateGradientFill();
          });
          document.getElementById('grad-radial').addEventListener('click', () => {
            gradType = 'radial';
            setActiveBtn(['grad-linear','grad-radial'],'grad-radial');
            updateGradientFill();
          });
          document.getElementById('prop-grad-angle').addEventListener('input', () => {
            updateGradientFill();
          });

          // Initialize color picker bindings
          // Hex text inputs — allow direct hex typing and apply on change
          [
            ['prop-color-hex',      'color-swatch-text',       'color',            false, false],
            ['prop-bg-hex',         'color-swatch-bg',          'backgroundColor',  false, false],
            ['prop-border-color',   'color-swatch-border',      'borderColor',      false, false],
            ['prop-grad-start-hex', 'color-swatch-grad-start',  null,               true,  false],
            ['prop-grad-end-hex',   'color-swatch-grad-end',    null,               true,  true],
            ['prop-page-bg-hex',    'color-swatch-page',        null,               false, false],
          ].forEach(([hexId, swatchId, styleProp, isGradient, isGradEnd]) => {
            const hexEl = document.getElementById(hexId);
            if (!hexEl) return;
            hexEl.addEventListener('change', (e) => {
              const hex = e.target.value.trim();
              if (!/^#[0-9a-fA-F]{3,6}$/.test(hex)) return;
              const swatch = document.getElementById(swatchId);
              if (swatch) swatch.style.background = hex;
              if (hexId === 'prop-page-bg-hex') {
                const fw = homePreview().parentElement;
                if (fw) fw.style.backgroundColor = hex;
                return;
              }
              if (!selectedElement) return;
              if (hexId === 'prop-border-color') { applyBorderColor(hex); return; }
              if (isGradient) {
                const startHex = isGradEnd ? document.getElementById('prop-grad-start-hex')?.value : hex;
                const endHex   = isGradEnd ? hex : document.getElementById('prop-grad-end-hex')?.value;
                const angle    = document.getElementById('prop-grad-angle')?.value || '90';
                const type     = typeof gradType !== 'undefined' ? gradType : 'linear';
                const gradVal  = type === 'linear'
                  ? 'linear-gradient(' + angle + 'deg, ' + startHex + ', ' + endHex + ')'
                  : 'radial-gradient(circle, ' + startHex + ', ' + endHex + ')';
                const gp = document.getElementById('grad-preview');
                if (gp) gp.style.background = gradVal;
                sendStylePropsChange(selectedElement.source, { backgroundImage: gradVal, backgroundColor: 'transparent' });
              } else {
                sendStylePropsChange(selectedElement.source, { [styleProp]: hex });
              }
            });
          });

          ['prop-x', 'prop-y'].forEach((id) => {
            const axis = id === 'prop-x' ? 'x' : 'y';
            const cssProp = axis === 'x' ? 'left' : 'top';
            const el = document.getElementById(id);
            if (el) {
              el.addEventListener('change', (e) => {
                if (!selectedElement || !selectedRect) return;
                const val = parseFloat(e.target.value);
                if (!Number.isFinite(val)) return;
                const curCoord = Math.round(selectedRect[axis] || 0);
                const delta = Math.round(val - curCoord);
                if (delta === 0) return;
                const curOffset = parseFloat(selectedComputedStyles && selectedComputedStyles[cssProp]) || 0;
                const nextOffset = Math.round(curOffset + delta) + 'px';
                selectedRect[axis] = Math.round(val);
                if (selectedComputedStyles) selectedComputedStyles[cssProp] = nextOffset;
                sendPositionChange(selectedElement.source, { [cssProp]: nextOffset });
              });
              el.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  el.blur();
                }
              });
            }
          });

          ['prop-w', 'prop-h'].forEach((id) => {
            const prop = id === 'prop-w' ? 'width' : 'height';
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', (e) => {
              if (!selectedElement) return;
              const val = parseFloat(e.target.value);
              if (isNaN(val)) return;
              if (isAspectLocked && selectedRect && selectedRect.width && selectedRect.height) {
                if (prop === 'width') {
                  const ratio = selectedRect.height / selectedRect.width;
                  const newHeight = Math.round(val * ratio);
                  const hInput = document.getElementById('prop-h');
                  if (hInput) hInput.value = newHeight;
                  sendStylePropsChange(selectedElement.source, { width: val + 'px', height: newHeight + 'px' });
                } else {
                  const ratio = selectedRect.width / selectedRect.height;
                  const newWidth = Math.round(val * ratio);
                  const wInput = document.getElementById('prop-w');
                  if (wInput) wInput.value = newWidth;
                  sendStylePropsChange(selectedElement.source, { width: newWidth + 'px', height: val + 'px' });
                }
              } else {
                sendStylePropsChange(selectedElement.source, { [prop]: val + 'px' });
              }
            });
          });

          const wModeEl = document.getElementById('prop-w-mode');
          if (wModeEl) {
            wModeEl.addEventListener('change', (e) => {
              if (!selectedElement) return;
              const mode = e.target.value;
              const wInput = document.getElementById('prop-w');
              if (mode === 'hug') {
                if (wInput) wInput.disabled = true;
                sendStylePropsChange(selectedElement.source, { width: 'fit-content' });
              } else if (mode === 'fill') {
                if (wInput) wInput.disabled = true;
                sendStylePropsChange(selectedElement.source, { width: '100%' });
              } else {
                if (wInput) wInput.disabled = false;
                const val = (wInput && wInput.value) || 100;
                sendStylePropsChange(selectedElement.source, { width: val + 'px' });
              }
            });
          }

          const hModeEl = document.getElementById('prop-h-mode');
          if (hModeEl) {
            hModeEl.addEventListener('change', (e) => {
              if (!selectedElement) return;
              const mode = e.target.value;
              const hInput = document.getElementById('prop-h');
              if (mode === 'hug') {
                if (hInput) hInput.disabled = true;
                sendStylePropsChange(selectedElement.source, { height: 'fit-content' });
              } else if (mode === 'fill') {
                if (hInput) hInput.disabled = true;
                sendStylePropsChange(selectedElement.source, { height: '100%' });
              } else {
                if (hInput) hInput.disabled = false;
                const val = (hInput && hInput.value) || 100;
                sendStylePropsChange(selectedElement.source, { height: val + 'px' });
              }
            });
          }

          // Opacity sync — write inline style
          document.getElementById('prop-opacity-slider').addEventListener('input', (e) => {
            document.getElementById('prop-opacity').value = e.target.value;
            if (selectedElement) sendStylePropsChange(selectedElement.source, { opacity: (e.target.value / 100).toString() });
          });
          document.getElementById('prop-opacity').addEventListener('change', (e) => {
            document.getElementById('prop-opacity-slider').value = e.target.value;
            if (selectedElement) sendStylePropsChange(selectedElement.source, { opacity: (e.target.value / 100).toString() });
          });

          // Flex direction
          const autoLayout = document.getElementById('btn-auto-layout');
          if (autoLayout) autoLayout.addEventListener('click', () => sendEdit({ type: 'multi-class', value: { display: 'flex', flexDirection: 'column' } }));
          const removeAutoLayout = document.getElementById('btn-remove-auto-layout');
          if (removeAutoLayout) removeAutoLayout.addEventListener('click', () => sendEdit({ type: 'class', property: 'display', value: 'block' }));
          const flexRow = document.getElementById('flex-row');
          if (flexRow) flexRow.addEventListener('click', () => { setActiveBtn(['flex-row','flex-col'],'flex-row'); sendEdit({type:'class',property:'flexDirection',value:'row'}); });
          const flexCol = document.getElementById('flex-col');
          if (flexCol) flexCol.addEventListener('click', () => { setActiveBtn(['flex-row','flex-col'],'flex-col'); sendEdit({type:'class',property:'flexDirection',value:'column'}); });

          // Justify content
          const jcValues = {'jc-start':'flex-start','jc-center':'center','jc-end':'flex-end','jc-between':'space-between','jc-around':'space-around'};
          Object.entries(jcValues).forEach(([id, val]) => {
            const el = document.getElementById(id);
            if (el) {
              el.addEventListener('click', () => {
                setActiveBtn(Object.keys(jcValues), id);
                sendEdit({type:'class',property:'justifyContent',value:val});
              });
            }
          });

          // Align items
          const aiValues = {'ai-start':'flex-start','ai-center':'center','ai-end':'flex-end','ai-stretch':'stretch'};
          Object.entries(aiValues).forEach(([id, val]) => {
            const el = document.getElementById(id);
            if (el) {
              el.addEventListener('click', () => {
                setActiveBtn(Object.keys(aiValues), id);
                sendEdit({type:'class',property:'alignItems',value:val});
              });
            }
          });

          // Text align
          const taValues = {'ta-left':'left','ta-center':'center','ta-right':'right','ta-justify':'justify'};
          Object.entries(taValues).forEach(([id, val]) => {
            const el = document.getElementById(id);
            if (el) {
              el.addEventListener('click', () => {
                setActiveBtn(Object.keys(taValues), id);
                sendEdit({type:'class',property:'textAlign',value:val});
              });
            }
          });

          // Text decoration
          const tdUnderline = document.getElementById('td-underline');
          if (tdUnderline) tdUnderline.addEventListener('click', (e) => { e.currentTarget.classList.toggle('active'); });
          const tdItalic = document.getElementById('td-italic');
          if (tdItalic) tdItalic.addEventListener('click', (e) => { e.currentTarget.classList.toggle('active'); });
          const tdStrike = document.getElementById('td-strike');
          if (tdStrike) tdStrike.addEventListener('click', (e) => { e.currentTarget.classList.toggle('active'); });

          ${parsePixels.toString()}
          ${formatComputedLineHeight.toString()}
          ${formatCssLength.toString()}

          // Numeric inputs — typography/spacing via class, layout (w/h) via style
          const numericClassMap = {
            'prop-font-size': 'fontSize',
            'prop-line-height': 'lineHeight',
            'prop-letter-spacing': 'letterSpacing',
            'prop-gap': 'gap',
            'prop-row-gap': 'rowGap',
            'prop-br-tl': 'borderTopLeftRadius',
            'prop-br-tr': 'borderTopRightRadius',
            'prop-br-br': 'borderBottomRightRadius',
            'prop-br-bl': 'borderBottomLeftRadius',
          };
          Object.entries(numericClassMap).forEach(([id, prop]) => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', (e) => {
              sendEdit({ type: 'class', property: prop, value: formatCssLength(e.target.value, prop === 'lineHeight') });
            });
          });

          // Text content editing
          const elTextContent = document.getElementById('prop-text-content');
          if (elTextContent) {
            elTextContent.addEventListener('input', (e) => {
              const text = e.target.value;
              const charCount = document.getElementById('prop-text-char-count');
              if (charCount) charCount.textContent = text.length + ' chars';
              sendEdit({ type: 'text', value: text });
            });
            // Enter ends the edit, as in the other fields; it must not write a line break into the source.
            // Shift+Enter still adds one.
            elTextContent.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.blur(); }
            });
          }

          // Font family
          const elFontFamily = document.getElementById('prop-font-family');
          if (elFontFamily) elFontFamily.addEventListener('change', (e) => { sendEdit({type:'class',property:'fontFamily',value:e.target.value}); });
          const elFontWeight = document.getElementById('prop-font-weight');
          if (elFontWeight) elFontWeight.addEventListener('change', (e) => { sendEdit({type:'class',property:'fontWeight',value:e.target.value}); });

          // Margin/Padding
          const spacingMap = {
            'prop-mt': 'marginTop', 'prop-mb': 'marginBottom', 'prop-ml': 'marginLeft', 'prop-mr': 'marginRight',
            'prop-pt': 'paddingTop', 'prop-pb': 'paddingBottom', 'prop-pl': 'paddingLeft', 'prop-pr': 'paddingRight',
          };
          Object.entries(spacingMap).forEach(([id, prop]) => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', (e) => {
              sendEdit({ type: 'class', property: prop, value: formatCssLength(e.target.value, false) });
            });
          });

          // Rotation
          const elRotation = document.getElementById('prop-rotation');
          if (elRotation) {
            elRotation.addEventListener('change', (e) => { sendEdit({type:'class',property:'rotate',value:(e.target.value || '0')+'deg'}); });
            elRotation.addEventListener('keydown', (e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                if (e.shiftKey) {
                  e.preventDefault();
                  const currentVal = parseFloat(e.target.value) || 0;
                  const step = 15;
                  let newVal = 0;
                  if (e.key === 'ArrowUp') {
                    newVal = Math.ceil((currentVal + 0.1) / step) * step;
                  } else {
                    newVal = Math.floor((currentVal - 0.1) / step) * step;
                  }
                  e.target.value = newVal;
                  e.target.dispatchEvent(new Event('change'));
                }
              }
            });
          }
          const elSides = document.getElementById('prop-sides');
          if (elSides) elSides.addEventListener('change', (e) => { sendEdit({ type: 'attribute', property: 'data-sides', value: String(e.target.value || '3') }); });
          const elInner = document.getElementById('prop-inner');
          if (elInner) elInner.addEventListener('change', (e) => { sendEdit({ type: 'attribute', property: 'data-inner', value: String(e.target.value || '0.4') }); });

          function strokePosition() {
            const el = document.getElementById('prop-stroke-position');
            return el ? el.value : 'inside';
          }

          function refuseCenterStroke() {
            const el = document.getElementById('prop-stroke-position');
            if (!el || el.value !== 'center') return false;
            el.value = (el.dataset && el.dataset.prev) || 'inside';
            showToast('info', 'A center stroke has no CSS equivalent.');
            return true;
          }

          function applyOutsideStroke() {
            if (!selectedElement) return;
            const widthEl = document.getElementById('prop-border-width');
            const styleEl = document.getElementById('prop-border-style');
            const colorEl = document.getElementById('prop-border-color');
            const width = widthEl && widthEl.value !== '' ? widthEl.value : '1';
            const px = formatCssLength(width, false);
            const style = styleEl && styleEl.value && styleEl.value !== 'none' ? styleEl.value : 'solid';
            const color = colorEl && colorEl.value ? colorEl.value : '#000000';
            sendMultiClassChange(selectedElement.source, { outline: px + ' ' + style + ' ' + color, borderWidth: '', borderStyle: '' });
          }

          function applyBorderColor(hex) {
            if (!selectedElement || refuseCenterStroke()) return;
            if (strokePosition() === 'outside') { applyOutsideStroke(); return; }
            sendStylePropsChange(selectedElement.source, { borderColor: hex });
          }

          const elBorderWidth = document.getElementById('prop-border-width');
          if (elBorderWidth) elBorderWidth.addEventListener('change', () => {
            if (!selectedElement || refuseCenterStroke()) return;
            if (strokePosition() === 'outside') { applyOutsideStroke(); return; }
            sendEdit({ type: 'class', property: 'borderWidth', value: formatCssLength(elBorderWidth.value, false) });
          });

          // Border style
          const elBorderStyle = document.getElementById('prop-border-style');
          if (elBorderStyle) elBorderStyle.addEventListener('change', () => {
            if (!selectedElement || refuseCenterStroke()) return;
            if (strokePosition() === 'outside') { applyOutsideStroke(); return; }
            sendEdit({ type: 'class', property: 'borderStyle', value: elBorderStyle.value });
          });

          const elStrokePosition = document.getElementById('prop-stroke-position');
          if (elStrokePosition) elStrokePosition.addEventListener('change', () => {
            if (!selectedElement || refuseCenterStroke()) return;
            if (elStrokePosition.dataset) elStrokePosition.dataset.prev = elStrokePosition.value;
            if (elStrokePosition.value === 'outside') { applyOutsideStroke(); return; }
            const width = document.getElementById('prop-border-width');
            const color = document.getElementById('prop-border-color');
            sendMultiClassChange(selectedElement.source, {
              outline: '',
              borderWidth: formatCssLength(width ? width.value : '', false),
              borderStyle: elBorderStyle ? elBorderStyle.value : 'solid',
              borderColor: color && color.value ? color.value : '#000000'
            });
          });
          // (border colour is handled by the custom popup + hex input above)

          // ─── Custom Colour Picker Popup JS ────────────────────────────────────
          // NEVER use <input type="color">.click() — that opens the OS dialog which
          // blocks Chrome's event loop and crashes the browser.
          let _cpTarget = null;
          let _cpAnchor = null;
          let _cpToken = null;
          let pendingThemeAdd = false;

          /** Degrees of a transform; getComputedStyle reports a rotation as matrix(cos, sin, …). */
          function rotationFromTransform(transform) {
            const rotate = transform.match(/rotate\\((-?[\\d.]+)deg\\)/);
            if (rotate) return parseFloat(rotate[1]);
            const matrix = transform.match(/matrix\\(([^,]+),\\s*([^,]+)/);
            return matrix ? Math.round(Math.atan2(parseFloat(matrix[2]), parseFloat(matrix[1])) * 180 / Math.PI) : 0;
          }

          function cssColorToHex(color) {
            if (!color || color === 'transparent' || color === 'initial') return '#000000';
            color = color.trim();
            if (/^#[0-9a-fA-F]{3,8}$/.test(color)) {
              if (color.length === 4) return '#'+color[1]+color[1]+color[2]+color[2]+color[3]+color[3];
              return color.substring(0, 7);
            }
            const m = color.match(/\\d+(\\.\\d+)?/g);
            if (m && m.length >= 3) {
              return '#' + [m[0],m[1],m[2]].map(n => Math.round(parseFloat(n)).toString(16).padStart(2,'0')).join('');
            }
            return '#000000';
          }

          function _applyColorToTarget(hex, tokenName) {
            if (!_cpTarget) return;
            const { swatchId, swatchEl, styleProp, hexInputId, isGradient, isGradEnd, onSelect } = _cpTarget;
            const swatch = swatchEl || (swatchId ? document.getElementById(swatchId) : null);
            if (swatch) swatch.style.background = hex;
            if (hexInputId) {
              const hexEl = document.getElementById(hexInputId);
              if (hexEl) hexEl.value = hex;
            }
            document.getElementById('color-popup-preview').style.background = hex;
            document.getElementById('color-popup-hex').value = hex;
            if (typeof onSelect === 'function') {
              onSelect(hex);
              return;
            }
            if (hexInputId === 'prop-page-bg-hex') {
              const fw = homePreview().parentElement;
              if (fw) fw.style.backgroundColor = hex;
            } else if (selectedElement) {
              if (isGradient) {
                const gv = (id) => document.getElementById(id)?.value || '';
                const startHex = isGradEnd ? gv('prop-grad-start-hex') : hex;
                const endHex   = isGradEnd ? hex : gv('prop-grad-end-hex');
                const angle    = gv('prop-grad-angle') || '90';
                const type     = typeof gradType !== 'undefined' ? gradType : 'linear';
                const gradVal  = type === 'linear'
                  ? 'linear-gradient(' + angle + 'deg, ' + startHex + ', ' + endHex + ')'
                  : 'radial-gradient(circle, ' + startHex + ', ' + endHex + ')';
                const gp = document.getElementById('grad-preview');
                if (gp) gp.style.background = gradVal;
                sendStylePropsChange(selectedElement.source, { backgroundImage: gradVal, backgroundColor: 'transparent' });
              } else {
                const picked = {};
                picked[styleProp] = tokenName || '';
                sendStylePropsChange(selectedElement.source, { [styleProp]: hex }, picked);
              }
            }
          }

          function applyAndClosePopup() {
            const hex = document.getElementById('color-popup-hex').value.trim();
            if (_cpToken && hex === _cpToken.value) {
              _applyColorToTarget(_cpToken.value, _cpToken.name);
            } else if (/^#[0-9a-fA-F]{3,8}$/.test(hex) || /^(rgba?|hsla?|oklch)\\([^)]+\\)$/i.test(hex)) {
              _applyColorToTarget(hex);
            }
            closeColorPopup();
          }

          function closeColorPopup() {
            _cpToken = null;
            document.getElementById('glide-color-popup').style.display = 'none';
          }

          function openColorPopup(anchorEl, config) {
            _cpAnchor = anchorEl;
            _cpTarget = config;
            _cpToken = null;
            const popup  = document.getElementById('glide-color-popup');
            const hexInp = document.getElementById('color-popup-hex');
            const prev   = document.getElementById('color-popup-preview');
            const swatch = config.swatchEl || (config.swatchId ? document.getElementById(config.swatchId) : null);
            const cur    = cssColorToHex(swatch ? swatch.style.background : '#000000');
            hexInp.value = cur;
            prev.style.background = cur;
            const rect = anchorEl.getBoundingClientRect();
            popup.style.display = 'block';
            const pw = popup.offsetWidth || 220;
            const ph = popup.offsetHeight || 220;
            const left = Math.max(4, Math.min(rect.left, window.innerWidth - pw - 8));
            let top = rect.bottom + 6;
            if (top + ph > window.innerHeight - 4) {
              top = Math.max(4, Math.min(rect.top - ph - 6, window.innerHeight - ph - 4));
            }
            popup.style.left = left + 'px';
            popup.style.top  = top + 'px';
            setTimeout(() => { hexInp.select(); hexInp.focus(); }, 30);
          }

          // Init popup: preset grid, input live preview, apply/close wiring
          (function initColorPopup() {
            const presets = [
              '#000000','#ffffff','#f8fafc','#94a3b8','#ef4444','#f97316',
              '#eab308','#22c55e','#3b82f6','#8b5cf6','#ec4899','#14b8a6',
              '#f59e0b','#0ea5e9','#a855f7','#f43f5e'
            ];
            const grid = document.getElementById('color-popup-presets');
            presets.forEach(c => {
              const s = document.createElement('div');
              s.style.cssText = 'width:100%;aspect-ratio:1/1;border-radius:3px;background:'+c+';cursor:pointer;border:1px solid rgba(255,255,255,0.1);box-sizing:border-box;transition:transform .1s;';
              s.title = c;
              s.addEventListener('mouseenter', () => s.style.transform = 'scale(1.15)');
              s.addEventListener('mouseleave', () => s.style.transform = '');
              s.addEventListener('click', () => {
                _cpToken = null;
                document.getElementById('color-popup-hex').value = c;
                document.getElementById('color-popup-preview').style.background = c;
                _applyColorToTarget(c);
              });
              grid.appendChild(s);
            });

            const hexInp = document.getElementById('color-popup-hex');
            hexInp.addEventListener('input', (e) => {
              _cpToken = null;
              const v = e.target.value.trim();
              if (/^#[0-9a-fA-F]{3,8}$/.test(v) || /^(rgba?|hsla?|oklch)\\([^)]+\\)$/i.test(v))
                document.getElementById('color-popup-preview').style.background = v;
            });
            hexInp.addEventListener('keydown', (e) => {
              if (e.key === 'Enter')  { e.preventDefault(); applyAndClosePopup(); }
              if (e.key === 'Escape') { e.preventDefault(); closeColorPopup(); }
            });

            document.getElementById('color-popup-apply').addEventListener('click', applyAndClosePopup);
            const themeAdd = document.getElementById('theme-add');
            if (themeAdd) themeAdd.addEventListener('click', () => {
              const name = document.getElementById('theme-add-name').value.trim();
              const value = document.getElementById('theme-add-value').value.trim();
              const kind = document.getElementById('theme-add-kind').value;
              if (!name || !value) {
                showToast('error', 'Enter a token name and value');
                return;
              }
              pendingThemeAdd = true;
              sendThemeEdit(kind, name, value);
            });

            // EyeDropper inside popup
            const dropBtn = document.getElementById('color-popup-drop');
            if (!('EyeDropper' in window)) {
              dropBtn.style.display = 'none';
            } else {
              // Detect Chromium < 151 bug
              const ua = navigator.userAgent;
              const chromeMatch = new RegExp('Chrome/(\\\\d+)').exec(ua);
              const chromeVer = chromeMatch ? parseInt(chromeMatch[1], 10) : 151;
              if (chromeVer === 150) {
                dropBtn.title = 'EyeDropper has a known Chromium 150 freeze bug — update browser to Chrome 151+';
              }
              dropBtn.addEventListener('click', async () => {
                const savedTarget = _cpTarget;
                const savedAnchor = _cpAnchor;
                const savedSelected = selectedElement;
                closeColorPopup(); // dismiss popup first so dropper can see full screen
                try {
                  const result = await new window.EyeDropper().open();
                  _cpAnchor = savedAnchor;
                  _cpTarget = savedTarget;
                  selectedElement = savedSelected;
                  _applyColorToTarget(result.sRGBHex);
                  openColorPopup(savedAnchor, savedTarget);
                } catch(e) {
                  _cpAnchor = savedAnchor;
                  _cpTarget = savedTarget;
                  selectedElement = savedSelected;
                  if (savedAnchor && savedTarget) {
                    openColorPopup(savedAnchor, savedTarget);
                  }
                }
              });
            }

            // Click outside → close
            document.addEventListener('pointerdown', (e) => {
              const popup = document.getElementById('glide-color-popup');
              if (popup && popup.style.display !== 'none' && !popup.contains(e.target)) {
                // Don't close if click was on a colour swatch (it re-opens)
                if (!e.target.classList.contains('color-swatch') && !e.target.closest('.color-swatch')) {
                  closeColorPopup();
                }
              }
            }, true);
          })();

          // Effects: one write when a field commits. Number fields listen to change, not input.
          function applyShadowsToElement() {
            if (!selectedElement) return;
            const list = document.getElementById('shadows-list');
            if (!list) return;
            const shadows = [];
            const blurs = [];
            const backs = [];
            list.querySelectorAll('.shadow-row').forEach(row => {
              const typeEl = row.querySelector('.effect-type');
              const type = typeEl ? typeEl.value : 'drop';
              if (type === 'blur' || type === 'backdrop') {
                const input = row.querySelector('.effect-blur-px');
                const px = input && input.value !== '' ? input.value : '0';
                (type === 'blur' ? blurs : backs).push('blur(' + px + 'px)');
                return;
              }
              const inputs = row.querySelectorAll('[data-effect="shadow"]');
              const num = (index, fallback) => (inputs[index] && inputs[index].value !== '' ? inputs[index].value : fallback) + 'px';
              const color = row.dataset.shadowColor || '#000000';
              const body = num(0, '0') + ' ' + num(1, '4') + ' ' + num(2, '12') + ' ' + num(3, '0') + ' ' + color;
              shadows.push(type === 'inner' ? 'inset ' + body : body);
            });
            const styles = {};
            if (shadows.length || list.dataset.hadShadow === '1') styles.boxShadow = shadows.length ? shadows.join(', ') : 'none';
            if (blurs.length || list.dataset.hadBlur === '1') styles.filter = blurs.length ? blurs.join(' ') : 'none';
            if (backs.length || list.dataset.hadBackdrop === '1') styles.backdropFilter = backs.length ? backs.join(' ') : 'none';
            list.dataset.hadShadow = shadows.length ? '1' : '';
            list.dataset.hadBlur = blurs.length ? '1' : '';
            list.dataset.hadBackdrop = backs.length ? '1' : '';
            if (Object.keys(styles).length) sendMultiClassChange(selectedElement.source, styles);
          }

          function wireEffectRow(row) {
            const typeSelect = row.querySelector('.effect-type');
            const showForType = () => {
              const blurOnly = typeSelect && (typeSelect.value === 'blur' || typeSelect.value === 'backdrop');
              row.querySelectorAll('[data-effect="shadow"]').forEach(el => { el.style.display = blurOnly ? 'none' : ''; });
              row.querySelectorAll('[data-effect="blur"]').forEach(el => { el.style.display = blurOnly ? '' : 'none'; });
            };
            showForType();
            if (typeSelect) typeSelect.addEventListener('change', () => { showForType(); applyShadowsToElement(); });
            row.querySelectorAll('input[type="number"]').forEach(inp => {
              inp.addEventListener('change', applyShadowsToElement);
            });
            const swatch = row.querySelector('.shadow-swatch');
            if (swatch) {
              swatch.addEventListener('click', (ev) => {
                ev.stopPropagation();
                openColorPopup(ev.currentTarget, {
                  swatchEl: swatch,
                  styleProp: null,
                  hexInputId: null,
                  isGradient: false,
                  isGradEnd: false,
                  onSelect: (hex) => {
                    row.dataset.shadowColor = hex;
                    swatch.style.background = hex;
                    applyShadowsToElement();
                  }
                });
              });
            }
            const deleteBtn = row.querySelector('button');
            if (deleteBtn) deleteBtn.addEventListener('click', () => { row.remove(); applyShadowsToElement(); });
          }

          function appendEffectRow(effect) {
            const list = document.getElementById('shadows-list');
            if (!list || typeof document.createElement !== 'function') return;
            const type = effect.type || 'drop';
            const row = document.createElement('div');
            row.className = 'shadow-row';
            row.dataset.shadowColor = effect.color || '#000000';
            const mark = (value) => value === type ? ' selected' : '';
            const y = effect.y != null ? effect.y : 4;
            const blur = effect.blur != null ? effect.blur : (type === 'blur' || type === 'backdrop' ? 8 : 12);
            row.innerHTML =
              '<select class="props-select effect-type" title="Effect" style="font-size:10px;width:108px;flex-shrink:0;">' +
                '<option value="drop"' + mark('drop') + '>Drop shadow</option>' +
                '<option value="inner"' + mark('inner') + '>Inner shadow</option>' +
                '<option value="blur"' + mark('blur') + '>Layer blur</option>' +
                '<option value="backdrop"' + mark('backdrop') + '>Background blur</option>' +
              '</select>' +
              '<input data-effect="shadow" type="number" class="props-input" placeholder="X" value="' + (effect.x || 0) + '" style="width:36px;" title="X offset">' +
              '<input data-effect="shadow" type="number" class="props-input" placeholder="Y" value="' + y + '" style="width:36px;" title="Y offset">' +
              '<input data-effect="shadow" type="number" class="props-input" placeholder="Blur" value="' + blur + '" style="width:40px;" title="Blur">' +
              '<input data-effect="blur" type="number" class="props-input effect-blur-px" placeholder="Blur" value="' + blur + '" style="width:52px;display:none;" title="Blur radius">' +
              '<input data-effect="shadow" type="number" class="props-input" placeholder="Spread" value="' + (effect.spread || 0) + '" style="width:44px;" title="Spread">' +
              '<div data-effect="shadow" class="color-swatch shadow-swatch" style="width:22px;height:22px;flex-shrink:0;background:' + (effect.color || '#000000') + ';cursor:pointer;"></div>' +
              '<button type="button" style="background:none;border:none;color:var(--danger);cursor:pointer;font-size:14px;" title="Delete">✕</button>';
            wireEffectRow(row);
            list.style.display = '';
            list.appendChild(row);
          }

          function computedShadowRows(value) {
            if (!value || value === 'none') return [];
            const layers = [];
            let depth = 0;
            let start = 0;
            for (let i = 0; i <= value.length; i++) {
              const ch = value[i];
              if (ch === '(') depth++;
              else if (ch === ')') depth--;
              else if ((ch === ',' || i === value.length) && depth === 0) {
                const layer = value.slice(start, i).trim();
                if (layer) layers.push(layer);
                start = i + 1;
              }
            }
            return layers.map(layer => {
              const inset = /\\binset\\b/.test(layer);
              const body = layer.replace(/\\binset\\b/g, ' ');
              const lengths = body.match(/-?[\\d.]+px/g) || [];
              const color = body.replace(/-?[\\d.]+px/g, ' ').replace(/\\s+/g, ' ').trim();
              return {
                type: inset ? 'inner' : 'drop',
                x: parseFloat(lengths[0] || '0'),
                y: parseFloat(lengths[1] || '0'),
                blur: parseFloat(lengths[2] || '0'),
                spread: parseFloat(lengths[3] || '0'),
                color: cssColorToHex(color || '#000000')
              };
            });
          }

          function renderEffects(styles) {
            const list = document.getElementById('shadows-list');
            if (!list || typeof document.createElement !== 'function') return;
            if (document.activeElement && list.contains && list.contains(document.activeElement)) return;
            const rows = computedShadowRows(styles.boxShadow);
            const takeBlur = (value, type) => {
              if (!value || value === 'none') return;
              const found = value.match(/blur\\((-?[\\d.]+)px\\)/g) || [];
              found.forEach(part => {
                const n = part.match(/(-?[\\d.]+)px/);
                rows.push({ type: type, blur: n ? parseFloat(n[1]) : 0 });
              });
            };
            takeBlur(styles.filter, 'blur');
            takeBlur(styles.backdropFilter, 'backdrop');
            list.dataset.hadShadow = styles.boxShadow && styles.boxShadow !== 'none' ? '1' : '';
            list.dataset.hadBlur = styles.filter && styles.filter !== 'none' && /blur\\(/.test(styles.filter) ? '1' : '';
            list.dataset.hadBackdrop = styles.backdropFilter && styles.backdropFilter !== 'none' && /blur\\(/.test(styles.backdropFilter) ? '1' : '';
            list.textContent = '';
            rows.forEach(row => appendEffectRow(row));
          }

          const addShadowBtn = document.getElementById('btn-add-effect');
          if (addShadowBtn) {
            addShadowBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              appendEffectRow({ type: 'drop', x: 0, y: 4, blur: 12, spread: 0, color: '#000000' });
              applyShadowsToElement();
            });
          }
          const removeShadowBtn = document.getElementById('btn-remove-effect');
          if (removeShadowBtn) {
            removeShadowBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              const shadowsList = document.getElementById('shadows-list');
              if (shadowsList && shadowsList.lastElementChild) {
                shadowsList.lastElementChild.remove();
                applyShadowsToElement();
              }
            });
          }

          // Figma-like Align Button Click Handlers
          const alignMap = {
            'align-left': { property: 'marginLeft', value: '0px' },
            'align-right': { property: 'marginRight', value: '0px' },
            'align-top': { property: 'marginTop', value: '0px' },
            'align-bottom': { property: 'marginBottom', value: '0px' },
            'align-horizontal-centers': { property: 'marginLeft', value: 'auto' },
            'align-vertical-centers': { property: 'marginTop', value: 'auto' }
          };
          Object.entries(alignMap).forEach(([id, change]) => {
            const btn = document.getElementById(id);
            if (btn) {
              btn.addEventListener('click', () => {
                if (id === 'align-horizontal-centers') {
                  sendMultiClassChange(selectedElement.source, {
                    marginLeft: 'auto',
                    marginRight: 'auto'
                  });
                } else if (id === 'align-vertical-centers') {
                  sendMultiClassChange(selectedElement.source, {
                    marginTop: 'auto',
                    marginBottom: 'auto'
                  });
                } else {
                  sendEdit({ type: 'class', property: change.property, value: change.value });
                }
              });
            }
          });

          // Figma-like Collapsible Sections (toggle content on clicking section headers)
          document.querySelectorAll('.props-section').forEach(section => {
            const title = section.querySelector('.props-section-title');
            if (title) {
              // Add a chevron element if not present
              if (!title.querySelector('[data-section-chevron], i[data-lucide="chevron-down"], svg.lucide-chevron-down')) {
                const chevron = document.createElement('i');
                chevron.setAttribute('data-lucide', 'chevron-down');
                chevron.setAttribute('data-section-chevron', '1');
                chevron.style.cssText = 'width: 10px; height: 10px; transition: transform 0.15s; margin-left: auto;';
                title.style.cssText = 'display: flex; align-items: center; justify-content: space-between; cursor: pointer; user-select: none;';
                title.appendChild(chevron);
              }

              // Set up toggle click handler
              title.addEventListener('click', (e) => {
                // Ignore clicks on embedded action controls (+ / - / mode select / buttons)
                if (e.target && e.target.closest && e.target.closest('button, select, input, [id^="btn-"]')) return;
                // Find all children siblings except the title, toggle their display
                const siblings = Array.from(section.children).filter(c => c !== title);
                const chevron = title.querySelector('[data-section-chevron], i[data-lucide="chevron-down"], svg.lucide-chevron-down');
                const isCollapsed = siblings[0] && siblings[0].style.display === 'none';

                siblings.forEach(sib => {
                  sib.style.display = isCollapsed ? '' : 'none';
                });

                if (chevron) {
                  chevron.style.transform = isCollapsed ? 'rotate(0deg)' : 'rotate(-90deg)';
                }
              });
            }
          });

          // Helper: send style change by source
          function sendStyleChange(source, property, value) {
            const scoped = scopedEdit(source, mutationScope.capture({ type: 'class', property, value }));
            if (!scoped) return;
            if (stagingModeActive) { stageEdit(scoped.source, scoped.change, source); return; }
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(scoped.source);
            if (!parsed) return;
            const targetFile = parsed.file || currentFile;
            socket.send(JSON.stringify({
              type: 'edit',
              file: targetFile,
              line: parsed.line,
              column: parsed.column,
              viewportWidth: iframeWidth.current,
              change: scoped.change
            }));
          }

          // Pending style saves by target and scope: a quick edit on another element must not cancel this one.
          const _styleTimers = new Map();
          let themeTokens = { colors: [], fonts: [], palette: [] };
          function themeRow(token, kind) {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;gap:6px;margin-bottom:4px;';
            const swatch = document.createElement('span');
            swatch.style.cssText = 'width:14px;height:14px;border-radius:3px;flex:none;border:1px solid rgba(255,255,255,0.2);';
            if (kind === 'color') swatch.style.background = token.value;
            const name = document.createElement('span');
            name.textContent = token.name;
            name.style.cssText = 'font-size:11px;width:72px;overflow:hidden;';
            const input = document.createElement('input');
            input.className = 'props-input';
            input.value = token.value;
            input.addEventListener('change', () => {
              const next = input.value.trim();
              if (next && next !== token.value) sendThemeEdit(kind, token.name, next);
            });
            row.appendChild(swatch);
            row.appendChild(name);
            row.appendChild(input);
            if (kind === 'color' && token.dark) {
              const dark = document.createElement('input');
              dark.className = 'props-input';
              dark.title = 'Dark';
              dark.value = token.dark;
              dark.addEventListener('change', () => {
                const next = dark.value.trim();
                if (next && next !== token.dark) sendThemeEdit('color', token.name, next, 'dark');
              });
              row.appendChild(dark);
            }
            return row;
          }
          function paintThemePresets() {
            const grid = document.getElementById('color-popup-theme');
            if (!grid) return;
            grid.textContent = '';
            (themeTokens.colors || []).forEach(token => {
              const s = document.createElement('div');
              s.title = token.name;
              s.style.cssText = 'width:100%;aspect-ratio:1/1;border-radius:3px;cursor:pointer;border:1px solid rgba(255,255,255,0.2);box-sizing:border-box;';
              s.style.background = token.value;
              s.addEventListener('click', () => {
                _cpToken = { name: token.name, value: token.value };
                document.getElementById('color-popup-hex').value = token.value;
                document.getElementById('color-popup-preview').style.background = token.value;
                _applyColorToTarget(token.value, token.name);
              });
              grid.appendChild(s);
            });
          }
          function renderThemePanel(panel) {
            themeTokens = panel || { colors: [], fonts: [], palette: [] };
            const colors = document.getElementById('theme-colors');
            const fonts = document.getElementById('theme-fonts');
            const palette = document.getElementById('theme-palette');
            if (!colors || !fonts || !palette) return;
            colors.textContent = '';
            fonts.textContent = '';
            palette.textContent = '';
            (themeTokens.colors || []).forEach(token => colors.appendChild(themeRow(token, 'color')));
            (themeTokens.fonts || []).forEach(token => fonts.appendChild(themeRow(token, 'font')));
            (themeTokens.palette || []).forEach(token => {
              const swatch = document.createElement('span');
              swatch.title = token.name;
              swatch.style.cssText = 'display:inline-block;width:14px;height:14px;border-radius:3px;margin:2px;border:1px solid rgba(255,255,255,0.15);';
              swatch.style.background = token.value;
              palette.appendChild(swatch);
            });
            paintThemePresets();
          }
          function sendThemeEdit(kind, name, value, mode) {
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const message = { type: 'theme', kind: kind, name: name, value: value };
            if (mode) message.mode = mode;
            socket.send(JSON.stringify(message));
          }
          function sendStylePropsChange(source, styles, tokens) {
            let captured = mutationScope.capture({ type: 'style', value: styles });
            // Auto writes Tailwind classes. A color the element already sets inline stays inline, or the class would lose to it.
            const inline = (selectedComputedStyles && selectedComputedStyles.inlineStyle) || '';
            const inlineColor = { color: /(^|;)\\s*color\\s*:/i, backgroundColor: /(^|;)\\s*background(-color)?\\s*:/i,
              borderColor: /(^|;)\\s*border(-color)?\\s*:/i };
            // A state class loses to the element's own inline value, so the edit could never show.
            if (captured.pseudoState && captured.authoringRepresentation !== 'inline' && Object.keys(styles).some(key => inlineColor[key] && inlineColor[key].test(inline))) {
              showToast('info', 'This element sets that color inline, which wins over ' + captured.pseudoState + ' styles. Remove the inline color first, or edit the normal look.');
              return;
            }
            if (!captured.authoringRepresentation && Object.keys(styles).every(key => inlineColor[key] && !inlineColor[key].test(inline))) {
              captured = { ...captured, type: 'multi-class' };
            }
            const scoped = scopedEdit(source, captured);
            if (!scoped) return;
            let change = scoped.change;
            if (tokens) change = { ...change, tokens: { ...(change.tokens || {}), ...tokens } };
            if (stagingModeActive) { stageEdit(scoped.source, change, source); return; }
            if (!socket || socket.readyState !== WebSocket.OPEN) return;

            // Apply optimistically immediately
            applyOptimisticStyle(source, styles);

            const { value, ...scope } = change;
            delete scope.tokens;
            const scopeKey = JSON.stringify(scope);
            const key = scoped.source + ' ' + scopeKey;
            const pending = _styleTimers.get(key);
            // Same element and scope: merge, so a quick second property keeps the first.
            if (pending) {
              if (pending.timer) clearTimeout(pending.timer);
              change = { ...change, value: { ...pending.change.value, ...value }, tokens: { ...(pending.change.tokens || {}), ...(tokens || {}) } };
            }
            // A save that lands while this waits moves entry.target and re-keys entry.key (applyTransactionMappings).
            const entry = { key, scopeKey, target: pending ? pending.target : scoped.source, change, deferred: false, timer: null, flush: null };
            entry.flush = () => {
              if (_styleTimers.get(entry.key) === entry) _styleTimers.delete(entry.key);
              if (!socket || socket.readyState !== WebSocket.OPEN) return;
              const parsed = parseSource(entry.target);
              if (!parsed) return;
              socket.send(JSON.stringify({
                type: 'edit',
                file: parsed.file || currentFile,
                line: parsed.line,
                column: parsed.column,
                hash: parsed.hash,
                generation: currentGeneration,
                viewportWidth: iframeWidth.current,
                change: entry.change
              }));
            };
            if (typeof activePointerGesture !== 'undefined' && activePointerGesture) {
              entry.deferred = true;
            } else {
              entry.timer = setTimeout(entry.flush, 150);
            }
            _styleTimers.set(key, entry);
          }

          function sendMultiClassChange(source, styles) {
            const scoped = scopedEdit(source, mutationScope.capture({ type: 'multi-class', value: styles }));
            if (!scoped) return;
            if (stagingModeActive) {
              stageEdit(scoped.source, scoped.change, source);
              return;
            }
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(scoped.source);
            if (!parsed) return;
            const targetFile = parsed.file || currentFile;
            socket.send(JSON.stringify({
              type: 'edit',
              file: targetFile,
              line: parsed.line,
              column: parsed.column,
              hash: parsed.hash,
              generation: currentGeneration,
              viewportWidth: iframeWidth.current,
              change: scoped.change
            }));
          }

          function sendPositionChange(source, styles, layoutPosition, fromPage) {
            const change = mutationScope.capture({ type: 'layout', value: styles,
              layoutPosition: layoutPosition || (selectedComputedStyles && selectedComputedStyles.position) || 'static' });
            if (stagingModeActive || fromPage) { stageEdit(source, change, source, fromPage); return; }
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(source);
            if (!parsed) return;
            const targetFile = parsed.file || currentFile;
            // Commit relative offsets through the revision-checked source transaction.
            socket.send(JSON.stringify({
              type: 'edit',
              file: targetFile,
              line: parsed.line,
              column: parsed.column,
              hash: parsed.hash,
              generation: currentGeneration,
              viewportWidth: iframeWidth.current,
              change
            }));
          }

          document.getElementById('btn-jump-definition')?.addEventListener('click', () => {
            const btn = document.getElementById('btn-jump-definition');
            const comp = btn?.dataset.component;
            if (comp && socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({
                type: 'resolve_component',
                file: currentFile,
                componentName: comp,
                openInEditor: true
              }));
            }
          });

          function triggerCopy() {
            if (!selectedElement || !selectedElement.source) return;
            const source = selectedElement.source;
            const token = (typeof crypto !== 'undefined' && crypto.randomUUID)
              ? crypto.randomUUID().replace(/-/g, '')
              : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
            glideClipboard = { source: source, token: token, code: '', html: '' };
            const mPaste = document.getElementById('menu-paste');
            if (mPaste) mPaste.style.opacity = '1';
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';
            showToast('info', 'Copied element');

            const parsed = parseSource(source);
            Promise.all([
              parsed ? requestElementSource(parsed) : Promise.resolve(null),
              frameAsk('outer-html', { source: source }).catch(() => null),
            ]).then(([srcReply, outerHtml]) => {
              const code = srcReply && srcReply.success && typeof srcReply.code === 'string' ? srcReply.code : source;
              const cleanHtml = typeof outerHtml === 'string' ? outerHtml : '';
              if (glideClipboard && glideClipboard.token === token) {
                glideClipboard.code = code;
                glideClipboard.html = cleanHtml;
              }
              const markedHtml = '<!--glide-clipboard:' + token + '-->' + cleanHtml;
              if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof ClipboardItem !== 'undefined') {
                const items = {
                  'text/plain': new Blob([code], { type: 'text/plain' }),
                  'text/html': new Blob([markedHtml], { type: 'text/html' }),
                };
                navigator.clipboard.write([new ClipboardItem(items)]).catch(() => {
                  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).catch(() => {});
                });
              } else if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(code).catch(() => {});
              }
            }).catch(() => {});
          }

          const PASTE_CONTAINERS = ['div', 'section', 'main', 'article', 'aside', 'header', 'footer', 'nav', 'form', 'ul', 'ol', 'li', 'figure'];
          function selectedElementTag() {
            if (selectedElement && selectedElement.tagName) return String(selectedElement.tagName).toLowerCase();
            if (selectedElement && selectedElement.source && typeof layerTree !== 'undefined' && layerTree && typeof findNodeBySource === 'function') {
              const found = findNodeBySource(layerTree, selectedElement.source);
              if (found && found.name) return String(found.name).toLowerCase();
            }
            const tagEl = document.getElementById('selected-tag');
            if (tagEl && tagEl.textContent) return tagEl.textContent.replace(/[<>]/g, '').trim().toLowerCase();
            return '';
          }
          function readBlobBase64(blob) {
            return new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const text = String(reader.result || '');
                const comma = text.indexOf(',');
                resolve(comma >= 0 ? text.slice(comma + 1) : text);
              };
              reader.onerror = () => reject(new Error('Could not read pasted file.'));
              reader.readAsDataURL(blob);
            });
          }
          function looksLikeSvgText(raw) {
            if (typeof raw !== 'string') return null;
            const cleaned = raw.replace(/^\\uFEFF/, '').replace(/^\\s*(?:<\\?xml[\\s\\S]*?\\?>\\s*|<!DOCTYPE[\\s\\S]*?>\\s*|<!--[\\s\\S]*?-->\\s*)*/i, '').trim();
            if (/^<svg[\\s>]/i.test(cleaned) && /<\\/svg>\\s*$/i.test(cleaned)) return cleaned;
            return null;
          }
          window.addEventListener('paste', async (e) => {
            const active = document.activeElement;
            if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable || (active.closest && active.closest('dialog[open]')))) return;
            const dt = e.clipboardData;
            if (!dt) return;
            const htmlData = dt.getData('text/html') || '';
            const textData = dt.getData('text/plain') || '';
            const svgData = dt.getData('image/svg+xml') || '';

            // 1. Glide's own last copy (matched by marker nonce, never plain text equality).
            if (glideClipboard && glideClipboard.token && htmlData.indexOf('<!--glide-clipboard:' + glideClipboard.token + '-->') !== -1) {
              e.preventDefault();
              triggerPaste();
              return;
            }

            let imageFile = null;
            if (dt.files && dt.files.length) {
              for (let i = 0; i < dt.files.length; i++) {
                if (/^image\\/(png|jpeg|gif|webp|avif)$/i.test(dt.files[i].type)) { imageFile = dt.files[i]; break; }
              }
            }
            if (!imageFile && dt.items && dt.items.length) {
              for (let i = 0; i < dt.items.length; i++) {
                if (dt.items[i].kind === 'file' && /^image\\/(png|jpeg|gif|webp|avif)$/i.test(dt.items[i].type)) {
                  imageFile = dt.items[i].getAsFile();
                  if (imageFile) break;
                }
              }
            }

            const svgSnippet = looksLikeSvgText(svgData) || looksLikeSvgText(textData) || looksLikeSvgText(htmlData);
            if (!imageFile && !svgSnippet && !htmlData.trim() && !textData.trim()) return;
            if (!socket || socket.readyState !== WebSocket.OPEN) return;

            e.preventDefault();
            let targetSource = selectedElement && selectedElement.source ? selectedElement.source : null;
            let placement = 'inside';
            if (targetSource) {
              const selTag = selectedElementTag();
              if (selTag && !PASTE_CONTAINERS.includes(selTag)) placement = 'after';
            } else {
              const first = await frameAsk('first-container').catch(() => null);
              targetSource = first && first.parentId ? first.parentId : null;
            }
            const parsed = targetSource ? parseSource(targetSource) : null;
            if (!parsed) {
              showToast('error', 'Select an authored JSX element to paste into.');
              return;
            }
            const targetFile = parsed.file || currentFile;
            const digest = typeof getFileDigest === 'function' ? getFileDigest(targetFile) : fileDigests.get(normalizePathSlash(targetFile));

            // 2. Image files
            if (imageFile) {
              const alt = window.prompt('Alt text for pasted image (leave blank if decorative):', '');
              if (alt === null) return;
              try {
                const dataBase64 = await readBlobBase64(imageFile);
                const ext = (imageFile.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
                const fileName = (imageFile.name && /^[A-Za-z0-9._-]+$/.test(imageFile.name))
                  ? imageFile.name
                  : ('pasted-' + Date.now() + '.' + ext);
                const res = await fetch('/__glide/upload-asset', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'X-Glide-Token': glideSessionToken },
                  body: JSON.stringify({ fileName: fileName, dataBase64: dataBase64 }),
                });
                const payload = await res.json();
                if (!res.ok || !payload.url) throw new Error(payload.error || 'Image upload failed.');
                socket.send(JSON.stringify({
                  type: 'clipboard-paste',
                  file: targetFile, line: parsed.line, column: parsed.column, hash: parsed.hash,
                  expectedDigest: digest, placement: placement,
                  kind: 'image-url', url: payload.url, alt: alt,
                }));
                showToast('info', 'Pasting image...');
              } catch (err) {
                showToast('error', 'Paste image failed: ' + (err && err.message ? err.message : String(err)));
              }
              return;
            }

            // 3. SVG text (inline when <= 4 KB, asset file when larger)
            if (svgSnippet) {
              const svgBytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(svgSnippet).length : svgSnippet.length;
              let alt = '';
              if (svgBytes > 4096) {
                const asked = window.prompt('Large SVG will be saved as an asset. Alt text (leave blank if decorative):', '');
                if (asked === null) return;
                alt = asked;
              }
              socket.send(JSON.stringify({
                type: 'clipboard-paste',
                file: targetFile, line: parsed.line, column: parsed.column, hash: parsed.hash,
                expectedDigest: digest, placement: placement,
                kind: 'svg', content: svgSnippet, alt: alt,
              }));
              showToast('info', 'Pasting SVG...');
              return;
            }

            // 4. HTML
            if (htmlData.trim()) {
              socket.send(JSON.stringify({
                type: 'clipboard-paste',
                file: targetFile, line: parsed.line, column: parsed.column, hash: parsed.hash,
                expectedDigest: digest, placement: placement,
                kind: 'html', content: htmlData,
              }));
              showToast('info', 'Pasting HTML...');
              return;
            }

            // 5. Plain text
            socket.send(JSON.stringify({
              type: 'clipboard-paste',
              file: targetFile, line: parsed.line, column: parsed.column, hash: parsed.hash,
              expectedDigest: digest, placement: placement,
              kind: 'text', content: textData,
            }));
            showToast('info', 'Pasting text...');
          });

          function triggerDuplicate() {
            const target = selectedElement || (selectedSources.length > 0 ? { source: selectedSources[0] } : null);
            if (!target || !target.source) return;
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(target.source);
            if (!parsed) return;
            duplicateTransaction = 'edit:' + crypto.randomUUID();
            socket.send(JSON.stringify({
              type: 'edit',
              transactionId: duplicateTransaction,
              file: parsed.file,
              line: parsed.line,
              column: parsed.column,
              generation: currentGeneration,
              viewportWidth: iframeWidth.current,
              change: { type: 'duplicate', source: target.source }
            }));
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';
            showToast('info', 'Duplicating element...');
          }

          function triggerDelete() {
            const target = selectedElement || (selectedSources.length > 0 ? { source: selectedSources[0] } : null);
            if (!target || !target.source) return;
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(target.source);
            if (!parsed) return;
            socket.send(JSON.stringify({
              type: 'edit',
              file: parsed.file,
              line: parsed.line,
              column: parsed.column,
              generation: currentGeneration,
              viewportWidth: iframeWidth.current,
              change: { type: 'delete', source: target.source }
            }));
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';
            showToast('info', 'Deleting element...');
          }

          function triggerPaste() {
            if (!glideClipboard || !glideClipboard.source || !selectedElement?.source) return;
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(selectedElement.source);
            if (!parsed) return;
            socket.send(JSON.stringify({
              type: 'edit',
              file: parsed.file,
              line: parsed.line,
              column: parsed.column,
              generation: currentGeneration,
              viewportWidth: iframeWidth.current,
              change: { type: 'paste', source: glideClipboard.source }
            }));
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';
            showToast('info', 'Pasting element...');
          }

          function triggerGroup() {
            if (selectedSources.length < 2) {
              alert('Select 2 or more elements to group');
              return;
            }
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(selectedSources[0]);
            if (!parsed) return;
            socket.send(JSON.stringify({
              type: 'edit',
              file: parsed.file,
              line: parsed.line,
              column: parsed.column,
              generation: currentGeneration,
              viewportWidth: iframeWidth.current,
              change: {
                type: 'group',
                sources: selectedSources
              }
            }));
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';
          }

          const RETAG_TAGS = ['div', 'section', 'header', 'footer', 'nav', 'main', 'article', 'aside', 'ul', 'ol', 'li', 'a', 'button',
            'p', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'figure', 'figcaption'];
          document.getElementById('selected-tag-picker').addEventListener('change', event => {
            const parsed = selectedElement && parseSource(selectedElement.source);
            if (!parsed || !socket || socket.readyState !== WebSocket.OPEN) return;
            socket.send(JSON.stringify({ type: 'edit', file: parsed.file, line: parsed.line, column: parsed.column,
              expectedDigest: getFileDigest(parsed.file), generation: currentGeneration,
              change: { type: 'retag', tagName: event.target.value } }));
            // Show the tag the source has until the save re-renders it; a refused change leaves it as it was.
            event.target.value = event.target.dataset.current || event.target.value;
          });

          /** Lists the app's file routes in the Pages panel; apps without file routes keep the current page. */
          function renderRoutes(routes) {
            const list = document.getElementById('pages-list');
            knownRoutes = routes;
            document.getElementById('route-options').replaceChildren(...routes.filter(route => !route.dynamic).map(route => new Option(route.path, route.path)));
            if (!routes.length) return;
            list.replaceChildren(...routes.map(route => {
              const item = document.createElement('button');
              item.type = 'button'; item.className = 'page-item';
              item.style.cssText = 'width:100%;padding:6px 14px;font-size:12px;display:flex;align-items:center;gap:6px;background:transparent;border:none;color:var(--text-primary);cursor:pointer;text-align:left;';
              item.textContent = route.path;
              item.title = route.dynamic ? route.file + ' (needs a value for its dynamic segment)' : route.file;
              item.disabled = route.dynamic;
              if (route.dynamic) item.style.opacity = '0.5';
              item.addEventListener('click', () => {
                const bar = document.getElementById('app-url');
                let next;
                // The same forms loadApp accepts: a bare port is localhost, and a relative address is on this page's origin.
                const typed = bar.value.trim(), base = /^\\d+$/.test(typed) ? 'http://localhost:' + typed : typed || window.location.origin;
                try { next = new URL(route.path, new URL(base, window.location.href)).href; } catch (_) { showToast('error', 'Glide could not open ' + route.path + ' from the address ' + typed + '.'); return; }
                bar.value = next;
                loadApp(next);
              });
              // Add the page to the canvas as an artboard of its own.
              const add = document.createElement('button');
              add.type = 'button'; add.className = 'page-add'; add.textContent = '+'; add.title = 'Add ' + route.path + ' to the canvas'; add.setAttribute('aria-label', 'Add ' + route.path + ' as an artboard');
              add.style.cssText = 'flex:none;width:24px;background:transparent;border:none;color:var(--text-secondary);cursor:pointer;font-size:14px;';
              add.addEventListener('click', () => addRouteArtboard(route.path));
              const row = document.createElement('div');
              row.style.cssText = 'display:flex;align-items:center;';
              item.style.flex = '1';
              row.append(item, add);
              return row;
            }));
            if (typeof studioShell !== 'undefined' && studioShell) {
              const urlInput = document.getElementById('app-url');
              studioShell.syncRoutes(routes, urlInput ? urlInput.value : '');
            }
          }

          const interactions = (${createInteractions.toString()})();
          let interactionInfo = null;
          let interactionIds = [];
          let interactionOverlays = [];
          // The form keeps unsaved edits while the same element is refreshed (scroll, resize).
          let interactionSource = null, interactionDirty = false;
          const INTERACTION_FIELDS = ['interaction-action', 'interaction-value', 'interaction-scroll', 'interaction-newtab', 'interaction-overlay', 'interaction-transition'];
          for (const kind of ['input', 'change']) {
            document.getElementById('section-interactions').addEventListener(kind, event => { if (INTERACTION_FIELDS.includes(event.target.id)) interactionDirty = true; });
          }
          function syncInteractionFields() {
            const action = document.getElementById('interaction-action').value;
            document.getElementById('interaction-value-row').style.display = action === 'none' || action === 'close-overlay' ? 'none' : '';
            document.getElementById('interaction-value').style.display = action === 'page' || action === 'url' ? '' : 'none';
            document.getElementById('interaction-scroll').style.display = action === 'scroll' ? '' : 'none';
            document.getElementById('interaction-overlay').style.display = action === 'open-overlay' ? '' : 'none';
            document.getElementById('interaction-show').style.display = action === 'open-overlay' ? '' : 'none';
            const hint = document.getElementById('interaction-hint');
            hint.textContent = action === 'close-overlay' ? (interactionInfo && interactionInfo.inPopover ? 'Closes #' + interactionInfo.inPopover + '.' : 'Put this button inside an overlay that has an id.')
              : action === 'open-overlay' && !interactionOverlays.length ? 'No overlays yet: give a frame an id and the popover attribute (Add attribute).' : '';
            hint.style.display = hint.textContent ? 'block' : 'none';
            document.getElementById('interaction-newtab-row').style.display = action === 'url' ? '' : 'none';
            document.getElementById('interaction-transition-row').style.display = action === 'page' ? '' : 'none';
            document.getElementById('interaction-value').placeholder = action === 'page' ? '/pricing' : 'https://example.com';
            document.getElementById('interaction-problem').style.display = 'none';
          }
          /** Shows the selected element's link, read from the page it renders. */
          function refreshInteractions() {
            const section = document.getElementById('section-interactions');
            const source = selectedElement && parseSource(selectedElement.source) ? selectedElement.source : null;
            if (!source) { section.style.display = 'none'; interactionInfo = interactionSource = null; return; }
            if (source === interactionSource && interactionDirty) return;
            // Until the new element answers, Apply has nothing to plan from.
            if (source !== interactionSource) { interactionInfo = null; section.style.display = 'none'; }
            interactionSource = source; interactionDirty = false;
            Promise.all([frameAsk('link-info', { source }), frameAsk('ids')]).then(([info, ids]) => {
              if (!selectedElement || selectedElement.source !== source) return;
              if (!info || !RETAG_TAGS.includes(info.tag)) { section.style.display = 'none'; return; }
              interactionInfo = info;
              interactionIds = (ids || []).filter(item => item.count === 1).map(item => item.id);
              interactionOverlays = (ids || []).filter(item => item.count === 1 && item.popover).map(item => item.id);
              const current = interactions.read(info);
              const options = list => list.map(id => { const option = document.createElement('option'); option.value = id; option.textContent = '#' + id; return option; });
              const scroll = document.getElementById('interaction-scroll');
              scroll.replaceChildren(...options(interactionIds));
              const overlay = document.getElementById('interaction-overlay');
              overlay.replaceChildren(...options(interactionOverlays));
              document.getElementById('interaction-action').value = current.action;
              document.getElementById('interaction-value').value = current.action === 'page' || current.action === 'url' ? current.value : '';
              if (current.action === 'scroll') scroll.value = current.value;
              if (current.action === 'open-overlay') overlay.value = current.value;
              document.getElementById('interaction-newtab').checked = !!current.newTab;
              document.getElementById('interaction-transition').value = current.transition === 'none' ? 'none' : 'dissolve';
              const matchInput = document.getElementById('interaction-match');
              if (document.activeElement !== matchInput) matchInput.value = interactions.sharedName(info.className || '', info.style || '');
              syncInteractionFields();
              renderStates();
              const motion = interactions.animation(info.className || '', info.style || '');
              interactionMotionInline = motion.inline;
              const pick = (id, value) => {
                const select = document.getElementById(id);
                // A value written elsewhere still shows, as its own option.
                if (value && ![...select.options].some(option => option.value === value)) select.append(new Option(value, value));
                select.value = value;
              };
              pick('interaction-duration', motion.duration);
              pick('interaction-easing', motion.easing);
              document.getElementById('interaction-easing').disabled = !motion.duration;
              section.style.display = 'block';
            });
          }
          const STATE_NAMES = { hover: 'Hover', active: 'Pressed', 'focus-visible': 'Focus' };
          const STATE_WHILE = { hover: 'hovered', active: 'pressed', 'focus-visible': 'focused' };
          /** States reuse the header's state picker: choosing one makes style edits apply in that state. */
          function renderStates() {
            const picker = document.getElementById('edit-pseudo-state');
            document.querySelectorAll('[data-interaction-state]').forEach(button => button.classList.toggle('active', picker.value === button.dataset.interactionState));
            const note = document.getElementById('interaction-states');
            if (document.getElementById('edit-representation').value === 'inline') {
              note.textContent = 'States are written as Tailwind classes. Set the Style format to Tailwind to use them.';
              return;
            }
            const found = interactions.states(interactionInfo ? interactionInfo.className : '');
            const summary = Object.keys(STATE_NAMES).filter(key => found[key].length).map(key => STATE_NAMES[key] + ': ' + found[key].join(' ')).join(' · ');
            note.textContent = (STATE_WHILE[picker.value] ? 'Style edits now apply while ' + STATE_WHILE[picker.value] + '. Choose it again to edit the normal look. ' : '')
              + (summary || 'No state styles yet.');
          }
          document.querySelectorAll('[data-interaction-state]').forEach(button => button.addEventListener('click', () => {
            if (document.getElementById('edit-representation').value !== 'inline') {
              const picker = document.getElementById('edit-pseudo-state');
              picker.value = picker.value === button.dataset.interactionState ? '' : button.dataset.interactionState;
              picker.dispatchEvent(new Event('change'));
            }
            renderStates();
          }));
          document.getElementById('edit-pseudo-state').addEventListener('change', renderStates);
          document.getElementById('edit-representation').addEventListener('change', renderStates);
          let interactionMotionInline = false;
          /** The transition belongs to the element's normal look, whatever state is being edited. */
          function sendAnimation() {
            const duration = document.getElementById('interaction-duration').value;
            const easing = document.getElementById('interaction-easing');
            easing.disabled = !duration;
            const value = duration
              ? { transitionProperty: 'all', transitionDuration: duration, transitionTimingFunction: easing.value }
              : { transitionProperty: '', transitionDuration: '', transitionTimingFunction: '' };
            // Auto keeps a transition the element sets inline where it is; a class would lose to it.
            const inline = interactionMotionInline && !document.getElementById('edit-representation').value;
            sendEdit(inline ? { type: 'style', authoringRepresentation: 'inline', breakpoint: '', pseudoState: '', value }
              : { type: 'multi-class', breakpoint: '', pseudoState: '', value });
          }
          document.getElementById('interaction-duration').addEventListener('change', sendAnimation);
          document.getElementById('interaction-easing').addEventListener('change', sendAnimation);
          document.getElementById('interaction-action').addEventListener('change', syncInteractionFields);
          document.getElementById('interaction-match').addEventListener('change', () => {
            const name = document.getElementById('interaction-match').value.trim();
            sendEdit({ type: 'style', breakpoint: '', pseudoState: '', value: { viewTransitionName: name } });
          });
          document.getElementById('interaction-show').addEventListener('click', () => {
            const id = document.getElementById('interaction-overlay').value;
            if (id) frameAsk('show-popover', { id }).then(shown => { if (!shown) showToast('error', 'This browser could not open #' + id + ' as an overlay.'); });
          });
          document.getElementById('interaction-apply').addEventListener('click', () => {
            const parsed = selectedElement && parseSource(selectedElement.source);
            if (!parsed || !interactionInfo || !socket || socket.readyState !== WebSocket.OPEN) return;
            const action = document.getElementById('interaction-action').value;
            const choice = { action, newTab: document.getElementById('interaction-newtab').checked,
              transition: document.getElementById('interaction-transition').value,
              value: action === 'scroll' ? document.getElementById('interaction-scroll').value
                : action === 'open-overlay' ? document.getElementById('interaction-overlay').value : document.getElementById('interaction-value').value };
            const problem = interactions.problem(choice, interactionIds, interactionOverlays, interactionInfo);
            const note = document.getElementById('interaction-problem');
            if (problem) { note.textContent = problem; note.style.display = 'block'; return; }
            // One retag carries the tag and its link attributes, so the interaction is a single exact edit.
            interactionDirty = false;
            socket.send(JSON.stringify({ type: 'edit', file: parsed.file, line: parsed.line, column: parsed.column,
              expectedDigest: getFileDigest(parsed.file), generation: currentGeneration,
              change: interactions.plan(choice, interactionInfo) }));
          });

          // ── ANIMATION LAYER (E4) ───────────────────────────────────────
          let animationReqSeq = 0;
          let animationLastReqId = null;
          let animationCurrentSource = null;
          let animationHasActive = false;
          let animationProjectFormat = 'css';
          let animationJsLocked = false;

          function syncAnimationControls() {
            const triggerEl = document.getElementById('anim-trigger');
            const controlsEl = document.getElementById('anim-controls');
            const repeatEl = document.getElementById('anim-repeat');
            const hintEl = document.getElementById('anim-hint');
            const applyBtn = document.getElementById('btn-anim-apply');
            if (!triggerEl || !controlsEl) return;
            const trigger = triggerEl.value;
            controlsEl.style.display = trigger === 'none' ? 'none' : 'block';
            if (repeatEl) {
              const infOpt = repeatEl.querySelector('option[value="infinite"]');
              if (infOpt) infOpt.disabled = trigger === 'in-view';
              if (trigger === 'in-view' && repeatEl.value === 'infinite') repeatEl.value = '1';
            }
            if (hintEl) {
              const rep = document.getElementById('edit-representation')?.value;
              const effectiveFormat = rep === 'inline' ? 'css' : animationProjectFormat;
              if (trigger === 'in-view') {
                hintEl.textContent = effectiveFormat === 'css'
                  ? 'Writes @keyframes + @supports (animation-timeline: view()) inside prefers-reduced-motion. Stays visible when unsupported.'
                  : 'Writes motion-safe:supports-[animation-timeline:view()]:animate-* + @keyframes. Stays visible when unsupported.';
              } else if (trigger !== 'none') {
                hintEl.textContent = effectiveFormat === 'css'
                  ? 'Writes @keyframes + class inside @media (prefers-reduced-motion: no-preference).'
                  : 'Writes motion-safe:animate-* and ' + (effectiveFormat === 'tailwind-v3' ? 'tailwind.config' : '@theme') + ' keyframes.';
              }
            }
            if (applyBtn) {
              applyBtn.textContent = trigger === 'none' ? 'Remove animation' : 'Apply animation';
              applyBtn.disabled = animationJsLocked || (trigger === 'none' && !animationHasActive);
            }
          }

          function handleElementAnimation(message) {
            if (!message || message.requestId !== animationLastReqId) return;
            const section = document.getElementById('section-animation');
            const jsNotice = document.getElementById('anim-js-notice');
            const customNotice = document.getElementById('anim-custom-notice');
            const formEl = document.getElementById('anim-form');
            const playBtn = document.getElementById('btn-anim-play');
            const clearBtn = document.getElementById('btn-anim-clear');
            if (!section) return;
            if (!message.success) {
              section.style.display = 'none';
              return;
            }
            animationProjectFormat = message.projectFormat || 'css';
            animationJsLocked = !!message.jsAnimation;
            animationHasActive = !!message.animation;
            if (jsNotice) {
              jsNotice.textContent = message.jsAnimation ? message.jsAnimation.reason + ' Glide leaves JS animations untouched.' : '';
              jsNotice.style.display = message.jsAnimation ? 'block' : 'none';
            }
            if (formEl) {
              formEl.style.opacity = animationJsLocked ? '0.45' : '';
              formEl.querySelectorAll('select, input, button').forEach(el => { el.disabled = animationJsLocked; });
            }
            if (customNotice) {
              customNotice.textContent = !animationJsLocked && !message.animation && message.customAnimation
                ? 'Existing CSS animation: ' + message.customAnimation + ' (apply a preset to replace it).'
                : '';
              customNotice.style.display = customNotice.textContent ? 'block' : 'none';
            }
            const triggerEl = document.getElementById('anim-trigger');
            const presetEl = document.getElementById('anim-preset');
            const durationEl = document.getElementById('anim-duration');
            const delayEl = document.getElementById('anim-delay');
            const easingEl = document.getElementById('anim-easing');
            const repeatEl = document.getElementById('anim-repeat');
            if (message.animation) {
              const anim = message.animation;
              if (triggerEl) triggerEl.value = anim.trigger || 'enter';
              if (presetEl) presetEl.value = anim.preset || 'fade';
              if (durationEl) durationEl.value = String(parseInt(anim.duration, 10) || 500);
              if (delayEl) delayEl.value = String(parseInt(anim.delay, 10) || 0);
              if (easingEl && anim.easing) {
                if (![...easingEl.options].some(opt => opt.value === anim.easing)) {
                  easingEl.append(new Option(anim.easing, anim.easing));
                }
                easingEl.value = anim.easing;
              }
              if (repeatEl && anim.repeat) {
                if (![...repeatEl.options].some(opt => opt.value === anim.repeat)) {
                  repeatEl.append(new Option(anim.repeat + 'x', anim.repeat));
                }
                repeatEl.value = anim.repeat;
              }
            } else {
              if (triggerEl) triggerEl.value = 'none';
              if (presetEl) presetEl.value = 'fade';
              if (durationEl) durationEl.value = '500';
              if (delayEl) delayEl.value = '0';
              if (easingEl) easingEl.value = 'ease-out';
              if (repeatEl) repeatEl.value = '1';
            }
            if (playBtn) playBtn.style.display = (animationHasActive || !!message.customAnimation) && !animationJsLocked ? 'inline-flex' : 'none';
            if (clearBtn) clearBtn.style.display = (animationHasActive || !!message.customAnimation) && !animationJsLocked ? 'inline-flex' : 'none';
            syncAnimationControls();
            section.style.display = 'block';
          }

          function refreshAnimationPanel() {
            const section = document.getElementById('section-animation');
            const parsed = selectedElement && parseSource(selectedElement.source);
            if (!section || !parsed || !socket || socket.readyState !== WebSocket.OPEN) {
              if (section) section.style.display = 'none';
              animationCurrentSource = null;
              return;
            }
            animationCurrentSource = selectedElement.source;
            const reqId = 'anim-' + (++animationReqSeq);
            animationLastReqId = reqId;
            socket.send(JSON.stringify({
              type: 'inspect-animation',
              requestId: reqId,
              source: selectedElement.source,
              file: parsed.file,
              line: parsed.line,
              column: parsed.column,
            }));
          }

          function replaySelectedAnimation() {
            if (!selectedElement || !selectedElement.source) return;
            const source = selectedElement.source;
            const liveFrame = document.getElementById('live-preview-iframe');
            if (!liveFrame) return;
            if (!livePreviewOpen) {
              setLivePreviewOpen(true);
              liveFrame.addEventListener('load', () => {
                if (liveFrame.contentWindow) liveFrame.contentWindow.postMessage({ type: 'glide:replay-animation', source }, '*');
              }, { once: true });
              return;
            }
            if (liveFrame.contentWindow) {
              liveFrame.contentWindow.postMessage({ type: 'glide:replay-animation', source }, '*');
            }
          }

          const animTriggerEl = document.getElementById('anim-trigger');
          if (animTriggerEl) {
            animTriggerEl.addEventListener('change', () => {
              const trigger = animTriggerEl.value;
              const durationEl = document.getElementById('anim-duration');
              const easingEl = document.getElementById('anim-easing');
              const repeatEl = document.getElementById('anim-repeat');
              if (trigger === 'loop') {
                if (durationEl && durationEl.value === '500') durationEl.value = '1500';
                if (easingEl && easingEl.value === 'ease-out') easingEl.value = 'ease-in-out';
                if (repeatEl && repeatEl.value === '1') repeatEl.value = 'infinite';
              } else if (trigger === 'enter' || trigger === 'in-view') {
                if (durationEl && durationEl.value === '1500') durationEl.value = '500';
                if (easingEl && easingEl.value === 'ease-in-out') easingEl.value = 'ease-out';
                if (repeatEl && repeatEl.value === 'infinite') repeatEl.value = '1';
              }
              syncAnimationControls();
            });
          }

          const animApplyBtn = document.getElementById('btn-anim-apply');
          if (animApplyBtn) {
            animApplyBtn.addEventListener('click', () => {
              if (animationJsLocked) return;
              const parsed = selectedElement && parseSource(selectedElement.source);
              if (!parsed || !socket || socket.readyState !== WebSocket.OPEN) return;
              const trigger = document.getElementById('anim-trigger').value;
              const rep = document.getElementById('edit-representation')?.value;
              const payload = {
                type: 'apply-animation',
                file: parsed.file,
                line: parsed.line,
                column: parsed.column,
                expectedDigest: getFileDigest(parsed.file),
                ...(rep ? { authoringRepresentation: rep } : {}),
                animation: trigger === 'none' ? null : {
                  trigger,
                  preset: document.getElementById('anim-preset').value,
                  duration: String(Math.max(10, parseInt(document.getElementById('anim-duration').value, 10) || 500)) + 'ms',
                  delay: String(Math.max(0, parseInt(document.getElementById('anim-delay').value, 10) || 0)) + 'ms',
                  easing: document.getElementById('anim-easing').value,
                  repeat: document.getElementById('anim-repeat').value,
                },
              };
              socket.send(JSON.stringify(payload));
            });
          }

          const animClearBtn = document.getElementById('btn-anim-clear');
          if (animClearBtn) {
            animClearBtn.addEventListener('click', () => {
              if (animationJsLocked) return;
              const parsed = selectedElement && parseSource(selectedElement.source);
              if (!parsed || !socket || socket.readyState !== WebSocket.OPEN) return;
              socket.send(JSON.stringify({
                type: 'apply-animation',
                file: parsed.file,
                line: parsed.line,
                column: parsed.column,
                expectedDigest: getFileDigest(parsed.file),
                animation: null,
              }));
            });
          }

          const animPlayBtn = document.getElementById('btn-anim-play');
          if (animPlayBtn) animPlayBtn.addEventListener('click', replaySelectedAnimation);
          const editRepForAnim = document.getElementById('edit-representation');
          if (editRepForAnim) editRepForAnim.addEventListener('change', syncAnimationControls);

          document.getElementById('btn-extract').addEventListener('click', () => {
            const parsed = selectedElement && parseSource(selectedElement.source);
            const name = document.getElementById('extract-name').value.trim();
            if (!parsed || !socket || socket.readyState !== WebSocket.OPEN) return;
            if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) { showToast('error', 'Name the component with a capital letter, like PricingCard.'); return; }
            // Staged edits keep the positions they were made at; extraction would move them.
            if (stagedEdits.size) { showToast('info', 'Apply or discard the staged changes first, then extract.'); return; }
            socket.send(JSON.stringify({ type: 'edit', file: parsed.file, line: parsed.line, column: parsed.column,
              expectedDigest: getFileDigest(parsed.file), generation: currentGeneration, change: { type: 'extract', name } }));
          });

          function triggerUngroup() {
            if (!selectedElement || !selectedElement.source) {
              alert('Select a group element to ungroup');
              return;
            }
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(selectedElement.source);
            if (!parsed) return;
            socket.send(JSON.stringify({
              type: 'edit',
              file: parsed.file,
              line: parsed.line,
              column: parsed.column,
              generation: currentGeneration,
              viewportWidth: iframeWidth.current,
              change: {
                type: 'ungroup',
                source: selectedElement.source
              }
            }));
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';
          }

          function triggerArrange(action) {
            const target = selectedElement || (selectedSources.length > 0 ? { source: selectedSources[0] } : null);
            if (!target || !target.source) {
              alert('Select an element to arrange');
              return;
            }
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            const parsed = parseSource(target.source);
            if (!parsed) return;
            socket.send(JSON.stringify({
              type: 'arrange',
              file: parsed.file,
              targetId: target.source,
              action: action
            }));
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';
          }

          ${fitScreenshot.toString()}
          ${exportMarkup.toString()}
          ${drawExport.toString()}

          function replyAgent(id, result) {
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            socket.send(JSON.stringify({ type: 'agent-query-result', id: id, result: result }));
          }

          async function answerAgent(message) {
            // A save while it waits moves the requested element again; the payload follows it.
            const payload = message.payload || {};
            agentWaits.add(payload);
            try { await renderSettled(); } finally { agentWaits.delete(payload); }
            if (payload.deleted) { replyAgent(message.id, { error: 'INVALID_TARGET: That element was deleted.' }); return; }
            message = { ...message, payload };
            // A page that never re-rendered a save still holds the old coordinates.
            const live = id => typeof id === 'string' && pendingStampRemaps.length ? sourceMapping.unmap(id, pendingStampRemaps, currentFile) : id;
            const names = [];
            if (typeof payload.source === 'string') names.push(payload.source);
            if (payload.sources && payload.sources.forEach) payload.sources.forEach(item => { if (typeof item === 'string' && names.indexOf(item) < 0) names.push(item); });
            try {
              if (message.query === 'requests') {
                const row = (item, found, detached) => ({
                  id: item.id, text: item.text, author: item.author, time: new Date(item.timestamp).toISOString(),
                  source: item.source || null, tag: !detached && found ? found.tag : item.tag || null,
                  className: !detached && found ? found.className : null, detached: detached
                });
                // Each inspect waits on the frame. A save during that wait replaces the record the loop captured.
                const settle = async (start, attemptsLeft) => {
                  for (let attempt = 0; attempt < attemptsLeft; attempt++) {
                    const item = canvasComments.find(entry => entry.id === start.id);
                    if (!item || item.kind !== 'request' || item.done) return null;
                    if (item.gone) return { row: row(item, null, true), source: item.source, gone: true };
                    const source = item.source;
                    const found = await frameAsk('inspect', { source: live(source) });
                    const after = canvasComments.find(entry => entry.id === start.id);
                    if (!after || after.kind !== 'request' || after.done) return null;
                    if (after.gone) return { row: row(after, null, true), source: after.source, gone: true };
                    if (after.source === source) return { row: row(after, found, !found), source: after.source, gone: false };
                  }
                  const item = canvasComments.find(entry => entry.id === start.id);
                  return item && item.kind === 'request' && !item.done ? { row: row(item, null, true), source: item.source, gone: !!item.gone } : null;
                };
                const settled = await Promise.all(commentStore.open(canvasComments).map(start => settle(start, 3)));
                // A reinspection waits on the frame too. Judge every row again after that wait, and do not reply from the earlier pass.
                const judge = entry => {
                  if (!entry) return { row: null };
                  const current = canvasComments.find(item => item.id === entry.row.id);
                  if (!current || current.kind !== 'request' || current.done) return { row: null };
                  if (current.gone) return { row: row(current, null, true) };
                  if (!entry.gone && current.source === entry.source) return { row: entry.row };
                  return { again: current };
                };
                let pending = settled;
                for (let pass = 0; pass < 3; pass++) {
                  const judged = pending.map(judge);
                  const needs = [];
                  judged.forEach((item, index) => { if (item.again) needs.push({ index: index, current: item.again }); });
                  if (!needs.length) {
                    replyAgent(message.id, { requests: judged.map(item => item.row).filter(Boolean) });
                    return;
                  }
                  const redone = await Promise.all(needs.map(item => settle(item.current, 3)));
                  needs.forEach((item, index) => { pending[item.index] = redone[index]; });
                }
                const judged = pending.map(entry => {
                  const item = judge(entry);
                  return item.again ? row(item.again, null, true) : item.row;
                });
                replyAgent(message.id, { requests: judged.filter(Boolean) });
                return;
              }
              if (message.query === 'resolve-request') {
                const payload = message.payload || {};
                canvasComments = commentStore.resolve(canvasComments, String(payload.id), typeof payload.note === 'string' ? payload.note : '', Date.now());
                saveComments();
                showToast('success', '✓ Your agent resolved a request');
                replyAgent(message.id, { resolved: payload.id });
                return;
              }
              if (message.query === 'inspect') {
                let found = null;
                for (let i = 0; i < names.length && !found; i++) found = await frameAsk('inspect', { source: live(names[i]) });
                // Reply with the saved identity, which the page will use after it re-renders.
                if (found && found.source && pendingStampRemaps.length) found.source = sourceMapping.remap(found.source, pendingStampRemaps, currentFile);
                replyAgent(message.id, found || { error: 'INVALID_TARGET: No element on the page has that source.' });
                return;
              }
              const source = typeof payload.source === 'string' ? payload.source : undefined;
              let data = null;
              if (!source) data = await frameAsk('export', { viewport: true });
              else for (let i = 0; i < names.length && !data; i++) data = await frameAsk('export', { source: live(names[i]), strict: true });
              if (!data) {
                replyAgent(message.id, { error: source ? 'INVALID_TARGET: No element on the page has that source.' : 'The preview is not loaded.' });
                return;
              }
              const drawn = await drawExport(data, message.payload && message.payload.scale, 'PNG', document);
              const comma = drawn.dataUrl.indexOf(',');
              replyAgent(message.id, { image: drawn.dataUrl.slice(comma + 1), mimeType: drawn.mime, file: source || null,
                label: data.label, width: drawn.width, height: drawn.height });
            } catch (err) {
              replyAgent(message.id, { error: err && err.message ? err.message : 'The capture failed.' });
            }
          }

          async function triggerExport(formatOverride, scaleOverride) {
            const menu = document.getElementById('glide-context-menu');
            if (menu) menu.style.display = 'none';

            const iframe = primaryPreview();
            if (!iframe || !iframe.contentWindow) {
              showToast('error', 'No app preview loaded to export');
              return;
            }

            const formatSelect = document.getElementById('export-format');
            const scaleSelect = document.getElementById('export-scale');
            const format = (formatOverride || (formatSelect ? formatSelect.value : 'PNG')).toUpperCase();
            const scaleStr = scaleOverride || (scaleSelect ? scaleSelect.value : '1x');
            const scale = parseInt(scaleStr, 10) || 1;

            if (format === 'PDF') {
              const printed = await frameAsk('print');
              if (printed) showToast('success', '\u2713 Print/PDF dialog triggered');
              else showToast('error', 'PDF export failed: the preview did not answer');
              return;
            }

            const data = await frameAsk('export', { source: selectedElement && selectedElement.source ? selectedElement.source : undefined });
            if (!data) {
              showToast('error', 'Cannot access canvas document');
              return;
            }
            const label = data.label;
            showToast('info', 'Exporting ' + label + ' as ' + format + ' (' + scale + 'x)...');

            try {
              if (format === 'SVG') {
                const blob = new Blob([exportMarkup(data, format)], { type: 'image/svg+xml;charset=utf-8' });
                downloadExportBlob(blob, 'glide-' + label + '-' + Date.now() + '.svg');
                showToast('success', '\u2713 Exported ' + label + ' as SVG');
                return;
              }
              const drawn = await drawExport(data, scale, format, document, false);
              const comma = drawn.dataUrl.indexOf(',');
              const raw = atob(drawn.dataUrl.slice(comma + 1));
              const bytes = new Uint8Array(raw.length);
              for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
              downloadExportBlob(new Blob([bytes], { type: drawn.mime }), 'glide-' + label + '-' + scale + 'x-' + Date.now() + '.' + format.toLowerCase());
              showToast('success', '\u2713 Exported ' + label + ' as ' + format + ' (' + scale + 'x)');
            } catch (err) {
              showToast('error', 'Export error: ' + err.message);
            }
          }

          function downloadExportBlob(blob, filename) {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
              URL.revokeObjectURL(a.href);
              a.remove();
            }, 100);
          }

          // ── COMMENTS STATE & FUNCTIONS ──
          let canvasComments = [];
          try { canvasComments = commentStore.load(localStorage.getItem('glide_canvas_comments')); } catch(e) {}
          let activeCommentId = null;
          // The element under a note that has not been posted yet. A save moves it with the page.
          let draftAnchor = null;

          function saveComments() {
            try {
              localStorage.setItem('glide_canvas_comments', JSON.stringify(canvasComments));
            } catch(e) {}
            renderComments();
          }

          // Notes saved before the editor moved off the page's origin are still in the page's storage: bring
          // them over once. The page can write there too, so keep only well-formed notes (rendering escapes them).
          let pageNotesAsked = false;
          function importPageNotes() {
            if (pageNotesAsked) return;
            pageNotesAsked = true;
            try { if (localStorage.getItem('glide_canvas_comments') !== null) return; } catch (e) { return; }
            frameAsk('notes').then(raw => {
              let notes = null;
              try { notes = JSON.parse(raw); } catch (e) {}
              if (!Array.isArray(notes)) return;
              notes = notes.filter(n => n && typeof n.id === 'string' && typeof n.text === 'string' && Number.isFinite(n.x) && Number.isFinite(n.y));
              if (!notes.length) return;
              canvasComments = notes.concat(canvasComments);
              saveComments();
            });
          }

          function renderComments() {
            const container = document.getElementById('comments-container');
            if (!container) return;
            // The note being typed is not in the saved list. A save re-renders the pins and must leave it on screen.
            const drafting = document.getElementById('temp-comment-pin');
            const writing = drafting && document.activeElement && drafting.contains && drafting.contains(document.activeElement) ? document.activeElement : null;
            const caret = writing && typeof writing.selectionStart === 'number' ? [writing.selectionStart, writing.selectionEnd] : null;
            if (drafting) drafting.remove();
            container.innerHTML = '';

            canvasComments.forEach((c, idx) => {
              const pin = document.createElement('div');
              pin.className = 'comment-pin' + (activeCommentId === c.id ? ' active' : '') + (c.kind === 'request' ? ' request' : '') + (c.done ? ' done' : '');
              if (c.kind === 'request' && !c.done) {
                if (c.gone) {
                  pin.classList.add('detached');
                  pin.title = 'Its element is gone';
                } else {
                  const stamp = pendingStampRemaps.length && c.source ? sourceMapping.unmap(c.source, pendingStampRemaps, currentFile) : c.source;
                  frameAsk('inspect', { source: stamp }).then(found => {
                    if (!pin.isConnected) return;
                    if (!found) { pin.classList.add('detached'); pin.title = 'Its element is gone'; }
                  });
                }
              }
              pin.style.left = c.x + 'px';
              pin.style.top = c.y + 'px';
              pin.style.pointerEvents = 'auto';

              const dot = document.createElement('div');
              dot.className = 'pin-dot';
              dot.innerHTML = '<span>' + (c.done ? '✓' : idx + 1) + '</span>';
              pin.appendChild(dot);

              if (activeCommentId === c.id) {
                const card = document.createElement('div');
                card.className = 'comment-card';
                card.onclick = (e) => e.stopPropagation();

                const timeStr = c.timestamp ? new Date(c.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
                card.innerHTML =
                  '<div class="comment-card-header">' +
                    '<span class="comment-card-author">💬 ' + (escapeHtml(c.author) || 'Author') + '</span>' +
                    '<span>' + timeStr + '</span>' +
                  '</div>' +
                  (c.kind === 'request' ? '<div class="comment-card-meta">For the agent · &lt;' + escapeHtml(c.tag || '?') + '&gt;</div>' : '') +
                  '<div class="comment-card-text">' + escapeHtml(c.text) + '</div>' +
                  (c.done ? '<div class="comment-card-meta">✓ Agent: ' + (escapeHtml(c.done.note) || 'done') + '</div>' : '') +
                  '<div class="comment-card-actions">' +
                    '<button class="comment-btn-secondary comment-resolve-btn" data-id="' + escapeHtml(c.id) + '">✓ Resolve</button>' +
                    '<button class="comment-btn-primary comment-close-btn">Close</button>' +
                  '</div>';

                card.querySelector('.comment-resolve-btn').addEventListener('click', (e) => {
                  e.stopPropagation();
                  resolveComment(c.id);
                });
                card.querySelector('.comment-close-btn').addEventListener('click', (e) => {
                  e.stopPropagation();
                  activeCommentId = null;
                  renderComments();
                });

                pin.appendChild(card);
              }

              pin.addEventListener('click', (e) => {
                e.stopPropagation();
                activeCommentId = (activeCommentId === c.id) ? null : c.id;
                renderComments();
              });

              container.appendChild(pin);
            });
            if (drafting) container.appendChild(drafting);
            if (writing) {
              writing.focus();
              if (caret && writing.setSelectionRange) writing.setSelectionRange(caret[0], caret[1]);
            }
          }

          function openNewCommentComposer(x, y, anchor) {
            const container = document.getElementById('comments-container');
            if (!container) return;
            activeCommentId = null;
            draftAnchor = anchor || null;
            renderComments();

            const existingTemp = document.getElementById('temp-comment-pin');
            if (existingTemp) existingTemp.remove();

            const tempPin = document.createElement('div');
            tempPin.id = 'temp-comment-pin';
            tempPin.className = 'comment-pin active';
            tempPin.style.left = x + 'px';
            tempPin.style.top = y + 'px';
            tempPin.style.pointerEvents = 'auto';

            const dot = document.createElement('div');
            dot.className = 'pin-dot';
            dot.innerHTML = '<span>+</span>';
            tempPin.appendChild(dot);

            const card = document.createElement('div');
            card.className = 'comment-card';
            card.onclick = (e) => e.stopPropagation();

            let savedAuthor = 'Designer';
            try {
              savedAuthor = localStorage.getItem('glide_comment_author') || 'Designer';
            } catch(e) {}

            card.innerHTML =
              '<div class="comment-card-header">' +
                '<span>New Note</span>' +
                '<input type="text" id="comment-author-input" value="' + escapeHtml(savedAuthor) + '" placeholder="Your name" style="width:110px;padding:2px 6px;font-size:10px;">' +
              '</div>' +
              '<textarea id="comment-text-input" placeholder="Type a note or feedback..." autofocus></textarea>' +
              (anchor ? '<label class="comment-request-toggle"><input type="checkbox" id="comment-request-input"> For the agent · &lt;' + escapeHtml(anchor.tag) + '&gt;</label>' : '') +
              '<div class="comment-card-actions">' +
                '<button class="comment-btn-secondary" id="comment-cancel-btn">Cancel</button>' +
                '<button class="comment-btn-primary" id="comment-post-btn">Post Note</button>' +
              '</div>';

            tempPin.appendChild(card);
            container.appendChild(tempPin);

            const textarea = card.querySelector('#comment-text-input');
            if (textarea) textarea.focus();

            card.querySelector('#comment-cancel-btn').addEventListener('click', (e) => {
              e.stopPropagation();
              draftAnchor = null;
              tempPin.remove();
              setTool('select');
            });

            const submitComment = () => {
              const text = textarea.value.trim();
              if (!text) return;
              const authorInput = card.querySelector('#comment-author-input');
              const author = (authorInput ? authorInput.value.trim() : '') || 'Designer';
              try { localStorage.setItem('glide_comment_author', author); } catch(e) {}

              const newComment = {
                id: 'c_' + Date.now(),
                x: x,
                y: y,
                author: author,
                text: text,
                timestamp: Date.now()
              };
              const placed = draftAnchor || anchor;
              if (placed && placed.source) {
                newComment.source = placed.source;
                newComment.tag = placed.tag;
                if (placed.gone) newComment.gone = true;
                if (typeof placed.reviveDigest === 'string') newComment.reviveDigest = placed.reviveDigest;
                if (typeof placed.goneDigest === 'string') newComment.goneDigest = placed.goneDigest;
                if (typeof placed.goneEntry === 'string' && placed.goneEntry) newComment.goneEntry = placed.goneEntry;
                if (typeof placed.verifiedEntry === 'string' && placed.verifiedEntry) newComment.verifiedEntry = placed.verifiedEntry;
              }
              const asRequest = card.querySelector('#comment-request-input');
              if (asRequest && asRequest.checked) newComment.kind = 'request';
              canvasComments.push(newComment);
              draftAnchor = null;
              tempPin.remove();
              saveComments();
              setTool('select');
              showToast('success', newComment.kind ? '✓ Request pinned for your agent' : '✓ Comment pinned to canvas');
            };

            card.querySelector('#comment-post-btn').addEventListener('click', (e) => {
              e.stopPropagation();
              submitComment();
            });

            textarea.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                submitComment();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                draftAnchor = null;
                tempPin.remove();
                setTool('select');
              }
            });
          }

          function resolveComment(id) {
            canvasComments = canvasComments.filter(c => c.id !== id);
            activeCommentId = null;
            saveComments();
            showToast('info', 'Comment resolved');
          }

          function escapeHtml(str) {
            if (!str) return '';
            return String(str)
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;')
              .replace(/'/g, '&#039;');
          }

          // ── FLYING REACTIONS (Figma-style) ──
          function toggleReactionSelector() {
            const bar = document.getElementById('reaction-selector-bar');
            if (!bar) return;
            const isHidden = bar.style.display === 'none' || !bar.style.display;
            bar.style.display = isHidden ? 'flex' : 'none';
            if (isHidden) {
              showToast('info', 'Choose a reaction or press 1-8');
            }
          }

          function triggerFlyingReaction(emoji, x, y) {
            const container = document.body;
            let targetX = x;
            let targetY = y;

            if (targetX === undefined || targetY === undefined) {
              if (selectedRect) {
                const rx = selectedRect.x !== undefined ? selectedRect.x : (selectedRect.left || 0);
                const ry = selectedRect.y !== undefined ? selectedRect.y : (selectedRect.top || 0);
                targetX = rx + (selectedRect.width || 0) / 2;
                targetY = ry + (selectedRect.height || 0) / 2;
              } else {
                targetX = window.innerWidth / 2;
                targetY = window.innerHeight / 2;
              }
            }

            const count = 4;
            for (let i = 0; i < count; i++) {
              setTimeout(() => {
                const el = document.createElement('div');
                el.className = 'flying-reaction';
                el.textContent = emoji;

                const driftX = (Math.random() - 0.5) * 60;
                const driftEndX = (Math.random() - 0.5) * 120;
                const rot = (Math.random() - 0.5) * 30;
                const rotEnd = (Math.random() - 0.5) * 60;

                el.style.setProperty('--drift-x', driftX + 'px');
                el.style.setProperty('--drift-end-x', driftEndX + 'px');
                el.style.setProperty('--rot', rot + 'deg');
                el.style.setProperty('--rot-end', rotEnd + 'deg');

                el.style.left = (targetX + (Math.random() - 0.5) * 30) + 'px';
                el.style.top = (targetY + (Math.random() - 0.5) * 20) + 'px';

                container.appendChild(el);
                el.addEventListener('animationend', () => el.remove());
              }, i * 70);
            }
          }

          // ═══════════════════════════════════════════════════════════════
          // INIT
          // ═══════════════════════════════════════════════════════════════
          // Load app by URL input
          document.getElementById('btn-load').addEventListener('click', () => {
            const url = document.getElementById('app-url').value.trim();
            if (url) loadApp(url);
            if (!socket || socket.readyState !== WebSocket.OPEN) {
              connectSocket();
            }
          });

          document.getElementById('app-url').addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              const url = e.target.value.trim();
              if (url) loadApp(url);
            }
          });

          leftSidebar = document.getElementById('glide-layers');
          rightSidebar = document.getElementById('glide-properties');
          btnLeft = document.getElementById('toggle-left-sidebar');
          btnRight = document.getElementById('toggle-right-sidebar');

          if (btnLeft) btnLeft.addEventListener('click', toggleLeft);
          if (btnRight) btnRight.addEventListener('click', toggleRight);

          const btnToggleCode = document.getElementById('btn-toggle-code');
          if (btnToggleCode) btnToggleCode.addEventListener('click', toggleCodePanel);
          const tabInspectorDesign = document.getElementById('tab-inspector-design');
          if (tabInspectorDesign) tabInspectorDesign.addEventListener('click', () => setInspectorTab('design'));
          const tabInspectorCode = document.getElementById('tab-inspector-code');
          if (tabInspectorCode) tabInspectorCode.addEventListener('click', () => setInspectorTab('code'));
          const tabInspectorTokens = document.getElementById('tab-inspector-tokens');
          if (tabInspectorTokens) tabInspectorTokens.addEventListener('click', () => setInspectorTab('tokens'));
          const btnCodeCopy = document.getElementById('btn-code-copy');
          if (btnCodeCopy) {
            btnCodeCopy.addEventListener('click', () => {
              if (!codePanelState || !codePanelState.snippet) return;
              if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(codePanelState.snippet)
                  .then(() => showToast('success', 'Copied element source'))
                  .catch(() => showToast('error', 'Could not access clipboard.'));
              } else {
                showToast('error', 'Clipboard API is unavailable.');
              }
            });
          }
          const btnCodeOpen = document.getElementById('btn-code-open');
          if (btnCodeOpen) {
            btnCodeOpen.addEventListener('click', () => {
              if (!codePanelState || !codePanelState.file) return;
              if (!socket || socket.readyState !== WebSocket.OPEN) {
                showToast('error', 'Not connected to Glide server.');
                return;
              }
              socket.send(JSON.stringify({
                type: 'open_component',
                file: codePanelState.file,
                line: codePanelState.line,
                column: codePanelState.column,
              }));
            });
          }

          // ── Assets Board (E5) ──
          let assetsPanelVisible = false;
          let assetsCategory = 'all';
          let assetsSearchQuery = '';
          let cachedProjectAssets = [];
          let draggedAsset = null;
          let assetListSeq = 0;

          function formatAssetBytes(size) {
            if (!size || size < 1024) return (size || 0) + ' B';
            if (size < 1024 * 1024) return (size / 1024).toFixed(1).replace(/\\.0$/, '') + ' KB';
            return (size / (1024 * 1024)).toFixed(1).replace(/\\.0$/, '') + ' MB';
          }

          function requestProjectAssets() {
            if (!socket || socket.readyState !== WebSocket.OPEN) return;
            socket.send(JSON.stringify({ type: 'list-assets', requestId: ++assetListSeq }));
          }

          function placeAssetOnTarget(asset, target) {
            if (!asset || !asset.insertable || !target || !target.source) return;
            if (!socket || socket.readyState !== WebSocket.OPEN) {
              showToast('error', 'Not connected to Glide server.');
              return;
            }
            const parsed = parseSource(target.source);
            if (!parsed) {
              showToast('error', 'Select an authored element to place this asset.');
              return;
            }
            const targetFile = parsed.file || currentFile;
            const digest = typeof getFileDigest === 'function' ? getFileDigest(targetFile) : fileDigests.get(normalizePathSlash(targetFile));
            if (target.mode === 'replace-img') {
              socket.send(JSON.stringify({
                type: 'edit',
                file: targetFile,
                line: parsed.line,
                column: parsed.column,
                hash: parsed.hash,
                expectedDigest: digest,
                change: { type: 'attribute', property: 'src', value: asset.webUrl },
              }));
              showToast('info', 'Updating image source...');
              return;
            }
            const alt = window.prompt('Alt text for image (leave blank if decorative):', '');
            if (alt === null) return;
            socket.send(JSON.stringify({
              type: 'insert-asset',
              file: targetFile,
              line: parsed.line,
              column: parsed.column,
              hash: parsed.hash,
              expectedDigest: digest,
              webUrl: asset.webUrl,
              alt: alt,
              width: asset.width,
              height: asset.height,
              placement: target.placement === 'after' ? 'after' : 'inside',
              siblingId: target.siblingId,
              position: target.position,
            }));
            showToast('info', 'Inserting image...');
          }

          async function insertAssetFromButton(asset) {
            if (!asset.insertable) return;
            const selSource = selectedElement && selectedElement.source ? selectedElement.source : null;
            const selTag = selectedElementTag();
            if (selSource && selTag === 'img') {
              placeAssetOnTarget(asset, { mode: 'replace-img', source: selSource });
              return;
            }
            let targetSource = selSource;
            let placement = 'inside';
            if (targetSource) {
              if (selTag && !PASTE_CONTAINERS.includes(selTag)) placement = 'after';
            } else {
              const first = await frameAsk('first-container').catch(() => null);
              targetSource = first && first.parentId ? first.parentId : null;
            }
            if (!targetSource) {
              showToast('error', 'Select a container on the canvas to insert this image.');
              return;
            }
            placeAssetOnTarget(asset, { mode: 'insert', source: targetSource, placement: placement });
          }

          function renderAssetsPanel(list) {
            cachedProjectAssets = Array.isArray(list) ? list : [];
            const container = document.getElementById('assets-list');
            if (!container) return;
            const query = assetsSearchQuery.trim().toLowerCase();
            const filtered = cachedProjectAssets.filter(asset => {
              if (assetsCategory === 'media') {
                if (asset.category !== 'video' && asset.category !== 'audio') return false;
              } else if (assetsCategory !== 'all' && asset.category !== assetsCategory) {
                return false;
              }
              if (query && asset.name.toLowerCase().indexOf(query) === -1 && asset.relPath.toLowerCase().indexOf(query) === -1) {
                return false;
              }
              return true;
            });

            if (filtered.length === 0) {
              const empty = document.createElement('div');
              empty.style.cssText = 'padding:20px 10px;text-align:center;color:var(--text-secondary);font-size:12px;line-height:1.5;';
              empty.textContent = cachedProjectAssets.length === 0
                ? 'No assets found in public/, static/, or src/assets/. Click Upload to add one.'
                : 'No assets match the current filter.';
              container.replaceChildren(empty);
              return;
            }

            const selIsImg = !!(selectedElement && selectedElement.source && selectedElementTag() === 'img');
            const frag = document.createDocumentFragment();
            for (let i = 0; i < filtered.length; i++) {
              const asset = filtered[i];
              const card = document.createElement('div');
              card.className = 'asset-card';
              if (asset.insertable) {
                card.setAttribute('draggable', 'true');
                card.addEventListener('dragstart', (ev) => {
                  draggedAsset = asset;
                  if (ev.dataTransfer) {
                    ev.dataTransfer.effectAllowed = 'copy';
                    ev.dataTransfer.setData('text/plain', asset.webUrl);
                  }
                  const shield = document.getElementById('asset-drop-shield');
                  if (shield) shield.style.display = 'flex';
                });
                card.addEventListener('dragend', () => {
                  draggedAsset = null;
                  const shield = document.getElementById('asset-drop-shield');
                  if (shield) shield.style.display = 'none';
                });
              }

              const thumbBox = document.createElement('div');
              thumbBox.className = 'asset-thumb-box';
              if (asset.category === 'image' || asset.category === 'icon') {
                const img = document.createElement('img');
                img.src = asset.previewUrl;
                img.alt = asset.name;
                img.loading = 'lazy';
                img.draggable = false;
                img.addEventListener('error', () => {
                  const fallback = document.createElement('span');
                  fallback.className = 'asset-thumb-badge';
                  fallback.textContent = asset.ext.replace(/^\\./, '') || asset.category;
                  thumbBox.replaceChildren(fallback);
                });
                thumbBox.appendChild(img);
              } else {
                const badge = document.createElement('span');
                badge.className = 'asset-thumb-badge';
                badge.textContent = asset.ext.replace(/^\\./, '') || asset.category;
                thumbBox.appendChild(badge);
              }
              card.appendChild(thumbBox);

              const nameEl = document.createElement('div');
              nameEl.className = 'asset-name';
              nameEl.textContent = asset.name;
              nameEl.title = asset.relPath;
              card.appendChild(nameEl);

              const subEl = document.createElement('div');
              subEl.className = 'asset-sub';
              const metaSpan = document.createElement('span');
              const dimsText = asset.width && asset.height ? (asset.width + '\u00d7' + asset.height + ' \u00b7 ') : '';
              metaSpan.textContent = dimsText + formatAssetBytes(asset.sizeBytes);
              subEl.appendChild(metaSpan);

              const usageSpan = document.createElement('span');
              const usedCount = Array.isArray(asset.usedIn) ? asset.usedIn.length : 0;
              usageSpan.className = usedCount > 0 ? 'asset-usage' : 'asset-usage unused';
              usageSpan.textContent = usedCount > 0 ? ('Used in ' + usedCount) : 'Unused';
              usageSpan.title = usedCount > 0 ? ('Referenced in:\\n' + asset.usedIn.join('\\n')) : 'No source references found';
              subEl.appendChild(usageSpan);
              card.appendChild(subEl);

              const actions = document.createElement('div');
              actions.className = 'asset-actions';
              if (asset.insertable) {
                const placeBtn = document.createElement('button');
                placeBtn.type = 'button';
                placeBtn.className = 'asset-btn';
                placeBtn.textContent = selIsImg ? 'Replace <img>' : 'Insert';
                placeBtn.addEventListener('click', () => { insertAssetFromButton(asset); });
                actions.appendChild(placeBtn);
              }
              const copyBtn = document.createElement('button');
              copyBtn.type = 'button';
              copyBtn.className = 'asset-btn';
              copyBtn.textContent = 'Copy path';
              copyBtn.addEventListener('click', () => {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                  navigator.clipboard.writeText(asset.webUrl)
                    .then(() => showToast('success', 'Copied ' + asset.webUrl))
                    .catch(() => showToast('error', 'Could not access clipboard.'));
                }
              });
              actions.appendChild(copyBtn);
              card.appendChild(actions);

              frag.appendChild(card);
            }
            container.replaceChildren(frag);
          }

          function toggleAssets(forceState) {
            assetsPanelVisible = typeof forceState === 'boolean' ? forceState : !assetsPanelVisible;
            if (assetsPanelVisible && historyPanelVisible) {
              historyPanelVisible = false;
              const historyEl = document.getElementById('glide-history');
              const historyBtn = document.getElementById('btn-toggle-history');
              if (historyEl) historyEl.style.display = 'none';
              if (historyBtn) historyBtn.classList.remove('active');
            }
            const panel = document.getElementById('glide-assets');
            const toggleBtn = document.getElementById('btn-toggle-assets');
            if (panel) panel.style.display = assetsPanelVisible ? 'flex' : 'none';
            if (toggleBtn) {
              toggleBtn.classList.toggle('active', assetsPanelVisible);
              toggleBtn.setAttribute('aria-pressed', String(assetsPanelVisible));
            }
            if (typeof studioShell !== 'undefined' && studioShell) studioShell.setRailMode(assetsPanelVisible ? 'assets' : 'layers', true);
            if (assetsPanelVisible) {
              if (leftSidebar && leftSidebar.classList.contains('collapsed')) {
                leftSidebar.classList.remove('collapsed');
                if (btnLeft) btnLeft.classList.add('active');
              }
              requestProjectAssets();
            }
          }

          const btnToggleAssets = document.getElementById('btn-toggle-assets');
          if (btnToggleAssets) btnToggleAssets.addEventListener('click', () => toggleAssets());
          const btnAssetsBack = document.getElementById('btn-assets-back');
          if (btnAssetsBack) btnAssetsBack.addEventListener('click', () => toggleAssets(false));
          const assetSearchInput = document.getElementById('asset-search-input');
          if (assetSearchInput) {
            assetSearchInput.addEventListener('input', (ev) => {
              assetsSearchQuery = String(ev.target.value || '');
              renderAssetsPanel(cachedProjectAssets);
            });
          }
          document.querySelectorAll('#assets-category-tabs .assets-cat-btn').forEach(btn => {
            btn.addEventListener('click', () => {
              assetsCategory = btn.dataset.assetCat || 'all';
              document.querySelectorAll('#assets-category-tabs .assets-cat-btn').forEach(b => b.classList.toggle('active', b === btn));
              renderAssetsPanel(cachedProjectAssets);
            });
          });
          const btnAssetUpload = document.getElementById('btn-asset-upload');
          const assetUploadInput = document.getElementById('asset-upload-input');
          if (btnAssetUpload && assetUploadInput) {
            btnAssetUpload.addEventListener('click', () => assetUploadInput.click());
            assetUploadInput.addEventListener('change', async () => {
              const files = assetUploadInput.files ? Array.from(assetUploadInput.files) : [];
              assetUploadInput.value = '';
              if (!files.length) return;
              let uploaded = 0;
              for (let i = 0; i < files.length; i++) {
                const file = files[i];
                try {
                  const dataBase64 = await readBlobBase64(file);
                  const res = await fetch('/__glide/upload-asset', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'X-Glide-Token': glideSessionToken },
                    body: JSON.stringify({ fileName: file.name, dataBase64: dataBase64 }),
                  });
                  const payload = await res.json();
                  if (!res.ok || !payload.url) throw new Error(payload.error || 'Upload failed.');
                  uploaded++;
                } catch (err) {
                  showToast('error', 'Upload failed (' + file.name + '): ' + (err && err.message ? err.message : String(err)));
                }
              }
              if (uploaded > 0) {
                showToast('success', 'Uploaded ' + uploaded + ' asset' + (uploaded === 1 ? '' : 's'));
                requestProjectAssets();
              }
            });
          }
          const assetDropShield = document.getElementById('asset-drop-shield');
          if (assetDropShield) {
            assetDropShield.addEventListener('dragover', (ev) => {
              if (!draggedAsset) return;
              ev.preventDefault();
              if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
            });
            assetDropShield.addEventListener('drop', async (ev) => {
              ev.preventDefault();
              const asset = draggedAsset;
              draggedAsset = null;
              assetDropShield.style.display = 'none';
              if (!asset || !asset.insertable) return;
              const point = framePointFromClient(ev.clientX, ev.clientY);
              if (!insideFrame(point.x, point.y)) return;
              const [hit, container] = await Promise.all([
                frameAsk('element-at', point).catch(() => null),
                frameAsk('container-at', point).catch(() => null),
              ]);
              if (hit && hit.source && String(hit.tag || '').toLowerCase() === 'img') {
                placeAssetOnTarget(asset, { mode: 'replace-img', source: hit.source });
                return;
              }
              if (container && container.parentId) {
                placeAssetOnTarget(asset, {
                  mode: 'insert',
                  source: container.parentId,
                  placement: 'inside',
                  siblingId: container.siblingId,
                  position: container.position,
                });
                return;
              }
              const first = await frameAsk('first-container').catch(() => null);
              if (first && first.parentId) {
                placeAssetOnTarget(asset, { mode: 'insert', source: first.parentId, placement: 'inside' });
              } else {
                showToast('error', 'Could not find a container at drop target.');
              }
            });
          }

          const mCopy = document.getElementById('menu-copy');
          if (mCopy) mCopy.addEventListener('click', triggerCopy);

          const mPasteItem = document.getElementById('menu-paste');
          if (mPasteItem) mPasteItem.addEventListener('click', triggerPaste);

          const mDuplicate = document.getElementById('menu-duplicate');
          if (mDuplicate) mDuplicate.addEventListener('click', triggerDuplicate);

          const mDeleteItem = document.getElementById('menu-delete');
          if (mDeleteItem) mDeleteItem.addEventListener('click', triggerDelete);

          const mExport = document.getElementById('menu-export');
          if (mExport) mExport.addEventListener('click', () => triggerExport());

          const mComment = document.getElementById('menu-comment');
          if (mComment) {
            mComment.addEventListener('click', () => {
              const menu = document.getElementById('glide-context-menu');
              if (menu) menu.style.display = 'none';
              if (selectedRect) {
                const rx = selectedRect.x !== undefined ? selectedRect.x : (selectedRect.left || 0);
                const ry = selectedRect.y !== undefined ? selectedRect.y : (selectedRect.top || 0);
                const x = Math.round(rx + (selectedRect.width || 0) / 2);
                const y = Math.round(ry);
                const tag = (document.getElementById('selected-tag').textContent || '').replace(/[<>]/g, '');
                openNewCommentComposer(x, y, selectedElement ? { source: selectedElement.source, tag } : null);
              } else {
                setTool('comment');
              }
            });
          }

          // Blocker interactions
          const blockerEl = document.getElementById('iframe-blocker');
          if (blockerEl) {
            blockerEl.addEventListener('click', (e) => {
              if (currentTool === 'comment') {
                e.preventDefault();
                e.stopPropagation();
                const fw = document.getElementById('frame-wrapper');
                if (!fw) return;
                const rect = fw.getBoundingClientRect();
                const x = Math.round((e.clientX - rect.left) / zoomLevel);
                const y = Math.round((e.clientY - rect.top) / zoomLevel);
                const point = framePointFromClient(e.clientX, e.clientY);
                (insideFrame(point.x, point.y) ? frameAsk('element-at', point) : Promise.resolve(null)).then(hit => {
                  // Store the saved identity: the page may still show stamps from before a save.
                  const source = hit && hit.source && pendingStampRemaps.length ? sourceMapping.remap(hit.source, pendingStampRemaps, currentFile) : hit && hit.source;
                  openNewCommentComposer(x, y, source ? { source, tag: hit.tag } : null);
                });
              }
            });
          }

          // Dismiss active comment card on outside click
          document.addEventListener('click', (e) => {
            if (!e.target.closest('.comment-pin')) {
              if (activeCommentId) {
                activeCommentId = null;
                renderComments();
              }
            }
          });

          // Initial render of saved comments
          renderComments();

          // Reaction selector button listeners
          document.querySelectorAll('.reaction-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const emoji = btn.getAttribute('data-emoji') || '🎉';
              triggerFlyingReaction(emoji);
            });
          });

          // Dismiss reaction selector on outside click
          document.addEventListener('click', (e) => {
            if (!e.target.closest('#reaction-selector-bar') && !e.target.closest('#tool-reaction')) {
              const bar = document.getElementById('reaction-selector-bar');
              if (bar) bar.style.display = 'none';
            }
          });

          const mGroup = document.getElementById('menu-group');
          if (mGroup) mGroup.addEventListener('click', triggerGroup);

          const mUngroup = document.getElementById('menu-ungroup');
          if (mUngroup) mUngroup.addEventListener('click', triggerUngroup);

          const mFront = document.getElementById('menu-front');
          if (mFront) mFront.addEventListener('click', () => triggerArrange('front'));

          const mBack = document.getElementById('menu-back');
          if (mBack) mBack.addEventListener('click', () => triggerArrange('back'));

          const mForward = document.getElementById('menu-forward');
          if (mForward) mForward.addEventListener('click', () => triggerArrange('forward'));

          const mBackward = document.getElementById('menu-backward');
          if (mBackward) mBackward.addEventListener('click', () => triggerArrange('backward'));

          // Grid overlay toggle
          const btnToggleGrid = document.getElementById('btn-toggle-grid');
          if (btnToggleGrid) {
            btnToggleGrid.addEventListener('click', () => {
              gridVisible = !gridVisible;
              btnToggleGrid.classList.toggle('active', gridVisible);
              document.getElementById('grid-overlay').style.display = gridVisible ? 'block' : 'none';
            });
          }

          // Guides toggle
          const btnToggleGuides = document.getElementById('btn-toggle-guides');
          if (btnToggleGuides) {
            btnToggleGuides.addEventListener('click', () => {
              guidesVisible = !guidesVisible;
              btnToggleGuides.classList.toggle('active', guidesVisible);
              drawRulers();
              drawOverlay();
            });
          }

          // Branching modal click handlers
          const btnBranching = document.getElementById('btn-branching');
          if (btnBranching) {
            btnBranching.addEventListener('click', () => {
              if (!activeBranch) {
                // Show create branch modal
                document.getElementById('branch-name-input').value = 'glide/visual-edit-' + new Date().toISOString().slice(0, 10) + '-' + Math.floor(Math.random() * 1000);
                document.getElementById('branching-modal').style.display = 'flex';
              } else {
                // Show finalize branch modal
                document.getElementById('active-branch-label').textContent = activeBranch;
                document.getElementById('commit-msg-input').value = 'Visual style updates';
                document.getElementById('finalize-modal').style.display = 'flex';
              }
            });
          }

          document.getElementById('btn-modal-cancel').addEventListener('click', () => {
            document.getElementById('branching-modal').style.display = 'none';
          });

          document.getElementById('btn-modal-confirm').addEventListener('click', () => {
            const branchName = document.getElementById('branch-name-input').value.trim();
            if (branchName) {
              if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: 'git-branch-create', branchName }));
                showToast('info', 'Creating git branch ' + branchName + '...');
              }
            }
            document.getElementById('branching-modal').style.display = 'none';
          });

          document.getElementById('btn-finalize-cancel').addEventListener('click', () => {
            document.getElementById('finalize-modal').style.display = 'none';
          });

          document.getElementById('btn-finalize-confirm').addEventListener('click', () => {
            const commitMessage = document.getElementById('commit-msg-input').value.trim();
            if (commitMessage) {
              if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ type: 'git-branch-finalize', commitMessage }));
                showToast('info', 'Finalizing git branch and committing...');
              }
            }
            document.getElementById('finalize-modal').style.display = 'none';
          });

          document.getElementById('btn-publish-close').addEventListener('click', () => {
            document.getElementById('publish-modal').style.display = 'none';
          });
          document.getElementById('btn-publish').addEventListener('click', () => {
            const publishBtn = document.getElementById('btn-publish');
            if (publishBtn && publishBtn.disabled) return;
            if (socket && socket.readyState === WebSocket.OPEN) {
              if (publishBtn) { publishBtn.disabled = true; publishBtn.textContent = 'Pushing…'; }
              const link = document.getElementById('publish-link');
              if (link) { link.style.display = 'none'; link.style.color = ''; link.textContent = ''; }
              socket.send(JSON.stringify({ type: 'git-branch-publish' }));
              showToast('info', 'Pushing branch...');
            }
          });

          // Rulers pointerdown drag to create guide lines
          document.getElementById('glide-ruler-h').addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const ruler = document.getElementById('glide-ruler-h');
            try { ruler.setPointerCapture(e.pointerId); } catch (err) {}
            const iframe = primaryPreview();
            if (iframe) {
              const point = framePointFromClient(e.clientX, e.clientY);
              const pageY = Math.round(point.y / 8) * 8;

              guides.push({ axis: 'y', position: pageY });
              draggingGuide = { index: guides.length - 1, axis: 'y' };
              drawOverlay();
              syncUserGuidesToIframe();
            }
          });

          document.getElementById('glide-ruler-v').addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const ruler = document.getElementById('glide-ruler-v');
            try { ruler.setPointerCapture(e.pointerId); } catch (err) {}
            const iframe = primaryPreview();
            if (iframe) {
              const point = framePointFromClient(e.clientX, e.clientY);
              const pageX = Math.round(point.x / 8) * 8;

              guides.push({ axis: 'x', position: pageX });
              draggingGuide = { index: guides.length - 1, axis: 'x' };
              drawOverlay();
              syncUserGuidesToIframe();
            }
          });

          let agentBadgeTimer = null;
          /** Shows that a coding agent is working through Glide: its latest tool, and the element it named. */
          function showAgentActivity(tool, source) {
            let badge = document.getElementById('agent-badge');
            if (!badge) {
              badge = document.createElement('div');
              badge.id = 'agent-badge';
              badge.setAttribute('role', 'status');
              badge.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;padding:6px 10px;border-radius:999px;'
                + 'background:#0f172a;color:#e2e8f0;border:1px solid #38bdf8;font:12px system-ui,sans-serif;pointer-events:none;';
              document.body.appendChild(badge);
            }
            badge.textContent = 'Agent · ' + String(tool || '').replace(/_/g, ' ') + (source ? ' · ' + source : '');
            badge.hidden = false;
            clearTimeout(agentBadgeTimer);
            // MCP over HTTP has no session end, so a quiet agent counts as done.
            agentBadgeTimer = setTimeout(() => { badge.hidden = true; }, 15000);
          }

          function showToast(type, text) {
            const container = document.getElementById('toast-container');
            if (!container || !text) return;

            // Deduplicate active toasts with identical text
            const activeToasts = container.querySelectorAll('.toast');
            for (let i = 0; i < activeToasts.length; i++) {
              if (activeToasts[i].textContent && activeToasts[i].textContent.includes(text)) {
                return;
              }
            }

            const toast = document.createElement('div');
            toast.className = 'toast ' + type;

            let icon = '💡';
            if (type === 'success') icon = '✓';
            if (type === 'error') icon = '❌';
            if (type === 'info') icon = '⚡';

            let undoHTML = '';
            if (type === 'success' && text.includes('updated')) {
              undoHTML = '<span class="toast-undo" onclick="triggerUndo()">Undo</span>';
            }

            // Messages carry page ids, file names and server errors, so they are text, never markup.
            toast.innerHTML = '<span>' + icon + '</span><span style="flex:1;"></span>' + undoHTML;
            toast.children[1].textContent = text;
            container.appendChild(toast);

            setTimeout(() => {
              toast.style.animation = 'slideUp 0.2s ease-in reverse';
              setTimeout(() => toast.remove(), 200);
            }, 3000);
          }

          let _lastSaveFlash = 0;
          function showSaveFlash() {
            const now = Date.now();
            // Throttle: no more than one flash per 800ms
            if (now - _lastSaveFlash < 800) return;
            _lastSaveFlash = now;
            const el = document.createElement('div');
            el.className = 'glide-save-flash';
            el.textContent = 'SAVED';
            document.body.appendChild(el);
            el.addEventListener('animationend', () => el.remove());
          }

          window.triggerUndo = function() {
            if (socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ type: 'undo' }));
              showToast('info', 'Undoing last change...');
            }
          };

          document.getElementById('btn-search-layers').addEventListener('click', () => {
            const container = document.getElementById('search-container');
            const input = document.getElementById('layer-search-input');
            if (container) container.style.display = 'block';
            if (input) input.focus();
          });

          document.getElementById('layer-search-input').addEventListener('input', () => {
            renderLayersTree(layerTree);
          });

          document.getElementById('layer-search-input').addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
              const input = document.getElementById('layer-search-input');
              if (input) {
                input.value = '';
                input.blur();
              }
              renderLayersTree(layerTree);
            }
          });

          document.getElementById('btn-toggle-history').addEventListener('click', () => {
            toggleHistory();
          });

          document.getElementById('btn-history-back').addEventListener('click', () => {
            toggleHistory();
          });

          // Visibility Toggle
          const visibilityToggle = document.getElementById('btn-visibility-toggle');
          if (visibilityToggle) {
            visibilityToggle.addEventListener('click', () => {
              if (!selectedElement || !selectedComputedStyles) return;
              const isHidden = selectedComputedStyles.display === 'none';
              const icon = document.getElementById('icon-visibility');
              if (icon && typeof pixelIcons !== 'undefined' && pixelIcons && pixelIcons.setIcon) {
                pixelIcons.setIcon(icon, isHidden ? 'eye' : 'eye-off');
              }
              // Showing removes the hiding, so the element keeps its own display (a flex frame stays flex).
              sendStylePropsChange(selectedElement.source, { display: isHidden ? '' : 'none' });
            });
          }

          // Aspect ratio Lock
          const btnLockAspect = document.getElementById('btn-lock-aspect');
          if (btnLockAspect) {
            btnLockAspect.addEventListener('click', () => {
              isAspectLocked = !isAspectLocked;
              btnLockAspect.classList.toggle('active', isAspectLocked);
              btnLockAspect.style.color = isAspectLocked ? 'var(--accent-color)' : '#b3b3b3';
            });
          }

          // Flip Horizontal / Vertical
          const btnFlipH = document.getElementById('btn-flip-h');
          if (btnFlipH) {
            btnFlipH.addEventListener('click', () => {
              if (!selectedElement) return;
              isFlippedH = !isFlippedH;
              btnFlipH.classList.toggle('active', isFlippedH);
              const rotation = document.getElementById('prop-rotation').value || 0;
              const transformVal = 'rotate(' + rotation + 'deg) scaleX(' + (isFlippedH ? -1 : 1) + ') scaleY(' + (isFlippedV ? -1 : 1) + ')';
              sendEdit({ type: 'class', property: 'transform', value: transformVal });
            });
          }
          const btnFlipV = document.getElementById('btn-flip-v');
          if (btnFlipV) {
            btnFlipV.addEventListener('click', () => {
              if (!selectedElement) return;
              isFlippedV = !isFlippedV;
              btnFlipV.classList.toggle('active', isFlippedV);
              const rotation = document.getElementById('prop-rotation').value || 0;
              const transformVal = 'rotate(' + rotation + 'deg) scaleX(' + (isFlippedH ? -1 : 1) + ') scaleY(' + (isFlippedV ? -1 : 1) + ')';
              sendEdit({ type: 'class', property: 'transform', value: transformVal });
            });
          }

          // ═══════════════════════════════════════════════════════════════
          // PAGE-LEVEL PROPERTIES LISTENERS (FIGMA COPY)
          // ═══════════════════════════════════════════════════════════════
          // Figma Standard Frame Resolutions Dropdown & Custom Size Logic
          const viewportPresets = [
            {
              category: 'Phone',
              items: [
                { id: 'iphone-16', name: 'iPhone 16', width: 393, height: 852 },
                { id: 'iphone-16-pro', name: 'iPhone 16 Pro', width: 402, height: 874 },
                { id: 'iphone-16-pro-max', name: 'iPhone 16 Pro Max', width: 440, height: 956 },
                { id: 'iphone-16-plus', name: 'iPhone 16 Plus', width: 430, height: 932 },
                { id: 'iphone-14-15-pro', name: 'iPhone 14 & 15 Pro', width: 393, height: 852 },
                { id: 'iphone-14-15-pro-max', name: 'iPhone 14 & 15 Pro Max', width: 430, height: 932 },
                { id: 'iphone-13-14', name: 'iPhone 13 & 14', width: 390, height: 844 },
                { id: 'iphone-14-plus', name: 'iPhone 14 Plus', width: 428, height: 926 },
                { id: 'iphone-13-mini', name: 'iPhone 13 mini', width: 375, height: 812 },
                { id: 'iphone-se', name: 'iPhone SE', width: 320, height: 568 },
                { id: 'iphone-se-3', name: 'iPhone SE (3rd gen)', width: 375, height: 667 },
                { id: 'android-compact', name: 'Android Compact', width: 412, height: 917 },
                { id: 'android-medium', name: 'Android Medium', width: 700, height: 840 },
                { id: 'android-small', name: 'Android Small', width: 360, height: 640 },
                { id: 'android-large', name: 'Android Large', width: 360, height: 800 }
              ]
            },
            {
              category: 'Tablet',
              items: [
                { id: 'surface-pro-8', name: 'Surface Pro 8', width: 1440, height: 960 },
                { id: 'ipad-mini-8-3', name: 'iPad mini 8.3"', width: 744, height: 1133 },
                { id: 'ipad', name: 'iPad', width: 768, height: 1024 },
                { id: 'ipad-pro-11', name: 'iPad Pro 11"', width: 834, height: 1194 },
                { id: 'ipad-pro-12-9', name: 'iPad Pro 12.9"', width: 1024, height: 1366 },
                { id: 'android-expanded', name: 'Android Expanded', width: 1280, height: 800 }
              ]
            },
            {
              category: 'Desktop',
              items: [
                { id: 'macbook-air', name: 'MacBook Air', width: 1280, height: 832 },
                { id: 'macbook-pro-14', name: 'MacBook Pro 14"', width: 1512, height: 982 },
                { id: 'macbook-pro-16', name: 'MacBook Pro 16"', width: 1728, height: 1117 },
                { id: 'desktop', name: 'Desktop', width: 1440, height: 1024 },
                { id: 'wireframe', name: 'Wireframe', width: 1440, height: 1024 },
                { id: 'tv', name: 'TV', width: 1280, height: 720 },
                { id: 'full-hd', name: 'Full HD (1080p)', width: 1920, height: 1080 },
                { id: 'qhd', name: 'QHD (1440p)', width: 2560, height: 1440 },
                { id: '4k-uhd', name: '4K UHD', width: 3840, height: 2160 }
              ]
            },
            {
              category: 'Presentation',
              items: [
                { id: 'slide-16-9', name: 'Slide 16:9', width: 1920, height: 1080 },
                { id: 'slide-4-3', name: 'Slide 4:3', width: 1024, height: 768 }
              ]
            },
            {
              category: 'Watch',
              items: [
                { id: 'watch-s10-42', name: 'Apple Watch Series 10 42mm', width: 187, height: 223 },
                { id: 'watch-s10-46', name: 'Apple Watch Series 10 46mm', width: 208, height: 248 },
                { id: 'watch-ultra-2', name: 'Apple Watch Ultra 2', width: 205, height: 251 },
                { id: 'watch-41', name: 'Apple Watch 41mm', width: 176, height: 215 },
                { id: 'watch-45', name: 'Apple Watch 45mm', width: 198, height: 242 }
              ]
            },
            {
              category: 'Paper',
              items: [
                { id: 'paper-a4', name: 'A4', width: 595, height: 842 },
                { id: 'paper-a5', name: 'A5', width: 420, height: 595 },
                { id: 'paper-a6', name: 'A6', width: 297, height: 420 },
                { id: 'paper-letter', name: 'Letter', width: 612, height: 792 },
                { id: 'paper-tabloid', name: 'Tabloid', width: 792, height: 1224 }
              ]
            },
            {
              category: 'Social Media',
              items: [
                { id: 'twitter-post', name: 'X / Twitter Post', width: 1200, height: 675 },
                { id: 'twitter-header', name: 'X / Twitter Header', width: 1500, height: 500 },
                { id: 'facebook-post', name: 'Facebook Post', width: 1200, height: 630 },
                { id: 'facebook-cover', name: 'Facebook Cover', width: 820, height: 312 },
                { id: 'instagram-post', name: 'Instagram Post', width: 1080, height: 1080 },
                { id: 'instagram-story', name: 'Instagram Story', width: 1080, height: 1920 },
                { id: 'dribbble-shot', name: 'Dribbble Shot', width: 400, height: 300 },
                { id: 'dribbble-shot-hd', name: 'Dribbble Shot HD', width: 800, height: 600 },
                { id: 'linkedin-cover', name: 'LinkedIn Cover', width: 1584, height: 396 },
                { id: 'youtube-thumb', name: 'YouTube Thumbnail', width: 1280, height: 720 }
              ]
            },
            {
              category: 'Figma Community',
              items: [
                { id: 'plugin-icon', name: 'Plugin Icon', width: 128, height: 128 },
                { id: 'profile-banner', name: 'Profile Banner', width: 1680, height: 240 },
                { id: 'plugin-file-cover', name: 'Plugin File Cover', width: 1920, height: 960 }
              ]
            }
          ];

          const vpWidthInput = document.getElementById('viewport-width-input');
          const vpHeightInput = document.getElementById('viewport-height-input');
          const vpSearchInput = document.getElementById('viewport-preset-search');
          const vpSwapBtn = document.getElementById('btn-viewport-swap');
          const viewportTrigger = document.getElementById('viewport-dropdown-trigger');
          const viewportMenu = document.getElementById('viewport-dropdown-menu');
          let activeViewportPresetId = null;

          function getCurrentViewportHeight() {
            const frame = homePreview();
            const styledH = frame ? parseInt(frame.style.height, 10) : NaN;
            if (Number.isFinite(styledH) && styledH >= 100) return styledH;
            const inputH = vpHeightInput ? parseInt(vpHeightInput.value, 10) : NaN;
            if (Number.isFinite(inputH) && inputH >= 100) return inputH;
            return ${config.defaultViewport.height};
          }

          function findMatchingPreset(w, h) {
            if (activeViewportPresetId) {
              for (let i = 0; i < viewportPresets.length; i++) {
                const items = viewportPresets[i].items;
                for (let j = 0; j < items.length; j++) {
                  if (items[j].id === activeViewportPresetId && items[j].width === w && items[j].height === h) {
                    return items[j];
                  }
                }
              }
            }
            for (let i = 0; i < viewportPresets.length; i++) {
              const items = viewportPresets[i].items;
              for (let j = 0; j < items.length; j++) {
                if (items[j].width === w && items[j].height === h) {
                  return items[j];
                }
              }
            }
            return null;
          }

          function syncViewportTriggerLabel(w, h) {
            const wNum = Math.round(Number(w) || iframeWidth.current || ${config.defaultViewport.width});
            const hNum = Math.round(Number(h) || getCurrentViewportHeight());
            const matched = findMatchingPreset(wNum, hNum);
            const triggerText = document.getElementById('viewport-trigger-text');
            const label = matched ? matched.name : (wNum + ' \u00d7 ' + hNum);
            if (triggerText) triggerText.textContent = label;
            if (viewportTrigger) {
              viewportTrigger.title = (matched ? matched.name + ' (' + wNum + ' \u00d7 ' + hNum + ')' : 'Custom ' + wNum + ' \u00d7 ' + hNum) + ' \u2014 Figma Frame Resolutions';
            }
          }

          function closeViewportMenu() {
            if (viewportMenu) viewportMenu.style.display = 'none';
            if (viewportTrigger) viewportTrigger.setAttribute('aria-expanded', 'false');
          }

          function buildViewportDropdown(query) {
            const list = document.getElementById('viewport-preset-list');
            if (!list) return;
            list.innerHTML = '';

            const q = String(query || '').trim().toLowerCase();
            const curW = Math.round(Number(iframeWidth.current) || ${config.defaultViewport.width});
            const curH = getCurrentViewportHeight();
            let renderedCount = 0;

            viewportPresets.forEach(group => {
              const catMatch = !q || group.category.toLowerCase().indexOf(q) !== -1;
              const matchedItems = catMatch
                ? group.items
                : group.items.filter(item => {
                    const hay = (
                      item.name + ' ' +
                      item.width + 'x' + item.height + ' ' +
                      item.width + ' \u00d7 ' + item.height + ' ' +
                      item.width + ' ' + item.height
                    ).toLowerCase();
                    return hay.indexOf(q) !== -1;
                  });

              if (matchedItems.length === 0) return;

              const header = document.createElement('div');
              header.className = 'vp-group-header';
              const catSpan = document.createElement('span');
              catSpan.textContent = group.category;
              const countSpan = document.createElement('span');
              countSpan.className = 'vp-group-count';
              countSpan.textContent = String(matchedItems.length);
              header.appendChild(catSpan);
              header.appendChild(countSpan);
              list.appendChild(header);

              matchedItems.forEach(item => {
                renderedCount++;
                const isSelected = activeViewportPresetId
                  ? activeViewportPresetId === item.id && curW === item.width && curH === item.height
                  : curW === item.width && curH === item.height;
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'vp-item' + (isSelected ? ' is-selected' : '');
                row.setAttribute('role', 'option');
                row.setAttribute('aria-selected', isSelected ? 'true' : 'false');
                row.setAttribute('data-preset-id', item.id);

                const nameSpan = document.createElement('span');
                nameSpan.className = 'vp-item-name';
                nameSpan.textContent = item.name;

                const dimsSpan = document.createElement('span');
                dimsSpan.className = 'vp-item-dims';
                dimsSpan.textContent = item.width + ' \u00d7 ' + item.height;

                row.appendChild(nameSpan);
                row.appendChild(dimsSpan);
                row.addEventListener('click', () => {
                  selectPreset(item);
                });
                list.appendChild(row);
              });
            });

            if (renderedCount === 0) {
              const empty = document.createElement('div');
              empty.className = 'vp-empty';
              empty.textContent = 'No matching resolutions. Enter custom W \u00d7 H above.';
              list.appendChild(empty);
            }
          }

          function selectPreset(item) {
            activeViewportPresetId = item.id;
            if (vpWidthInput) vpWidthInput.value = String(item.width);
            if (vpHeightInput) vpHeightInput.value = String(item.height);
            setIframeWidth(item.width);
            setIframeHeight(item.height);
            fitToScreen();
            syncViewportTriggerLabel(item.width, item.height);
            closeViewportMenu();
          }

          if (viewportMenu) {
            viewportMenu.addEventListener('click', (e) => {
              e.stopPropagation();
            });
          }

          // Close dropdown click-outside
          window.addEventListener('click', (e) => {
            const container = document.getElementById('viewport-dropdown-container');
            if (container && viewportMenu && !container.contains(e.target)) {
              closeViewportMenu();
            }
          });

          if (viewportTrigger) {
            viewportTrigger.addEventListener('click', (e) => {
              e.stopPropagation();
              if (!viewportMenu) return;
              const isOpen = viewportMenu.style.display === 'flex';
              if (isOpen) {
                closeViewportMenu();
                return;
              }
              if (typeof studioShell !== 'undefined' && studioShell && studioShell.closePopovers) {
                studioShell.closePopovers('viewport-dropdown-menu');
              }
              if (vpSearchInput) vpSearchInput.value = '';
              if (vpWidthInput) vpWidthInput.value = String(Math.round(Number(iframeWidth.current) || ${config.defaultViewport.width}));
              if (vpHeightInput) vpHeightInput.value = String(getCurrentViewportHeight());
              buildViewportDropdown('');
              viewportMenu.style.display = 'flex';
              const rect = viewportTrigger.getBoundingClientRect();
              viewportMenu.style.position = 'fixed';
              viewportMenu.style.top = (rect.bottom + 6) + 'px';
              viewportMenu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 300)) + 'px';
              viewportTrigger.setAttribute('aria-expanded', 'true');
              if (vpSearchInput) vpSearchInput.focus();
            });
          }

          if (vpSearchInput) {
            vpSearchInput.addEventListener('input', () => {
              buildViewportDropdown(vpSearchInput.value);
            });
            vpSearchInput.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const firstOption = document.querySelector('#viewport-preset-list .vp-item');
                if (firstOption) firstOption.click();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                closeViewportMenu();
                if (viewportTrigger) viewportTrigger.focus();
              }
            });
          }

          if (vpSwapBtn) {
            vpSwapBtn.addEventListener('click', () => {
              const curW = (vpWidthInput ? parseInt(vpWidthInput.value, 10) : NaN) || iframeWidth.current || ${config.defaultViewport.width};
              const curH = (vpHeightInput ? parseInt(vpHeightInput.value, 10) : NaN) || getCurrentViewportHeight();
              if (curW >= 100 && curW <= 4000 && curH >= 100 && curH <= 4000) {
                activeViewportPresetId = null;
                const nextW = curH;
                const nextH = curW;
                if (vpWidthInput) vpWidthInput.value = String(nextW);
                if (vpHeightInput) vpHeightInput.value = String(nextH);
                setIframeWidth(nextW);
                setIframeHeight(nextH);
                fitToScreen();
                syncViewportTriggerLabel(nextW, nextH);
                buildViewportDropdown(vpSearchInput ? vpSearchInput.value : '');
              }
            });
          }

          if (vpWidthInput && vpHeightInput) {
            const updateCustomSize = () => {
              const w = parseInt(vpWidthInput.value, 10);
              const h = parseInt(vpHeightInput.value, 10);
              activeViewportPresetId = null;
              if (!isNaN(w) && w >= 100 && w <= 4000) {
                setIframeWidth(w);
              }
              if (!isNaN(h) && h >= 100 && h <= 4000) {
                setIframeHeight(h);
              }
              syncViewportTriggerLabel(
                !isNaN(w) && w >= 100 && w <= 4000 ? w : iframeWidth.current,
                !isNaN(h) && h >= 100 && h <= 4000 ? h : getCurrentViewportHeight()
              );
              buildViewportDropdown(vpSearchInput ? vpSearchInput.value : '');
            };

            vpWidthInput.addEventListener('input', updateCustomSize);
            vpWidthInput.addEventListener('change', updateCustomSize);
            vpWidthInput.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                updateCustomSize();
                vpWidthInput.blur();
              } else if (e.key === 'Escape') {
                closeViewportMenu();
              }
            });

            vpHeightInput.addEventListener('input', updateCustomSize);
            vpHeightInput.addEventListener('change', updateCustomSize);
            vpHeightInput.addEventListener('keydown', (e) => {
              if (e.key === 'Enter') {
                updateCustomSize();
                vpHeightInput.blur();
              } else if (e.key === 'Escape') {
                closeViewportMenu();
              }
            });
          }

          // Snapping checkboxes
          const chkSnapObject = document.getElementById('chk-snap-object');
          if (chkSnapObject) {
            chkSnapObject.addEventListener('change', () => {
              const btn = document.getElementById('btn-snap-object');
              if (btn) btn.click();
            });
          }

          const chkSnapPixel = document.getElementById('chk-snap-pixel');
          if (chkSnapPixel) {
            chkSnapPixel.addEventListener('change', () => {
              const btn = document.getElementById('btn-snap-pixel');
              if (btn) btn.click();
            });
          }

          // Branch Subtitle click to trigger git branching modal
          const branchSubtitle = document.getElementById('branch-subtitle');
          if (branchSubtitle) {
            branchSubtitle.addEventListener('click', () => {
              const btn = document.getElementById('btn-branching');
              if (btn) btn.click();
            });
          }

          // Page background color swatch
          const swatchPage = document.getElementById('color-swatch-page');
          if (swatchPage) {
            swatchPage.addEventListener('click', (e) => {
              openColorPopup(e.currentTarget, { swatchId: 'color-swatch-page', styleProp: null, hexInputId: 'prop-page-bg-hex', isGradient: false, isGradEnd: false });
            });
          }

          // Toggle page background visibility (eye icon)
          let pageBgVisible = true;
          const btnTogglePageVisibility = document.getElementById('btn-toggle-page-visibility');
          if (btnTogglePageVisibility) {
            btnTogglePageVisibility.addEventListener('click', () => {
              pageBgVisible = !pageBgVisible;
              const fw = homePreview().parentElement;
              if (fw) {
                if (pageBgVisible) {
                  const hex = document.getElementById('prop-page-bg-hex')?.value || '#1E1E1E';
                  fw.style.backgroundColor = hex;
                  btnTogglePageVisibility.innerHTML = '<i data-lucide="eye" style="width: 14px; height: 14px;"></i>';
                } else {
                  fw.style.backgroundColor = 'transparent';
                  btnTogglePageVisibility.innerHTML = '<i data-lucide="eye-off" style="width: 14px; height: 14px;"></i>';
                }
                hydrateIcons(btnTogglePageVisibility);
              }
            });
          }

          // Styles popover menu trigger
          const btnAddStyle = document.getElementById('btn-add-style');
          const popoverStyles = document.getElementById('popover-styles');
          if (btnAddStyle && popoverStyles) {
            btnAddStyle.addEventListener('click', (e) => {
              e.stopPropagation();
              const isHidden = popoverStyles.style.display === 'none' || !popoverStyles.style.display;
              popoverStyles.style.display = isHidden ? 'block' : 'none';
            });

            // Close popover when clicking anywhere else
            document.addEventListener('click', () => {
              popoverStyles.style.display = 'none';
            });

            // Handle options selection inside popover
            popoverStyles.querySelectorAll('.popover-item').forEach(item => {
              item.addEventListener('click', (e) => {
                const action = e.currentTarget.getAttribute('data-action');
                showToast('info', 'Created Page Style: ' + action.toUpperCase());
              });
            });
          }

          // Show in exports checkbox sync
          const chkShowExports = document.getElementById('chk-show-exports');
          if (chkShowExports) {
            chkShowExports.addEventListener('change', (e) => {
              showToast('success', 'Export visibility settings updated');
            });
          }

          const btnExportElem = document.getElementById('btn-export-element');
          if (btnExportElem) {
            btnExportElem.addEventListener('click', () => triggerExport());
          }





          const btnModeLive = document.getElementById('mode-btn-live');
          if (btnModeLive) {
            btnModeLive.addEventListener('click', () => setWritebackMode('live'));
          }

          const btnModeStaged = document.getElementById('mode-btn-staged');
          if (btnModeStaged) {
            btnModeStaged.addEventListener('click', () => setWritebackMode('staged'));
          }

          syncWritebackModeUI();

          const btnTogglePreview = document.getElementById('staging-toggle-preview');
          if (btnTogglePreview) {
            btnTogglePreview.addEventListener('click', togglePreviewMode);
          }

          const btnDiscardStaged = document.getElementById('staging-discard-btn');
          if (btnDiscardStaged) {
            btnDiscardStaged.addEventListener('click', discardStagedEdits);
          }

          const btnApplyStaged = document.getElementById('staging-apply-btn');
          if (btnApplyStaged) {
            btnApplyStaged.addEventListener('click', applyStagedEdits);
          }

          // Initialize 8-bit pixel icon suite, Hybrid Studio shell & footer changelog/npm updater
          hydrateIcons();
          const computeDiffHelper = (${computeLineDiff.toString()});
          studioShell = (${createStudioShell.toString()})({
            escapeHtml: escapeHtml,
            pixelIcons: pixelIcons,
            showToast: showToast,
            lineDiff: computeDiffHelper,
            onViewportPreset: function(w) {
              activeViewportPresetId = null;
              setIframeWidth(w);
              if (vpWidthInput) vpWidthInput.value = String(w);
              syncViewportTriggerLabel(w, getCurrentViewportHeight());
              fitToScreen();
            },
            onOpenHistory: function() { toggleHistory(true); },
            onCloseHistory: function() { toggleHistory(false); },
            onOpenAssets: function() { toggleAssets(true); },
            onCloseAssets: function() { toggleAssets(false); },
            onToggleCode: function() { toggleCodePanel(); },
            onRouteSelect: function(path) {
              const bar = document.getElementById('app-url');
              const typed = bar ? bar.value.trim() : '';
              const base = /^\\d+$/.test(typed) ? 'http://localhost:' + typed : typed || window.location.origin;
              try {
                const next = new URL(path, new URL(base, window.location.href)).href;
                if (bar) bar.value = next;
                loadApp(next);
              } catch (_) {}
            },
            onUndoLast: function() {
              if (!socket || socket.readyState !== WebSocket.OPEN) {
                showToast('error', 'Not connected to Glide server.');
                return;
              }
              if (typeof historyStack !== 'undefined' && historyStack.length > 0 && typeof historyCurrentIndex !== 'undefined' && historyCurrentIndex >= 0) {
                socket.send(JSON.stringify({ type: 'JUMP_TO_HISTORY', index: historyCurrentIndex - 1 }));
                showToast('info', 'Reverting last source change...');
              } else {
                socket.send(JSON.stringify({ type: 'undo' }));
                showToast('info', 'Undoing last change...');
              }
            },
            onOpenBranchModal: function() {
              const btn = document.getElementById('btn-branching');
              if (btn) btn.click();
            },
            onOpenPublishModal: function() {
              const pub = document.getElementById('publish-modal');
              if (pub) pub.style.display = 'flex';
            },
            onReloadTarget: function() {
              const btn = document.getElementById('btn-load');
              if (btn) btn.click();
            }
          });
          studioShell.init();
          studioShell.syncViewport(${config.defaultViewport.width}, ${config.defaultViewport.height});
          syncViewportTriggerLabel(${config.defaultViewport.width}, ${config.defaultViewport.height});
          studioShell.syncConnection('disconnected', document.getElementById('app-url')?.value || '');

          connectSocket();
          // Load default url on start
          const defaultUrl = document.getElementById('app-url').value.trim();
          if (defaultUrl) {
            loadApp(defaultUrl);
          }
          applyTransform();
          // Start with the whole preview in view. At 100% a desktop-size preview is larger than
          // the canvas area, and the top of the page would be out of view.
          fitToScreen();

          const updateUI = (${createUpdateUI.toString()})({
            token: glideSessionToken,
            escapeHtml: escapeHtml,
            showToast: showToast,
            pixelIcons: pixelIcons
          });
          updateUI.init();
        </script>
      </body>
    </html>
  `;
}
