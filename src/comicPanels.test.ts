import assert from 'node:assert/strict';
import test from 'node:test';
import {
  comicPanelBorder,
  comicPanelContentClip,
  comicSize,
  duplicatePanelLayers,
  FIRST_PANEL,
  initialLayout,
  insertPanel,
  maxComicGutter,
  panelFrames,
} from './comicPanels';
import type { TextElement, ImageElement, LineElement } from './types';

const first = initialLayout({ width: 320, height: 240, fill: { type: 'transparent' } });

void test('panel border stays inside the frame and artwork stops at its inner edge', () => {
  assert.deepEqual(comicPanelBorder(320, 240), {
    x: 2,
    y: 2,
    width: 316,
    height: 236,
    strokeWidth: 4,
  });
  assert.deepEqual(comicPanelContentClip(320, 240), {
    clipX: 4,
    clipY: 4,
    clipWidth: 312,
    clipHeight: 232,
  });
  const border = comicPanelBorder(320, 240);
  const clip = comicPanelContentClip(320, 240);
  assert.equal(border.x - border.strokeWidth / 2, 0);
  assert.equal(border.x + border.strokeWidth / 2, clip.clipX);
  assert.deepEqual(comicPanelBorder(4, 4), { x: 2, y: 2, width: 0, height: 0, strokeWidth: 4 });
  assert.equal(comicPanelContentClip(4, 4).clipWidth, 0);
});

void test('right, below, right creates a two-by-two page with a shared gutter', () => {
  const two = insertPanel(first, FIRST_PANEL, 'right', 'b')!;
  const three = insertPanel(two, 'b', 'below', 'c')!;
  const four = insertPanel(three, 'c', 'right', 'd')!;
  assert.deepEqual(four.rows, [
    [FIRST_PANEL, 'b'],
    ['c', 'd'],
  ]);
  assert.deepEqual(comicSize(four), { width: 652, height: 492 });
  assert.deepEqual(
    panelFrames(four).map(({ x, y }) => [x, y]),
    [
      [0, 0],
      [332, 0],
      [0, 252],
      [332, 252],
    ],
  );
  assert.deepEqual(first.rows, [[FIRST_PANEL]]);
});

void test('inserting into an earlier panel reflows only the affected row or later rows', () => {
  const layout = { ...first, rows: [[FIRST_PANEL, 'b'], ['c']] };
  const right = insertPanel(layout, FIRST_PANEL, 'duplicate', 'new')!;
  assert.deepEqual(right.rows, [[FIRST_PANEL, 'new', 'b'], ['c']]);
  assert.equal(right.rows[1], layout.rows[1]);
  const down = insertPanel(layout, 'b', 'below', 'new')!;
  assert.deepEqual(down.rows, [[FIRST_PANEL, 'b'], ['new'], ['c']]);
  assert.deepEqual(panelFrames({ ...down, gutter: 0 }).at(-1), {
    id: 'c',
    x: 0,
    y: 480,
    width: 320,
    height: 240,
  });
});

void test('layout limits allow filling a short row on a page already at maximum width', () => {
  const layout = { ...first, panelWidth: 4090, rows: [[FIRST_PANEL, 'b'], ['c']] };
  assert.equal(maxComicGutter(layout), 12);
  assert.equal(insertPanel(layout, 'b', 'duplicate', 'wide'), null);
  assert.ok(insertPanel(layout, 'c', 'right', 'fits'));
  assert.equal(insertPanel(layout, 'unknown', 'below', 'missing'), null);
  assert.equal(insertPanel({ ...first, panelHeight: 4096 }, FIRST_PANEL, 'below', 'tall'), null);
});

void test('duplicate right copies editable local geometry and remaps groups across layer types', () => {
  const caption: TextElement = {
    id: 'text-a',
    type: 'text',
    text: 'Hello',
    x: 11,
    y: 22,
    width: 95,
    fontSize: 24,
    fontFamily: 'Impact',
    fontWeight: 'bold',
    align: 'center',
    allCaps: true,
    fill: 'white',
    stroke: 'black',
    strokeWidth: 2,
    groupId: 'shared',
    zIndex: 8,
  };
  const image: ImageElement = {
    id: 'image-a',
    type: 'image',
    image: {} as HTMLCanvasElement,
    x: 3,
    y: 5,
    width: 30,
    height: 40,
    crop: { x: 1, y: 2, width: 15, height: 20 },
    scaleX: -1,
    opacity: 0.5,
    rotation: 20,
    groupId: 'shared',
    zIndex: 4,
  };
  const stroke: LineElement = {
    id: 'line-a',
    type: 'line',
    points: [1, 2, 3, 4],
    color: 'red',
    strokeWidth: 2,
    smoothing: 0,
    zIndex: 6,
  };
  const copy = duplicatePanelLayers(
    FIRST_PANEL,
    'new',
    [caption, { ...caption, id: 'other', panelId: 'elsewhere' }],
    [image],
    [stroke],
  );
  assert.equal(copy.texts.length, 1);
  assert.equal(copy.texts[0].groupId, copy.images[0].groupId);
  assert.notEqual(copy.texts[0].groupId, caption.groupId);
  for (const [clone, original] of [
    [copy.texts[0], caption],
    [copy.images[0], image],
    [copy.lines[0], stroke],
  ] as const) {
    assert.equal(clone.panelId, 'new');
    assert.notEqual(clone.id, original.id);
    assert.equal(clone.zIndex, original.zIndex);
  }
  assert.equal(copy.images[0].image, image.image);
  assert.deepEqual(copy.images[0].crop, image.crop);
  copy.images[0].crop.x = 99;
  copy.lines[0].points[0] = 42;
  copy.texts[0].text = 'Next panel';
  assert.equal(image.crop.x, 1);
  assert.equal(stroke.points[0], 1);
  assert.equal(caption.text, 'Hello');
  const second = duplicatePanelLayers('new', 'another', copy.texts, copy.images, copy.lines);
  assert.notEqual(second.images[0].groupId, copy.images[0].groupId);
  assert.equal(second.texts[0].text, 'Next panel');
});
