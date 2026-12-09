import assert from 'node:assert/strict';
import test from 'node:test';
import { applyZIndexes, reorderLayer, sortLayers } from './layerOrder';
import {
  getGroupedOrder,
  getObjectLayers,
  layerMemberIds,
  groupObjects,
  ungroupObjects,
} from './objectGroups';
import type { TextElement, LineElement, ImageElement } from './types';

const text = (id: string, zIndex: number, groupId?: string): TextElement => ({
  id,
  type: 'text',
  zIndex,
  groupId,
  x: 0,
  y: 0,
  text: id,
  fontSize: 20,
  fill: 'white',
  stroke: 'black',
  strokeWidth: 2,
  fontFamily: 'Impact',
  fontWeight: 'bold',
  allCaps: true,
  align: 'center',
});
const stroke: LineElement = {
  id: 'stroke',
  type: 'line',
  zIndex: 2,
  points: [1, 2],
  color: 'red',
  strokeWidth: 3,
  smoothing: 5,
};

void test('grouping separated objects keeps their relative order at the frontmost selected position', () => {
  const layers = [text('first', 1), stroke, text('middle', 3), text('last', 4), text('top', 5)];
  const ids = new Set(['last', 'first']);
  const grouped = sortLayers(applyZIndexes(layers, getGroupedOrder(layers, ids))).map((layer) =>
    ids.has(layer.id) ? { ...layer, groupId: 'group' } : layer,
  );
  const units = getObjectLayers(grouped);
  assert.deepEqual(
    units.map((layer) => layer.id),
    ['stroke', 'middle', 'group', 'top'],
  );
  assert.deepEqual(layerMemberIds(units[2]), ['first', 'last']);
  assert.deepEqual(
    layers.map((layer) => layer.id),
    ['first', 'stroke', 'middle', 'last', 'top'],
  );
});

void test('arranging another object steps over the entire group', () => {
  const layers = getObjectLayers([
    stroke,
    text('lower', 3, 'group'),
    text('upper', 4, 'group'),
    text('top', 5),
  ]);
  const order = reorderLayer(layers, 'top', 'backward');
  assert.ok(order);
  assert.deepEqual(sortLayers(applyZIndexes(layers, order)).flatMap(layerMemberIds), [
    'stroke',
    'top',
    'lower',
    'upper',
  ]);
});

void test('adding a flipped image to a caption group and ungrouping preserves editable geometry', () => {
  const captions = [text('a', 1, 'old'), text('b', 2, 'old')];
  const image: ImageElement = {
    id: 'picture',
    type: 'image',
    image: {} as HTMLCanvasElement,
    crop: { x: 2, y: 3, width: 8, height: 9 },
    x: 20,
    y: 40,
    width: 16,
    height: 18,
    scaleX: -2,
    scaleY: 2,
    rotation: 30,
    opacity: 0.5,
    zIndex: 3,
  };
  const layers = [...captions, image];
  const ids = new Set(getObjectLayers(layers).flatMap(layerMemberIds));
  const order = getGroupedOrder(layers, ids);
  const grouped = groupObjects(layers, ids, 'new', order);
  assert.deepEqual(
    getObjectLayers(grouped).map((layer) => layer.id),
    ['new'],
  );
  assert.deepEqual(
    ungroupObjects(grouped, 'new'),
    layers.map((layer) => ({ ...layer, groupId: undefined })),
  );
  assert.equal(captions[0].groupId, 'old');
  assert.equal(image.groupId, undefined);
});
