import type {
  CanvasState,
  ComicLayout,
  CropRect,
  TextElement,
  ImageElement,
  LineElement,
} from './types';

export type PanelAction = 'right' | 'below' | 'duplicate';
export interface PanelFrame extends CropRect {
  id: string;
}
export const FIRST_PANEL = 'panel-original';
export const MAX_CANVAS_SIZE = 8192;
const COMIC_PANEL_STROKE = 4;

// The stroke is centered on its rect. Inset that rect by half the stroke and
// keep artwork inside the far edge, so the panel clip neither crops the border
// nor lets the border paint over the art.
export function comicPanelBorder(width: number, height: number) {
  const inset = COMIC_PANEL_STROKE / 2;
  return {
    x: inset,
    y: inset,
    width: Math.max(0, width - COMIC_PANEL_STROKE),
    height: Math.max(0, height - COMIC_PANEL_STROKE),
    strokeWidth: COMIC_PANEL_STROKE,
  };
}

export function comicPanelContentClip(width: number, height: number) {
  return {
    clipX: COMIC_PANEL_STROKE,
    clipY: COMIC_PANEL_STROKE,
    clipWidth: Math.max(0, width - COMIC_PANEL_STROKE * 2),
    clipHeight: Math.max(0, height - COMIC_PANEL_STROKE * 2),
  };
}

export const initialLayout = (canvas: CanvasState): ComicLayout => ({
  rows: [[FIRST_PANEL]],
  panelWidth: canvas.width,
  panelHeight: canvas.height,
  gutter: 12,
});

export const panelFrames = (layout: ComicLayout): PanelFrame[] =>
  layout.rows.flatMap((row, y) =>
    row.map((id, x) => ({
      id,
      x: x * (layout.panelWidth + layout.gutter),
      y: y * (layout.panelHeight + layout.gutter),
      width: layout.panelWidth,
      height: layout.panelHeight,
    })),
  );

export function comicSize(layout: ComicLayout) {
  const columns = Math.max(...layout.rows.map((row) => row.length));
  return {
    width: columns * layout.panelWidth + (columns - 1) * layout.gutter,
    height: layout.rows.length * layout.panelHeight + (layout.rows.length - 1) * layout.gutter,
  };
}

export function canInsertPanel(layout: ComicLayout, source: string, action: PanelAction) {
  const row = layout.rows.find((row) => row.includes(source));
  if (!row) return false;
  const columns = Math.max(
    ...layout.rows.map((item) => item.length),
    row.length + (action === 'below' ? 0 : 1),
  );
  const rows = layout.rows.length + (action === 'below' ? 1 : 0);
  return (
    columns * layout.panelWidth + (columns - 1) * layout.gutter <= MAX_CANVAS_SIZE &&
    rows * layout.panelHeight + (rows - 1) * layout.gutter <= MAX_CANVAS_SIZE
  );
}

export function insertPanel(
  layout: ComicLayout,
  source: string,
  action: PanelAction,
  id: string,
): ComicLayout | null {
  const rowIndex = layout.rows.findIndex((row) => row.includes(source));
  if (!canInsertPanel(layout, source, action)) return null;
  const rows = [...layout.rows];
  if (action === 'below') rows.splice(rowIndex + 1, 0, [id]);
  else {
    const row = [...rows[rowIndex]];
    row.splice(row.indexOf(source) + 1, 0, id);
    rows[rowIndex] = row;
  }
  return { ...layout, rows };
}

export function duplicatePanelLayers(
  source: string,
  destination: string,
  texts: TextElement[],
  images: ImageElement[],
  lines: LineElement[],
) {
  const groups = new Map<string, string>();
  const fromSource = (layer: { panelId?: string }) => (layer.panelId ?? FIRST_PANEL) === source;
  const clone = <T extends ImageElement | TextElement>(item: T): T => {
    let groupId = item.groupId;
    if (groupId) {
      if (!groups.has(groupId)) groups.set(groupId, `group-${crypto.randomUUID()}`);
      groupId = groups.get(groupId);
    }
    return { ...item, id: `${item.type}-${crypto.randomUUID()}`, panelId: destination, groupId };
  };
  return {
    texts: texts.filter(fromSource).map(clone),
    images: images
      .filter(fromSource)
      .map((image) => ({ ...clone(image), crop: { ...image.crop } })),
    lines: lines.filter(fromSource).map((line) => ({
      ...line,
      id: `line-${crypto.randomUUID()}`,
      panelId: destination,
      points: [...line.points],
    })),
  };
}

export function maxComicGutter(layout: ComicLayout): number {
  const columns = Math.max(...layout.rows.map((row) => row.length));
  const rows = layout.rows.length;
  return Math.floor(
    Math.min(
      columns > 1
        ? (MAX_CANVAS_SIZE - columns * layout.panelWidth) / (columns - 1)
        : MAX_CANVAS_SIZE,
      rows > 1 ? (MAX_CANVAS_SIZE - rows * layout.panelHeight) / (rows - 1) : MAX_CANVAS_SIZE,
    ),
  );
}
