import assert from 'node:assert/strict';
import test from 'node:test';
import { boundsCenter, elementCenter, scaleImageAround, scaleTextAround } from './selectionScale';

void test('selection bounds use the center of the combined box', () => {
  assert.equal(boundsCenter([]), null);
  assert.deepEqual(
    boundsCenter([
      { x: 0, y: 10, width: 20, height: 10 },
      { x: 40, y: 0, width: 20, height: 40 },
    ]),
    { x: 30, y: 20 },
  );
});

void test('image pinch around the selection center scales size and position together', () => {
  const origin = boundsCenter([
    { x: 0, y: 0, width: 100, height: 100 },
    { x: 100, y: 0, width: 100, height: 100 },
  ])!;
  assert.deepEqual(origin, { x: 100, y: 50 });

  const left = scaleImageAround(
    { x: 0, y: 0, width: 100, height: 100, scaleX: 1, scaleY: 1, rotation: 0 },
    origin,
    2,
  );
  const right = scaleImageAround(
    { x: 100, y: 0, width: 100, height: 100, scaleX: 1, scaleY: 1, rotation: 0 },
    origin,
    2,
  );

  assert.deepEqual(left, { x: -100, y: -50, scaleX: 2, scaleY: 2 });
  assert.deepEqual(right, { x: 100, y: -50, scaleX: 2, scaleY: 2 });
});

void test('scaling an image around its own center keeps that center', () => {
  const basis = { x: 10, y: 20, width: 40, height: 20, scaleX: -1, scaleY: 2, rotation: 30 };
  const center = elementCenter(
    basis.x,
    basis.y,
    basis.width,
    basis.height,
    basis.scaleX,
    basis.scaleY,
    basis.rotation,
  );
  const scaled = scaleImageAround(basis, center, 1.5);
  assert.deepEqual(
    elementCenter(
      scaled.x,
      scaled.y,
      basis.width,
      basis.height,
      scaled.scaleX,
      scaled.scaleY,
      basis.rotation,
    ),
    center,
  );
  assert.equal(scaled.scaleX, -1.5);
  assert.equal(scaled.scaleY, 3);
});

void test('text pinch scales the box and keeps an automatic width automatic', () => {
  const scaled = scaleTextAround(
    {
      x: 0,
      y: 0,
      width: 40,
      height: 20,
      rotation: 0,
      fontSize: 20,
      strokeWidth: 2,
      hasWidth: false,
      shadowBlur: 4,
      shadowOffsetX: 1,
      shadowOffsetY: 2,
    },
    { x: 20, y: 10 },
    0.5,
  );
  assert.equal(scaled.width, undefined);
  assert.equal(scaled.fontSize, 10);
  assert.equal(scaled.strokeWidth, 1);
  assert.equal(scaled.shadowBlur, 2);
  assert.deepEqual(elementCenter(scaled.x, scaled.y, 20, 10, 1, 1, 0), { x: 20, y: 10 });
});

void test('text pinch does not shrink the font below the transformer minimum', () => {
  const scaled = scaleTextAround(
    {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      fontSize: 8,
      strokeWidth: 0,
      hasWidth: true,
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
    },
    { x: 5, y: 5 },
    0.1,
  );
  assert.equal(scaled.fontSize, 5);
  assert.equal(scaled.width, 1);
});
