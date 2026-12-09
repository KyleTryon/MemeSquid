import { applyZIndexes } from './layerOrder';
import type { ImageElement, LineElement, TextElement } from './types';

type EditorObject = ImageElement | TextElement;
type CanvasLayer = EditorObject | LineElement;

interface ObjectGroup {
  id: string;
  type: 'group';
  members: EditorObject[];
  zIndex?: number;
}

export const getObjectLayers = (sortedLayers: readonly CanvasLayer[]) => {
  const result: (CanvasLayer | ObjectGroup)[] = [];
  const groups = new Map<string, ObjectGroup>();
  for (const layer of sortedLayers) {
    if (layer.type === 'line' || !layer.groupId) {
      result.push(layer);
      continue;
    }
    let group = groups.get(layer.groupId);
    if (!group) {
      group = { id: layer.groupId, type: 'group', members: [], zIndex: layer.zIndex };
      groups.set(group.id, group);
      result.push(group);
    }
    group.members.push(layer);
  }
  return result;
};

export const layerMemberIds = (layer: CanvasLayer | ObjectGroup): string[] =>
  layer.type === 'group' ? layer.members.map((member) => member.id) : [layer.id];

// Collect the selection at its frontmost member, retaining its internal stacking order.
export const getGroupedOrder = (sorted: readonly CanvasLayer[], selected: ReadonlySet<string>) => {
  const members = sorted.filter((layer) => selected.has(layer.id));
  const top = members.at(-1);
  const order = sorted.flatMap((layer) =>
    layer === top ? members : selected.has(layer.id) ? [] : [layer],
  );
  return new Map(order.map((layer, index) => [layer.id, index + 1]));
};

export const groupObjects = <T extends EditorObject>(
  items: T[],
  selected: ReadonlySet<string>,
  groupId: string,
  order: ReadonlyMap<string, number>,
): T[] =>
  applyZIndexes(items, order).map((item) => (selected.has(item.id) ? { ...item, groupId } : item));

export const ungroupObjects = <T extends EditorObject>(items: T[], groupId: string): T[] =>
  items.map((item) => (item.groupId === groupId ? { ...item, groupId: undefined } : item));
