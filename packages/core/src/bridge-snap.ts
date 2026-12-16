interface SnapRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface SnapGap {
  type: 'h' | 'v';
  a: SnapRect;
  b: SnapRect;
  size: number;
}

interface SnapGapGuide {
  type: 'gap-distribution';
  axis: 'x' | 'y';
  gapSize: number;
  rects: SnapRect[];
}

interface SnapAnchor {
  anchor: number;
  isCenter: boolean;
}

interface SnapCandidate {
  pos: number;
  isCenter: boolean;
  rect: SnapRect | null;
}

interface SnapUserGuide {
  axis: string;
  position: number;
}

type SnapGuide =
  | { type: 'snap-line'; x1: number; y1: number; x2: number; y2: number }
  | { type: 'snap-line'; axis: 'x' | 'y'; position: number }
  | { type: 'distance-indicator'; x1: number; y1: number; x2: number; y2: number; text: string };

/**
 * Self-contained snapping and gap/distance guide engine injected into the page bridge via `.toString()`.
 * Keeps no imports or outer module references so serialized bridge output compiles cleanly in page context.
 */
export function createBridgeSnap(
  snapThresholdPx: number,
  maxGapDetection?: number,
  maxDistanceIndicator?: number,
) {
  var gapDetectionLimit = typeof maxGapDetection === 'number' && maxGapDetection > 0 ? maxGapDetection : 500;
  var distanceIndicatorLimit = typeof maxDistanceIndicator === 'number' && maxDistanceIndicator > 0 ? maxDistanceIndicator : 120;

  function xCandidates(r: SnapRect): SnapCandidate[] {
    return [
      { pos: r.left, isCenter: false, rect: r },
      { pos: r.right, isCenter: false, rect: r },
      { pos: r.left + r.width / 2, isCenter: true, rect: r },
    ];
  }

  function yCandidates(r: SnapRect): SnapCandidate[] {
    return [
      { pos: r.top, isCenter: false, rect: r },
      { pos: r.bottom, isCenter: false, rect: r },
      { pos: r.top + r.height / 2, isCenter: true, rect: r },
    ];
  }

  function dragXAnchors(r: SnapRect, dx: number): SnapAnchor[] {
    return [
      { anchor: r.left + dx, isCenter: false },
      { anchor: r.right + dx, isCenter: false },
      { anchor: r.left + dx + r.width / 2, isCenter: true },
    ];
  }

  function dragYAnchors(r: SnapRect, dy: number): SnapAnchor[] {
    return [
      { anchor: r.top + dy, isCenter: false },
      { anchor: r.bottom + dy, isCenter: false },
      { anchor: r.top + dy + r.height / 2, isCenter: true },
    ];
  }

  function resolveSnapAxis(rawOffset: number, dragAnchors: SnapAnchor[], sibCands: SnapCandidate[], threshold: number) {
    var bestDelta = Infinity;
    var bestGuide: number | null = null;
    var bestIsCenter = true;
    var bestAnchorOffset = 0;
    var bestRect: SnapRect | null = null;
    for (var i = 0; i < dragAnchors.length; i++) {
      var da = dragAnchors[i];
      for (var j = 0; j < sibCands.length; j++) {
        var cp = sibCands[j];
        var delta = Math.abs(da.anchor - cp.pos);
        if (delta > threshold) continue;
        var currentIsCenter = cp.isCenter;
        var currentIsEdge = !currentIsCenter;
        var isBetter = false;
        if (delta < bestDelta) {
          isBetter = true;
        } else if (delta === bestDelta) {
          isBetter = currentIsEdge && bestIsCenter;
        }
        if (isBetter) {
          bestDelta = delta;
          bestGuide = cp.pos;
          bestIsCenter = currentIsCenter;
          bestAnchorOffset = cp.pos - da.anchor;
          bestRect = cp.rect;
        }
      }
    }
    return {
      snappedOffset: bestGuide === null ? rawOffset : rawOffset + bestAnchorOffset,
      guidePosition: bestGuide,
      rect: bestRect,
    };
  }

  function findHorizontalGaps(siblings: SnapRect[]): SnapGap[] {
    var gaps: SnapGap[] = [];
    var sorted = siblings.slice().sort(function(a, b) { return a.left - b.left; });
    for (var i = 0; i < sorted.length - 1; i++) {
      var a = sorted[i];
      var b = sorted[i + 1];
      var overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlap > 0) {
        var gap = b.left - a.right;
        if (gap > 0 && gap < gapDetectionLimit) {
          gaps.push({ type: 'h', a: a, b: b, size: gap });
        }
      }
    }
    return gaps;
  }

  function findVerticalGaps(siblings: SnapRect[]): SnapGap[] {
    var gaps: SnapGap[] = [];
    var sorted = siblings.slice().sort(function(a, b) { return a.top - b.top; });
    for (var i = 0; i < sorted.length - 1; i++) {
      var a = sorted[i];
      var b = sorted[i + 1];
      var overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      if (overlap > 0) {
        var gap = b.top - a.bottom;
        if (gap > 0 && gap < gapDetectionLimit) {
          gaps.push({ type: 'v', a: a, b: b, size: gap });
        }
      }
    }
    return gaps;
  }

  function resolveObjectSnap(
    dragRect: SnapRect,
    dx: number,
    dy: number,
    siblings: SnapRect[],
    userGuides?: SnapUserGuide[],
  ): { dx: number; dy: number; guides: SnapGuide[] } {
    var activeGuides = userGuides || [];
    var xCands: SnapCandidate[] = [];
    var yCands: SnapCandidate[] = [];
    for (var i = 0; i < siblings.length; i++) {
      var s = siblings[i];
      xCands = xCands.concat(xCandidates(s));
      yCands = yCands.concat(yCandidates(s));
    }
    for (var i = 0; i < activeGuides.length; i++) {
      var ug = activeGuides[i];
      if (ug.axis === 'x') {
        xCands.push({ pos: ug.position, isCenter: false, rect: null });
      } else {
        yCands.push({ pos: ug.position, isCenter: false, rect: null });
      }
    }
    var xr = resolveSnapAxis(dx, dragXAnchors(dragRect, dx), xCands, snapThresholdPx);
    var yr = resolveSnapAxis(dy, dragYAnchors(dragRect, dy), yCands, snapThresholdPx);

    var guides: SnapGuide[] = [];
    var snappedDx = xr.snappedOffset;
    var snappedDy = yr.snappedOffset;

    var hGaps = findHorizontalGaps(siblings);
    var bestHGapDelta = snapThresholdPx;
    var snappedHGapDx: number | null = null;
    var hGapGuide: SnapGapGuide | null = null;

    for (var i = 0; i < hGaps.length; i++) {
      var hGap = hGaps[i];
      if (dragRect.left + dx > hGap.b.right - 20) {
        var targetLeft = hGap.b.right + hGap.size;
        var delta = Math.abs((dragRect.left + dx) - targetLeft);
        if (delta < bestHGapDelta) {
          bestHGapDelta = delta;
          snappedHGapDx = targetLeft - dragRect.left;
          hGapGuide = {
            type: 'gap-distribution',
            axis: 'x',
            gapSize: hGap.size,
            rects: [
              hGap.a,
              hGap.b,
              { left: targetLeft, right: targetLeft + dragRect.width, top: dragRect.top + dy, bottom: dragRect.bottom + dy, width: dragRect.width, height: dragRect.height },
            ],
          };
        }
      }
      if (hGap.a.left > dragRect.right + dx - 20) {
        var targetRight = hGap.a.left - hGap.size;
        var delta = Math.abs((dragRect.right + dx) - targetRight);
        if (delta < bestHGapDelta) {
          bestHGapDelta = delta;
          snappedHGapDx = targetRight - dragRect.right;
          hGapGuide = {
            type: 'gap-distribution',
            axis: 'x',
            gapSize: hGap.size,
            rects: [
              { left: targetRight - dragRect.width, right: targetRight, top: dragRect.top + dy, bottom: dragRect.bottom + dy, width: dragRect.width, height: dragRect.height },
              hGap.a,
              hGap.b,
            ],
          };
        }
      }
    }

    var vGaps = findVerticalGaps(siblings);
    var bestVGapDelta = snapThresholdPx;
    var snappedVGapDy: number | null = null;
    var vGapGuide: SnapGapGuide | null = null;

    for (var i = 0; i < vGaps.length; i++) {
      var vGap = vGaps[i];
      if (dragRect.top + dy > vGap.b.bottom - 20) {
        var targetTop = vGap.b.bottom + vGap.size;
        var delta = Math.abs((dragRect.top + dy) - targetTop);
        if (delta < bestVGapDelta) {
          bestVGapDelta = delta;
          snappedVGapDy = targetTop - dragRect.top;
          vGapGuide = {
            type: 'gap-distribution',
            axis: 'y',
            gapSize: vGap.size,
            rects: [
              vGap.a,
              vGap.b,
              { left: dragRect.left + dx, right: dragRect.right + dx, top: targetTop, bottom: targetTop + dragRect.height, width: dragRect.width, height: dragRect.height },
            ],
          };
        }
      }
      if (vGap.a.top > dragRect.bottom + dy - 20) {
        var targetBottom = vGap.a.top - vGap.size;
        var delta = Math.abs((dragRect.bottom + dy) - targetBottom);
        if (delta < bestVGapDelta) {
          bestVGapDelta = delta;
          snappedVGapDy = targetBottom - dragRect.bottom;
          vGapGuide = {
            type: 'gap-distribution',
            axis: 'y',
            gapSize: vGap.size,
            rects: [
              { left: dragRect.left + dx, right: dragRect.right + dx, top: targetBottom - dragRect.height, bottom: targetBottom, width: dragRect.width, height: dragRect.height },
              vGap.a,
              vGap.b,
            ],
          };
        }
      }
    }

    if (xr.guidePosition !== null) {
      if (xr.rect) {
        for (var i = 0; i < siblings.length; i++) {
          var s = siblings[i];
          var cands = xCandidates(s);
          for (var j = 0; j < cands.length; j++) {
            if (Math.abs(cands[j].pos - xr.guidePosition) < 0.1) {
              guides.push({
                type: 'snap-line',
                x1: xr.guidePosition,
                y1: Math.min(dragRect.top + snappedDy, s.top),
                x2: xr.guidePosition,
                y2: Math.max(dragRect.bottom + snappedDy, s.bottom),
              });
            }
          }
        }
      } else {
        guides.push({ type: 'snap-line', axis: 'x', position: xr.guidePosition });
      }
    } else if (snappedHGapDx !== null && hGapGuide) {
      snappedDx = snappedHGapDx;
      var hr0 = hGapGuide.rects[0];
      var hr1 = hGapGuide.rects[1];
      var hr2 = hGapGuide.rects[2];
      var midY01 = (Math.max(hr0.top, hr1.top) + Math.min(hr0.bottom, hr1.bottom)) / 2;
      var midY12 = (Math.max(hr1.top, hr2.top) + Math.min(hr1.bottom, hr2.bottom)) / 2;
      guides.push({ type: 'distance-indicator', x1: hr0.right, y1: midY01, x2: hr1.left, y2: midY01, text: Math.round(hGapGuide.gapSize) + 'px' });
      guides.push({ type: 'distance-indicator', x1: hr1.right, y1: midY12, x2: hr2.left + snappedDx, y2: midY12, text: Math.round(hGapGuide.gapSize) + 'px' });
    }

    if (yr.guidePosition !== null) {
      if (yr.rect) {
        for (var i = 0; i < siblings.length; i++) {
          var s = siblings[i];
          var cands = yCandidates(s);
          for (var j = 0; j < cands.length; j++) {
            if (Math.abs(cands[j].pos - yr.guidePosition) < 0.1) {
              guides.push({
                type: 'snap-line',
                x1: Math.min(dragRect.left + snappedDx, s.left),
                y1: yr.guidePosition,
                x2: Math.max(dragRect.right + snappedDx, s.right),
                y2: yr.guidePosition,
              });
            }
          }
        }
      } else {
        guides.push({ type: 'snap-line', axis: 'y', position: yr.guidePosition });
      }
    } else if (snappedVGapDy !== null && vGapGuide) {
      snappedDy = snappedVGapDy;
      var vr0 = vGapGuide.rects[0];
      var vr1 = vGapGuide.rects[1];
      var vr2 = vGapGuide.rects[2];
      var midX01 = (Math.max(vr0.left, vr1.left) + Math.min(vr0.right, vr1.right)) / 2;
      var midX12 = (Math.max(vr1.left, vr2.left) + Math.min(vr1.right, vr2.right)) / 2;
      guides.push({ type: 'distance-indicator', x1: midX01, y1: vr0.bottom, x2: midX01, y2: vr1.top, text: Math.round(vGapGuide.gapSize) + 'px' });
      guides.push({ type: 'distance-indicator', x1: midX12, y1: vr1.bottom, x2: midX12, y2: vr2.top + snappedDy, text: Math.round(vGapGuide.gapSize) + 'px' });
    }

    if (snappedHGapDx === null && snappedVGapDy === null) {
      for (var i = 0; i < siblings.length; i++) {
        var s = siblings[i];
        var dTop = Math.abs((dragRect.top + snappedDy) - s.top);
        var dBottom = Math.abs((dragRect.bottom + snappedDy) - s.bottom);
        if (dTop < 2 || dBottom < 2) {
          if (dragRect.left + snappedDx > s.right) {
            var distLeft = (dragRect.left + snappedDx) - s.right;
            if (distLeft > 0 && distLeft < distanceIndicatorLimit) {
              var midY = (dragRect.top + dragRect.bottom) / 2 + snappedDy;
              guides.push({ type: 'distance-indicator', x1: s.right, y1: midY, x2: dragRect.left + snappedDx, y2: midY, text: Math.round(distLeft) + 'px' });
            }
          } else if (s.left > dragRect.right + snappedDx) {
            var distRight = s.left - (dragRect.right + snappedDx);
            if (distRight > 0 && distRight < distanceIndicatorLimit) {
              var midY = (dragRect.top + dragRect.bottom) / 2 + snappedDy;
              guides.push({ type: 'distance-indicator', x1: dragRect.right + snappedDx, y1: midY, x2: s.left, y2: midY, text: Math.round(distRight) + 'px' });
            }
          }
        }

        var dLeft = Math.abs((dragRect.left + snappedDx) - s.left);
        var dRight = Math.abs((dragRect.right + snappedDx) - s.right);
        if (dLeft < 2 || dRight < 2) {
          if (dragRect.top + snappedDy > s.bottom) {
            var distTop = (dragRect.top + snappedDy) - s.bottom;
            if (distTop > 0 && distTop < distanceIndicatorLimit) {
              var midX = (dragRect.left + dragRect.right) / 2 + snappedDx;
              guides.push({ type: 'distance-indicator', x1: midX, y1: s.bottom, x2: midX, y2: dragRect.top + snappedDy, text: Math.round(distTop) + 'px' });
            }
          } else if (s.top > dragRect.bottom + snappedDy) {
            var distBottom = s.top - (dragRect.bottom + snappedDy);
            if (distBottom > 0 && distBottom < distanceIndicatorLimit) {
              var midX = (dragRect.left + dragRect.right) / 2 + snappedDx;
              guides.push({ type: 'distance-indicator', x1: midX, y1: dragRect.bottom + snappedDy, x2: midX, y2: s.top, text: Math.round(distBottom) + 'px' });
            }
          }
        }
      }
    }

    return { dx: snappedDx, dy: snappedDy, guides: guides };
  }

  return { resolveObjectSnap: resolveObjectSnap };
}
