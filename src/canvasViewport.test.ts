import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampZoom,
  getEnabledTransformerAnchors,
  getImageActionsPosition,
  getLogicalPointAtClientPosition,
  getPinchZoom,
  getPointCenter,
  getPointDistance,
  getScrollDeltaForLogicalPoint,
  getStageViewportMetrics,
  getTransformerHandleMetrics,
  STAGE_BLEED_CSS,
} from './canvasViewport';

void test('image actions prefer space below the image, then above it', () => {
  const toolbar = { width: 200, height: 60 };
  const viewport = { width: 800, height: 600 };
  assert.deepEqual(
    getImageActionsPosition({ x: 100, y: 100, width: 300, height: 200 }, toolbar, viewport),
    { x: 150, y: 312 },
  );
  assert.deepEqual(
    getImageActionsPosition({ x: 100, y: 400, width: 300, height: 200 }, toolbar, viewport),
    { x: 150, y: 328 },
  );
});

void test('image actions remain inside the canvas for full-size and off-canvas images', () => {
  const toolbar = { width: 280, height: 108 };
  const viewport = { width: 320, height: 240 };
  assert.deepEqual(
    getImageActionsPosition({ x: 0, y: 0, width: 320, height: 240 }, toolbar, viewport),
    { x: 20, y: 8 },
  );
  assert.deepEqual(
    getImageActionsPosition({ x: 500, y: 400, width: 300, height: 200 }, toolbar, viewport),
    { x: 32, y: 124 },
  );
  assert.deepEqual(
    getImageActionsPosition({ x: -500, y: -400, width: 300, height: 200 }, toolbar, viewport),
    { x: 8, y: 8 },
  );
});

void test('image action placement accounts for wrapped controls on a small canvas', () => {
  assert.deepEqual(
    getImageActionsPosition(
      { x: 0, y: 0, width: 240, height: 180 },
      { width: 224, height: 156 },
      { width: 240, height: 180 },
    ),
    { x: 8, y: 8 },
  );
});

void test('canvas gesture geometry calculates centers and distances', () => {
  assert.deepEqual(getPointCenter({ x: 10, y: 20 }, { x: 30, y: 60 }), { x: 20, y: 40 });
  assert.equal(getPointDistance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
});

void test('pinch zoom scales proportionally and respects limits', () => {
  assert.equal(getPinchZoom(0.5, 100, 200, 0.05, 4), 1);
  assert.equal(getPinchZoom(1, 100, 1000, 0.05, 4), 4);
  assert.equal(getPinchZoom(1, 100, 1, 0.05, 4), 0.05);
  assert.equal(getPinchZoom(0.5, 0, 200, 0.05, 4), 0.5);
  assert.equal(clampZoom(8, 0.05, 4), 4);
});

void test('focal point scroll delta keeps the same canvas point under the gesture center', () => {
  const logicalPoint = getLogicalPointAtClientPosition(
    { left: 20, top: 40 },
    { x: 120, y: 140 },
    0.5,
  );
  assert.deepEqual(logicalPoint, { x: 200, y: 200 });

  const delta = getScrollDeltaForLogicalPoint(
    { left: -30, top: -10 },
    { x: 130, y: 150 },
    logicalPoint,
    1,
  );
  assert.deepEqual(delta, { x: 40, y: 40 });
});

void test('stage viewport metrics keep bleed constant in CSS pixels across zoom levels', () => {
  const zoomedOut = getStageViewportMetrics(1080, 1080, 0.25);
  assert.equal(zoomedOut.stageScale, 0.25);
  assert.equal(zoomedOut.cssScale, 1);
  assert.equal(zoomedOut.stageBleed, STAGE_BLEED_CSS);
  assert.equal(zoomedOut.stageWidth, 1080 * 0.25 + STAGE_BLEED_CSS * 2);
  assert.equal(zoomedOut.stageHeight, 1080 * 0.25 + STAGE_BLEED_CSS * 2);

  const zoomedIn = getStageViewportMetrics(1080, 1080, 2);
  assert.equal(zoomedIn.stageScale, 1);
  assert.equal(zoomedIn.cssScale, 2);
  assert.equal(zoomedIn.stageBleed, STAGE_BLEED_CSS / 2);
  assert.equal(zoomedIn.stageWidth, 1080 + STAGE_BLEED_CSS);
  assert.equal(zoomedIn.stageHeight, 1080 + STAGE_BLEED_CSS);
});

void test('transformer handle metrics maintain 44px touch targets across zoom and pointer type', () => {
  const touchText = getTransformerHandleMetrics(1, true, true);
  assert.equal(touchText.anchorSize, 18);
  assert.equal(touchText.hitStrokeWidth, 26);
  assert.equal(touchText.anchorSize + touchText.hitStrokeWidth, 44);
  assert.equal(touchText.padding, 8);

  const zoomedInTouch = getTransformerHandleMetrics(2, true, false);
  assert.equal((zoomedInTouch.anchorSize + zoomedInTouch.hitStrokeWidth) * 2, 44);
  assert.equal(zoomedInTouch.padding, 0);

  const fineMouse = getTransformerHandleMetrics(1, false, true);
  assert.equal(fineMouse.anchorSize, 10);
  assert.equal(fineMouse.hitStrokeWidth, 8);
  assert.equal(fineMouse.padding, 0);
});

void test('enabled transformer anchors drop crowded side handles on small touch elements', () => {
  assert.equal(getEnabledTransformerAnchors(40, 20, false).length, 8);
  assert.deepEqual(getEnabledTransformerAnchors(80, 40, true), [
    'top-left',
    'top-right',
    'bottom-right',
    'bottom-left',
  ]);
  assert.deepEqual(getEnabledTransformerAnchors(120, 40, true), [
    'top-left',
    'top-center',
    'top-right',
    'bottom-right',
    'bottom-center',
    'bottom-left',
  ]);
  assert.equal(getEnabledTransformerAnchors(140, 120, true).length, 8);
});
