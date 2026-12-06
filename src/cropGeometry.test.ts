import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyImageCrop,
  createCanvasCropProjection,
  createImageCropProjection,
  CROP_ALL_HANDLES,
  CROP_ASPECT_OPTIONS,
  CROP_CORNER_HANDLES,
  fitCropToAspectRatio,
  getCropAspectRatio,
  getFullCrop,
  moveCropRect,
  resizeCropRect,
} from './cropGeometry';
import type { ImageElement } from './types';

void test('crop presets have a single definition and Original uses the target dimensions', () => {
  const source = { width: 1200, height: 800 };
  assert.deepEqual(
    CROP_ASPECT_OPTIONS.map((option) => getCropAspectRatio(option.value, source)),
    [null, 1.5, 1, 0.8, 16 / 9],
  );
  assert.equal(getCropAspectRatio('original', { width: 600, height: 900 }), 2 / 3);
});

void test('choosing a ratio creates a centered preview without changing the canvas or previous draft', () => {
  const canvas = { width: 1200, height: 800 };
  const original = getFullCrop(canvas);
  const square = fitCropToAspectRatio(original, canvas, 1, 64);
  assert.deepEqual(square, { x: 200, y: 0, width: 800, height: 800 });
  assert.deepEqual(original, { x: 0, y: 0, width: 1200, height: 800 });
  assert.deepEqual(canvas, { width: 1200, height: 800 });
});

void test('locked crops retain their ratio, dimensions, and minimum size at every edge', () => {
  const bounds = { width: 1200, height: 800 };
  for (const ratio of [1, 4 / 5, 16 / 9, 1.5]) {
    for (const x of [-500, 100, 1500]) {
      for (const y of [-500, 100, 1000]) {
        const fitted = fitCropToAspectRatio({ x, y, width: 500, height: 500 }, bounds, ratio, 64);
        assert.ok(fitted);
        assert.ok(Math.abs(fitted.width / fitted.height - ratio) < 1e-10);
        assert.ok(fitted.width >= 64 && fitted.height >= 64);
        assert.ok(fitted.x >= 0 && fitted.y >= 0);
        assert.ok(fitted.x + fitted.width <= bounds.width + 1e-10);
        assert.ok(fitted.y + fitted.height <= bounds.height + 1e-10);
      }
    }
  }
});

void test('resizing a locked crop preserves the requested center and raises tiny drafts to the minimum', () => {
  assert.deepEqual(
    fitCropToAspectRatio(
      { x: 100, y: 100, width: 300, height: 200 },
      { width: 800, height: 600 },
      1,
      64,
    ),
    { x: 150, y: 100, width: 200, height: 200 },
  );
  const tiny = fitCropToAspectRatio(
    { x: 100, y: 100, width: 2, height: 2 },
    { width: 800, height: 600 },
    16 / 9,
    64,
  );
  assert.ok(tiny);
  assert.equal(tiny.height, 64);
  assert.equal(tiny.width, (64 * 16) / 9);
});

void test('ratios that cannot fit the minimum canvas dimensions are unavailable', () => {
  const bounds = { width: 64, height: 64 };
  assert.equal(fitCropToAspectRatio(getFullCrop(bounds), bounds, 16 / 9, 64), null);
  assert.equal(fitCropToAspectRatio(getFullCrop(bounds), bounds, 4 / 5, 64), null);
  assert.deepEqual(fitCropToAspectRatio(getFullCrop(bounds), bounds, 1, 64), getFullCrop(bounds));
  // Image crops retain their smaller one-pixel minimum.
  assert.ok(fitCropToAspectRatio(getFullCrop(bounds), bounds, 16 / 9));
});

void test('Free unlocks the current crop without resetting it; a full crop supplies reset geometry', () => {
  const bounds = { width: 800, height: 600 };
  const draft = { x: 50, y: 60, width: 320, height: 240 };
  assert.deepEqual(fitCropToAspectRatio(draft, bounds, null, 64), draft);
  assert.deepEqual(getFullCrop(bounds), { x: 0, y: 0, width: 800, height: 600 });
});

void test('applying a cropped image preserves transforms and the original snapshot needed for undo', (context) => {
  const previousImageType = Object.getOwnPropertyDescriptor(globalThis, 'HTMLImageElement');
  Object.defineProperty(globalThis, 'HTMLImageElement', { configurable: true, value: class {} });
  context.after(() => {
    if (previousImageType) Object.defineProperty(globalThis, 'HTMLImageElement', previousImageType);
    else Reflect.deleteProperty(globalThis, 'HTMLImageElement');
  });
  const original: ImageElement = {
    id: 'image-crop',
    type: 'image',
    image: { width: 800, height: 600 } as HTMLCanvasElement,
    x: 100,
    y: 200,
    width: 400,
    height: 300,
    crop: { x: 0, y: 0, width: 800, height: 600 },
    rotation: 90,
    scaleX: -2,
    scaleY: 1.5,
  };
  const draft = fitCropToAspectRatio(original.crop, { width: 800, height: 600 }, 1);
  assert.ok(draft);
  const applied = applyImageCrop(original, draft);
  assert.equal(applied.width, 300);
  assert.equal(applied.height, 300);
  assert.equal(applied.rotation, 90);
  assert.equal(applied.scaleX, -2);
  assert.equal(applied.scaleY, 1.5);
  assert.ok(Math.abs(applied.x - 100) < 1e-10);
  assert.equal(applied.y, 100);
  assert.deepEqual(original.crop, { x: 0, y: 0, width: 800, height: 600 });
  assert.equal(original.width, 400);
  assert.equal(original.y, 200);
  assert.equal(applied.image, original.image);
  assert.deepEqual(applied.crop, draft);
});

void test('moving a crop rect translates within bounds without changing dimensions', () => {
  const bounds = { width: 800, height: 600 };
  const start = { x: 100, y: 120, width: 300, height: 200 };
  assert.deepEqual(moveCropRect(start, 50, -30, bounds), {
    x: 150,
    y: 90,
    width: 300,
    height: 200,
  });
  assert.deepEqual(moveCropRect(start, -500, 1000, bounds), {
    x: 0,
    y: 400,
    width: 300,
    height: 200,
  });
  assert.deepEqual(moveCropRect(getFullCrop(bounds), 80, -80, bounds), getFullCrop(bounds));
});

void test('freeform resize keeps the opposite edge fixed and respects minimum size and bounds', () => {
  const bounds = { width: 800, height: 600 };
  const start = { x: 100, y: 120, width: 300, height: 200 };
  for (const handle of CROP_ALL_HANDLES) {
    const shrunkPastMin = resizeCropRect(start, handle, 0, 0, bounds, null, 64);
    assert.deepEqual(shrunkPastMin, start);

    const moved = resizeCropRect(
      start,
      handle,
      handle.includes('left') ? -40 : handle.includes('right') ? 40 : 0,
      handle.includes('top') ? -30 : handle.includes('bottom') ? 30 : 0,
      bounds,
      null,
      64,
    );
    assert.ok(moved.x >= 0 && moved.y >= 0);
    assert.ok(moved.x + moved.width <= bounds.width);
    assert.ok(moved.y + moved.height <= bounds.height);
    if (!handle.includes('left')) assert.equal(moved.x, start.x);
    if (!handle.includes('right')) assert.equal(moved.x + moved.width, start.x + start.width);
    if (!handle.includes('top')) assert.equal(moved.y, start.y);
    if (!handle.includes('bottom')) assert.equal(moved.y + moved.height, start.y + start.height);
  }

  assert.deepEqual(resizeCropRect(start, 'top-left', 999, 999, bounds, null, 64), {
    x: 336,
    y: 256,
    width: 64,
    height: 64,
  });
  assert.deepEqual(resizeCropRect(start, 'bottom-right', 999, 999, bounds, null, 64), {
    x: 100,
    y: 120,
    width: 700,
    height: 480,
  });
});

void test('locked-ratio resize keeps exact ratio, opposite corner anchored, and bounds intact', () => {
  const bounds = { width: 1000, height: 800 };
  const start = { x: 200, y: 150, width: 400, height: 300 };
  const ratio = 4 / 3;

  for (const handle of CROP_CORNER_HANDLES) {
    const anchorX = handle.includes('left') ? start.x + start.width : start.x;
    const anchorY = handle.includes('top') ? start.y + start.height : start.y;

    for (const [dx, dy] of [
      [-120, -40],
      [120, 90],
      [-999, -999],
      [999, 999],
    ]) {
      const next = resizeCropRect(start, handle, dx, dy, bounds, ratio, 64);
      assert.ok(Math.abs(next.width / next.height - ratio) < 1e-10);
      assert.ok(next.width >= 64 && next.height >= 64);
      assert.ok(next.x >= -1e-10 && next.y >= -1e-10);
      assert.ok(next.x + next.width <= bounds.width + 1e-10);
      assert.ok(next.y + next.height <= bounds.height + 1e-10);

      const nextAnchorX = handle.includes('left') ? next.x + next.width : next.x;
      const nextAnchorY = handle.includes('top') ? next.y + next.height : next.y;
      assert.ok(Math.abs(nextAnchorX - anchorX) < 1e-10);
      assert.ok(Math.abs(nextAnchorY - anchorY) < 1e-10);
    }
  }
});

void test('crop projections round-trip coordinates across zoom, rotation, and flips', (context) => {
  const previousImageType = Object.getOwnPropertyDescriptor(globalThis, 'HTMLImageElement');
  Object.defineProperty(globalThis, 'HTMLImageElement', { configurable: true, value: class {} });
  context.after(() => {
    if (previousImageType) Object.defineProperty(globalThis, 'HTMLImageElement', previousImageType);
    else Reflect.deleteProperty(globalThis, 'HTMLImageElement');
  });

  const canvasProjection = createCanvasCropProjection(0.25);
  assert.deepEqual(canvasProjection.sourceToScreen(400, 200), { x: 100, y: 50 });
  assert.deepEqual(canvasProjection.screenDeltaToSourceDelta(25, -10), { x: 100, y: -40 });
  assert.deepEqual(canvasProjection.unitX, { x: 1, y: 0 });
  assert.deepEqual(canvasProjection.unitY, { x: 0, y: 1 });

  for (const [rotation, scaleX, scaleY] of [
    [0, 1, 1],
    [90, 1, 1],
    [45, -1.5, 2],
    [135, -1, -1],
  ]) {
    const sourceSize = { width: 800, height: 600 };
    const image: ImageElement = {
      id: 'image-proj',
      type: 'image',
      image: sourceSize as HTMLCanvasElement,
      x: 150,
      y: 90,
      width: 400,
      height: 300,
      crop: { x: 100, y: 50, width: 400, height: 300 },
      rotation,
      scaleX,
      scaleY,
    };
    const projection = createImageCropProjection(image, sourceSize, 0.5);
    const p0 = projection.sourceToScreen(120, 80);
    const p1 = projection.sourceToScreen(240, 140);
    const roundTrip = projection.screenDeltaToSourceDelta(p1.x - p0.x, p1.y - p0.y);
    assert.ok(Math.abs(roundTrip.x - 120) < 1e-9);
    assert.ok(Math.abs(roundTrip.y - 60) < 1e-9);
    assert.ok(Math.abs(Math.hypot(projection.unitX.x, projection.unitX.y) - 1) < 1e-9);
    assert.ok(Math.abs(Math.hypot(projection.unitY.x, projection.unitY.y) - 1) < 1e-9);

    const stepX = projection.sourceToScreen(101, 100);
    const base = projection.sourceToScreen(100, 100);
    const dotX = (stepX.x - base.x) * projection.unitX.x + (stepX.y - base.y) * projection.unitX.y;
    assert.ok(dotX > 0);
  }
});
