import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import { flushSync } from 'react-dom';
import {
  Stage,
  Layer,
  Group,
  Image as KonvaImage,
  Text,
  Transformer,
  Line as KonvaLine,
  Rect,
  Circle,
} from 'react-konva';
import { Html } from 'react-konva-utils';
import Konva from 'konva';
import {
  Link as LinkIcon,
  Type,
  Download,
  Trash2,
  Settings2,
  ChevronDown,
  Undo2,
  Redo2,
  Pencil,
  MousePointer2,
  HelpCircle,
  X,
  Copy,
  Image as ImageIcon,
  ImagePlus,
  Wand2,
  Loader2,
  Globe2,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  Plus,
  LayoutPanelTop,
  PanelsTopLeft,
  Check,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Smartphone,
  Share2,
  SquarePlus,
  Crop as CropIcon,
  Images as TemplateLibraryIcon,
  Bold,
  CaseUpper,
  Layers3,
  Group as GroupIcon,
  Ungroup,
} from 'lucide-react';
import {
  type TextElement,
  type ImageElement,
  type LineElement,
  type CanvasState,
  type CanvasFill,
  type CropRect,
} from './types';
import { constrainImageTransform, getCenteredImageFlip } from './imageTransforms';
import type { TransformAxis, TransformBox } from './imageTransforms';
import {
  applyImageCrop,
  areCropRectsEqual,
  clampCropRect,
  createCanvasCropProjection,
  createImageCropProjection,
  fitCropToAspectRatio,
  getCropAspectRatio,
  getFullCrop,
  getImageSourceSize,
  roundCropRect,
} from './cropGeometry';
import {
  STAGE_BLEED_CSS,
  clampZoom,
  getEnabledTransformerAnchors,
  getLogicalPointAtClientPosition,
  getImageActionsPosition,
  getPinchZoom,
  getPointCenter,
  getPointDistance,
  getScrollDeltaForLogicalPoint,
  getStageViewportMetrics,
  getTransformerHandleMetrics,
  type StageViewportMetrics,
  type ViewportPoint,
} from './canvasViewport';
import { patchItemById, removeItemById, updateItemById } from './collectionUtils';
import { appendDrawPoint, createDrawStroke, finishDrawStroke, type DrawStroke } from './drawing';
import {
  applyZIndexes,
  getLayerOrderAvailability,
  getTopZIndex,
  reorderLayer,
  sortLayers,
  type LayerOrderAction,
} from './layerOrder';
import {
  getGroupedOrder,
  getObjectLayers,
  layerMemberIds,
  groupObjects,
  ungroupObjects,
} from './objectGroups';
import {
  comicPanelBorder,
  comicPanelContentClip,
  comicSize,
  maxComicGutter,
  duplicatePanelLayers,
  FIRST_PANEL,
  initialLayout,
  insertPanel,
  MAX_CANVAS_SIZE,
  panelFrames,
  type PanelAction,
} from './comicPanels';
import {
  boundsCenter,
  elementCenter,
  elementPositionForCenter,
  scaleImageAround,
  scaleTextAround,
  type ImageScaleBasis,
  type TextScaleBasis,
} from './selectionScale';
import { ComicPanelControls, ComicPanelEdges } from './ComicPanelControls';
import { LayerContextMenu, type LayerContextMenuState } from './LayerContextMenu';
import {
  TEXT_ELEMENT_CLIPBOARD_TYPE,
  copyTextElement,
  readCopiedTextElement,
  createPastedTextElement,
} from './textClipboard';
import type { ItemPatch } from './collectionUtils';
import { useAxisLockedDrag, useIsCoarsePointer, useSelectedTransformer } from './konvaInteractions';
import { usePwaInstall } from './usePwaInstall';
import { ColorPicker } from './ColorPicker';
import { NumericInput } from './NumericInput';
import { SliderControl } from './SliderControl';
import type { CatalogTemplate } from './templateCatalog/catalog';
import { useDialogFocus } from './useDialogFocus';
import { useFeedback } from './useFeedback';
import { FeedbackNotice } from './FeedbackNotice';
import { CropOverlay } from './CropOverlay';
import { CropProperties } from './CropProperties';
import type { CropAspect } from './cropGeometry';
import { readImageFile, downloadImage, copyCanvasToClipboard } from './imageFiles';

const TemplateLibraryDialog = React.lazy(() => import('./TemplateLibraryDialog'));

const round2 = (num: number) => Math.round(num * 100) / 100;

const isTextEditingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || Boolean(target.closest('input, textarea, select')));

const getFlippedImage = (image: ImageElement, axis: TransformAxis): ImageElement => {
  const transform = getCenteredImageFlip(image, axis);
  return {
    ...image,
    ...transform,
    x: round2(transform.x),
    y: round2(transform.y),
    scaleX: round2(transform.scaleX),
    scaleY: round2(transform.scaleY),
  };
};

const toKonvaElementData = <T extends object>(
  element: T,
): Omit<T, 'zIndex' | 'groupId' | 'panelId'> => {
  const data = { ...element };
  Reflect.deleteProperty(data, 'zIndex');
  Reflect.deleteProperty(data, 'groupId');
  Reflect.deleteProperty(data, 'panelId');
  return data;
};

const BACKGROUND_REMOVAL_ERROR = 'Background removal failed. Your image is unchanged. Try again.';

const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
const IMAGE_ACCEPT = IMAGE_MIME_TYPES.join(',');
const isSupportedImageMimeType = (mimeType: string) =>
  IMAGE_MIME_TYPES.some((validType) => validType === mimeType);

const ALIGNMENT_OPTIONS = [
  { value: 'tl', label: 'Top left' },
  { value: 'tc', label: 'Top center' },
  { value: 'tr', label: 'Top right' },
  { value: 'ml', label: 'Middle left' },
  { value: 'mc', label: 'Center' },
  { value: 'mr', label: 'Middle right' },
  { value: 'bl', label: 'Bottom left' },
  { value: 'bc', label: 'Bottom center' },
  { value: 'br', label: 'Bottom right' },
] as const;

type AlignmentPosition = (typeof ALIGNMENT_OPTIONS)[number]['value'];
type EditorTool = 'select' | 'draw';
type CanvasSide = 'top' | 'right' | 'bottom' | 'left';
type CanvasAnchor = AlignmentPosition;
type ExpansionMode = 'blank' | 'text' | 'image';
type CanvasPointerEvent = Konva.KonvaEventObject<MouseEvent | TouchEvent>;

interface EditorSnapshot {
  canvas: CanvasState | null;
  texts: TextElement[];
  lines: LineElement[];
  images: ImageElement[];
}

const areEditorSnapshotsEqual = (first: EditorSnapshot, second: EditorSnapshot): boolean => {
  const textsEqual = JSON.stringify(first.texts) === JSON.stringify(second.texts);
  const canvasEqual = JSON.stringify(first.canvas) === JSON.stringify(second.canvas);
  const linesEqual = JSON.stringify(first.lines) === JSON.stringify(second.lines);
  const imagesEqual =
    first.images.length === second.images.length &&
    first.images.every((image, index) => image.image === second.images[index].image) &&
    JSON.stringify(first.images.map((image) => ({ ...image, image: null }))) ===
      JSON.stringify(second.images.map((image) => ({ ...image, image: null })));

  return textsEqual && canvasEqual && linesEqual && imagesEqual;
};

interface ExpansionDraft {
  side: CanvasSide;
  mode: ExpansionMode;
  size: number;
  fill: CanvasFill;
}

interface BottomSheetDragHandlers {
  dragOffset: number;
  isDragging: boolean;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => void;
  onLostPointerCapture: (event: React.PointerEvent<HTMLDivElement>) => void;
}

const BOTTOM_SHEET_DISMISS_DISTANCE = 96;

const useBottomSheetDrag = (onClose: () => void): BottomSheetDragHandlers => {
  const pointerIdRef = useRef<number | null>(null);
  const startYRef = useRef(0);
  const dragOffsetRef = useRef(0);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const resetDrag = useCallback(() => {
    pointerIdRef.current = null;
    dragOffsetRef.current = 0;
    setDragOffset(0);
    setIsDragging(false);
  }, []);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (window.matchMedia('(min-width: 768px)').matches) return;
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    if (event.target instanceof HTMLElement && event.target.closest('button')) return;

    pointerIdRef.current = event.pointerId;
    startYRef.current = event.clientY;
    dragOffsetRef.current = 0;
    setIsDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }, []);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== event.pointerId) return;

    const nextOffset = Math.max(0, event.clientY - startYRef.current);
    dragOffsetRef.current = nextOffset;
    setDragOffset(nextOffset);
  }, []);

  const finishDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (pointerIdRef.current !== event.pointerId) return;

      const shouldClose = dragOffsetRef.current >= BOTTOM_SHEET_DISMISS_DISTANCE;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      resetDrag();
      if (shouldClose) onClose();
    },
    [onClose, resetDrag],
  );

  return {
    dragOffset,
    isDragging,
    onPointerDown,
    onPointerMove,
    onPointerUp: finishDrag,
    onPointerCancel: finishDrag,
    onLostPointerCapture: finishDrag,
  };
};

const getBottomSheetStyle = (dragOffset: number): React.CSSProperties =>
  ({ '--sheet-drag-offset': `${dragOffset}px` }) as React.CSSProperties;

interface BottomSheetDragHandleProps {
  drag: BottomSheetDragHandlers;
  className?: string;
  pillClassName?: string;
  children?: React.ReactNode;
}

const BottomSheetDragHandle = memo(
  ({ drag, className, pillClassName, children }: BottomSheetDragHandleProps) => (
    <div
      className={`touch-none select-none ${className ?? ''}`}
      onPointerDown={drag.onPointerDown}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerUp}
      onPointerCancel={drag.onPointerCancel}
      onLostPointerCapture={drag.onLostPointerCapture}
    >
      <div
        className={`flex h-6 items-center justify-center ${pillClassName ?? ''}`}
        aria-hidden="true"
      >
        <span className="h-1 w-9 rounded-full bg-border-emphasis" />
      </div>
      {children}
    </div>
  ),
);

interface MobileDialogSheetProps {
  id: string;
  title: string;
  description: string;
  isOpen: boolean;
  onClose: () => void;
  dialogRef: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
  feedback: React.ReactNode;
}

const MobileDialogSheet = memo(
  ({
    id,
    title,
    description,
    isOpen,
    onClose,
    dialogRef,
    children,
    feedback,
  }: MobileDialogSheetProps) => {
    const drag = useBottomSheetDrag(onClose);
    const titleId = `${id}-title`;

    return (
      <div data-sheet-open={isOpen} className="mobile-sheet-overlay fixed inset-0 z-[60] md:hidden">
        <button
          type="button"
          className={`mobile-sheet-backdrop absolute inset-0 h-full w-full bg-overlay/60 ${isOpen ? 'opacity-100' : 'opacity-0'}`}
          onClick={onClose}
          aria-label={`Close ${title.toLowerCase()}`}
          tabIndex={-1}
        />
        <div
          ref={dialogRef}
          id={id}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-hidden={!isOpen}
          tabIndex={-1}
          data-sheet-open={isOpen}
          data-sheet-dragging={drag.isDragging}
          style={getBottomSheetStyle(drag.dragOffset)}
          className="mobile-bottom-sheet mobile-sheet absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-border bg-background px-4 pb-4 shadow-lg"
        >
          <BottomSheetDragHandle drag={drag}>
            <div className="flex items-center justify-between pb-3">
              <div>
                <h2 id={titleId} className="text-base font-semibold text-content-strong">
                  {title}
                </h2>
                <p className="text-xs text-content-muted">{description}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={`Close ${title.toLowerCase()}`}
                className="dialog-close-button bg-surface"
              >
                <X size={18} />
              </button>
            </div>
          </BottomSheetDragHandle>
          {isOpen && feedback}
          {children}
        </div>
      </div>
    );
  },
);

interface CanvasPinchGesture {
  kind: 'canvas';
  focalPoint: ViewportPoint;
  initialDistance: number;
  initialZoom: number;
}

interface ImagePinchGesture {
  kind: 'image';
  elementId: string;
  initialDistance: number;
  initialScaleX: number;
  initialScaleY: number;
  width: number;
  height: number;
  rotation: number;
  center: ViewportPoint;
}

interface TextPinchGesture {
  kind: 'text';
  elementId: string;
  initialDistance: number;
  initialFontSize: number;
  initialStrokeWidth: number;
  width: number;
  height: number;
  rotation: number;
  center: ViewportPoint;
}

interface SelectionPinchGesture {
  kind: 'selection';
  initialDistance: number;
  origin: ViewportPoint;
  members: (
    | (ImageScaleBasis & { kind: 'image'; id: string })
    | (TextScaleBasis & { kind: 'text'; id: string })
  )[];
}

type PinchGesture =
  CanvasPinchGesture | ImagePinchGesture | TextPinchGesture | SelectionPinchGesture;

type CropSession = ({ kind: 'image'; targetId: string } | { kind: 'canvas' }) & {
  draft: CropRect;
  aspect: CropAspect;
};

interface ImagePlacement {
  x: number;
  y: number;
  width: number;
  height: number;
}

type ImageLoadMode = 'start-project' | 'add-layer';

type ImageGeometry = Pick<ImageElement, 'x' | 'y' | 'width' | 'height'>;
type ImageNodeData = Pick<
  ImageElement,
  'id' | 'image' | 'x' | 'y' | 'width' | 'height' | 'scaleX' | 'scaleY' | 'rotation'
>;

const getImageNodeData = (image: ImageElement): ImageNodeData => ({
  id: image.id,
  image: image.image,
  x: image.x,
  y: image.y,
  width: image.width,
  height: image.height,
  scaleX: image.scaleX,
  scaleY: image.scaleY,
  rotation: image.rotation,
});

const createImageElement = (
  image: ImageElement['image'],
  geometry: ImageGeometry,
): ImageElement => ({
  id: `image-${crypto.randomUUID()}`,
  type: 'image',
  image,
  ...geometry,
  crop: getFullCrop(getImageSourceSize(image)),
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  zIndex: Date.now(),
});

const CANVAS_ID = 'canvas';
const MIN_CANVAS_SIZE = 64;
// The click or tap that completes a cross-panel press still carries Shift or
// multi-select, and a touch can also synthesize a click. Ignore that follow-up
// long enough to cover both, then allow a later click to toggle.
const CROSS_PANEL_SELECT_CLICK_MS = 500;

const MIN_CANVAS_ZOOM = 0.05;
const MAX_CANVAS_ZOOM = 4;
const ZOOM_LEVELS = [0.05, 0.1, 0.125, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4] as const;

const getTouchPoint = (touch: Touch): ViewportPoint => ({
  x: touch.clientX,
  y: touch.clientY,
});

const getPinchScale = (initialDistance: number, currentDistance: number): number => {
  if (initialDistance <= 0 || currentDistance <= 0) return 1;
  return clampZoom(currentDistance / initialDistance, 0.1, 10);
};

const createTextElement = (
  text: string,
  x: number,
  y: number,
  width?: number,
  fontSize: number = 40,
  style?: Partial<
    Pick<
      TextElement,
      | 'fill'
      | 'stroke'
      | 'strokeWidth'
      | 'fontFamily'
      | 'fontWeight'
      | 'allCaps'
      | 'align'
      | 'shadowColor'
      | 'shadowBlur'
      | 'shadowOffsetX'
      | 'shadowOffsetY'
      | 'shadowOpacity'
    >
  >,
): TextElement => ({
  id: `text-${crypto.randomUUID()}`,
  type: 'text',
  text,
  x,
  y,
  width,
  fontSize,
  fill: '#ffffff',
  stroke: '#000000',
  strokeWidth: 2,
  fontFamily: 'Impact, sans-serif',
  fontWeight: 'bold',
  allCaps: true,
  align: 'center',
  rotation: 0,
  shadowColor: '#000000',
  shadowBlur: 0,
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  shadowOpacity: 1,
  zIndex: Date.now(),
  ...style,
});

const getTextStyle = (
  text: TextElement,
): Pick<
  TextElement,
  | 'fill'
  | 'stroke'
  | 'strokeWidth'
  | 'fontFamily'
  | 'fontWeight'
  | 'allCaps'
  | 'align'
  | 'shadowColor'
  | 'shadowBlur'
  | 'shadowOffsetX'
  | 'shadowOffsetY'
  | 'shadowOpacity'
> => ({
  fill: text.fill,
  stroke: text.stroke,
  strokeWidth: text.strokeWidth,
  fontFamily: text.fontFamily,
  fontWeight: text.fontWeight,
  allCaps: text.allCaps,
  align: text.align,
  shadowColor: text.shadowColor,
  shadowBlur: text.shadowBlur,
  shadowOffsetX: text.shadowOffsetX,
  shadowOffsetY: text.shadowOffsetY,
  shadowOpacity: text.shadowOpacity,
});

type BackgroundRemovalState =
  | { status: 'idle' }
  | { status: 'warning'; targetId: string }
  | { status: 'downloading'; targetId: string; progress: number }
  | { status: 'processing'; targetId: string };

interface PendingBackgroundRemoval {
  id: string;
  imageUrl: string;
  originalUrl: string;
}

type BackgroundRemovalWorkerResponse =
  | { type: 'PROGRESS'; data: { status: string; loaded: number; total: number } }
  | { type: 'INIT_DONE' }
  | {
      type: 'RESULT';
      data: {
        id: string;
        maskData: Uint8Array | Float32Array;
        width: number;
        height: number;
        channels: number;
      };
    }
  | { type: 'ERROR'; data: string };

interface EditorThemeColors {
  accent: string;
  canvasDim: string;
  onAccent: string;
}

let cachedEditorThemeColors: EditorThemeColors | null = null;

const getEditorThemeColors = (): EditorThemeColors => {
  if (cachedEditorThemeColors) return cachedEditorThemeColors;

  const styles = getComputedStyle(document.documentElement);
  const readToken = (token: '--color-accent-hover' | '--color-canvas-dim' | '--color-on-accent') =>
    styles.getPropertyValue(token).trim();

  cachedEditorThemeColors = {
    accent: readToken('--color-accent-hover'),
    canvasDim: readToken('--color-canvas-dim'),
    onAccent: readToken('--color-on-accent'),
  };
  return cachedEditorThemeColors;
};

const SquidMark = ({ className = '' }: { className?: string }) => (
  <svg
    aria-hidden="true"
    className={className}
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d="M11 25.5C11 15.3 16.5 8 24 8s13 7.3 13 17.5V29H11v-3.5Z" fill="currentColor" />
    <path
      d="M15 27v4.5c0 3.6-2 5.5-5 5.5M21 27v7c0 3-1.5 5-4 6M27 27v7c0 3 1.5 5 4 6M33 27v4.5c0 3.6 2 5.5 5 5.5"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinecap="round"
    />
    <circle cx="19" cy="21" r="2.25" fill="var(--color-background)" />
    <circle cx="29" cy="21" r="2.25" fill="var(--color-background)" />
    <path
      d="M20 25.5c1.2 1 2.5 1.5 4 1.5s2.8-.5 4-1.5"
      stroke="var(--color-background)"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <circle cx="34.5" cy="13.5" r="3.5" fill="var(--color-brand-detail)" />
  </svg>
);

// Desktop toolbar buttons keep 44px touch targets and compact for mouse input.
const TOOLBAR_BUTTON_CLASS =
  'h-11 w-11 items-center justify-center rounded-md transition-colors disabled:cursor-not-allowed disabled:opacity-40 pointer-fine:h-10 pointer-fine:w-10';
const TOOLBAR_BUTTON_IDLE_CLASS = 'text-content-muted hover:bg-surface hover:text-content-strong';
const TOOLBAR_BUTTON_ACTIVE_CLASS = 'bg-accent/15 text-accent-hover';

const CanvasAlignmentControl = ({
  onAlign,
}: {
  onAlign: (position: AlignmentPosition) => void;
}) => (
  <div className="mt-1 grid w-fit grid-cols-3 gap-1" role="group" aria-label="Align to canvas">
    {ALIGNMENT_OPTIONS.map(({ value, label }) => (
      <button
        key={value}
        type="button"
        onClick={() => onAlign(value)}
        className="flex h-11 w-11 items-center justify-center rounded-md border border-border text-content-subtle hover:border-accent hover:bg-accent/10 hover:text-accent-hover pointer-fine:h-9 pointer-fine:w-9 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent transition-colors"
        aria-label={label}
        title={label}
      >
        <span className="h-2 w-2 rounded-full bg-current" />
      </button>
    ))}
  </div>
);

const App = () => {
  const [canvas, setCanvas] = useState<CanvasState | null>(null);
  const [images, setImages] = useState<ImageElement[]>([]);
  const [texts, setTexts] = useState<TextElement[]>([]);
  const [lines, setLines] = useState<LineElement[]>([]);
  const [panelId, setPanelId] = useState(FIRST_PANEL);
  const [showComicTools, setShowComicTools] = useState(false);
  const layout = useMemo(() => (canvas ? (canvas.comic ?? initialLayout(canvas)) : null), [canvas]);
  const frames = useMemo(() => (layout ? panelFrames(layout) : []), [layout]);
  const activePanel = frames.find((frame) => frame.id === panelId) ?? frames[0];
  const activePanelId = activePanel?.id ?? FIRST_PANEL;
  const [selection, setSelection] = useState<string[]>([]);
  const [multiSelect, setMultiSelect] = useState(false);
  const setSelectedId = useCallback((id: string | null) => {
    setSelection(id ? [id] : []);
    setMultiSelect(false);
  }, []);
  const canvasLayers = useMemo(
    () => sortLayers([...images, ...texts, ...lines]),
    [images, texts, lines],
  );
  const layersByPanel = useMemo(() => {
    const result = new Map<string, typeof canvasLayers>();
    for (const layer of canvasLayers) {
      const id = layer.panelId ?? FIRST_PANEL;
      const list = result.get(id);
      if (list) list.push(layer);
      else result.set(id, [layer]);
    }
    return result;
  }, [canvasLayers]);
  const layerUnits = useMemo(
    () => getObjectLayers(layersByPanel.get(activePanelId) ?? []),
    [activePanelId, layersByPanel],
  );
  const allElements = useMemo(
    () => layerUnits.filter((layer) => layer.type !== 'line'),
    [layerUnits],
  );
  const selectedUnits = useMemo(() => {
    const ids = new Set(selection);
    return allElements.filter((layer) => layerMemberIds(layer).some((id) => ids.has(id)));
  }, [selection, allElements]);
  const selectedMembers = useMemo(() => selectedUnits.flatMap(layerMemberIds), [selectedUnits]);
  const selectedId = selection.includes(CANVAS_ID)
    ? CANVAS_ID
    : selectedUnits.length === 1
      ? selectedUnits[0].id
      : null;
  const selectedGroup =
    selectedUnits.length === 1 && selectedUnits[0].type === 'group' ? selectedUnits[0] : null;

  const layerById = useMemo(() => {
    const result = new Map<string, (typeof allElements)[number]>();
    for (const unit of allElements) {
      result.set(unit.id, unit);
      if (unit.type === 'group') {
        for (const member of unit.members) result.set(member.id, unit);
      }
    }
    return result;
  }, [allElements]);

  const selectLayer = (id: string, additive: boolean) => {
    const unit = layerById.get(id);
    if (!unit) return;
    const members = layerMemberIds(unit);
    if (!additive) {
      setSelectedId(members[0]);
      return;
    }
    const current = new Set(selectedMembers);
    const remove = current.has(members[0]);
    for (const member of members) {
      if (remove) current.delete(member);
      else current.add(member);
    }
    setSelection([...current]);
  };
  const selectFromPointer = (id: string, additive: boolean) => {
    const pending = crossPanelSelectRef.current;
    if (pending?.id === id && performance.now() < pending.until) return;
    crossPanelSelectRef.current = null;
    selectLayer(id, additive);
  };
  const [canvasResizeAnchor, setCanvasResizeAnchor] = useState<CanvasAnchor>('tl');
  const [expansionDraft, setExpansionDraft] = useState<ExpansionDraft | null>(null);
  const [cropSession, setCropSession] = useState<CropSession | null>(null);
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [fitZoom, setFitZoom] = useState(1);
  const [isFitZoom, setIsFitZoom] = useState(true);
  const [isZoomHudVisible, setIsZoomHudVisible] = useState(false);

  const [tool, setTool] = useState<EditorTool>('select');
  const [drawColor, setDrawColor] = useState('#ff0000');
  const [drawWidth, setDrawWidth] = useState(5);
  const [drawOpacity, setDrawOpacity] = useState(100);
  const [drawSmoothing, setDrawSmoothing] = useState(50);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isStartOverOpen, setIsStartOverOpen] = useState(false);
  const [isTemplateLibraryOpen, setIsTemplateLibraryOpen] = useState(false);
  const [loadingTemplateId, setLoadingTemplateId] = useState<string | null>(null);
  const [isMobilePropsOpen, setIsMobilePropsOpen] = useState(false);
  const [isMobileAddOpen, setIsMobileAddOpen] = useState(false);
  const [isMobileLayersOpen, setIsMobileLayersOpen] = useState(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const { notice, notify, dismissNotice, runWithFeedback } = useFeedback();
  const lastTextPasteRef = useRef<{ serialized: string; offset: number } | null>(null);
  const { canInstall, dismissInstallHelp, install, installMode, isAppleMobile, isInstallHelpOpen } =
    usePwaInstall();
  const addImageInputRef = useRef<HTMLInputElement | null>(null);
  const textContentRef = useRef<HTMLTextAreaElement | null>(null);
  const canvasAreaRef = useRef<HTMLElement | null>(null);
  const canvasViewportRef = useRef<HTMLDivElement | null>(null);
  const exportMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const expansionSideRef = useRef<CanvasSide | null>(null);
  const pendingImagePlacementRef = useRef<ImagePlacement | null>(null);
  const brushCursorRef = useRef<HTMLDivElement | null>(null);
  const activeDrawStrokeRef = useRef<DrawStroke | null>(null);
  const canvasPinchGestureRef = useRef<PinchGesture | null>(null);
  const crossPanelSelectRef = useRef<{ id: string; until: number } | null>(null);
  const suppressSingleTouchRef = useRef(false);
  const gestureFrameRef = useRef<number | null>(null);
  const zoomHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const closeAbout = useCallback(() => setIsAboutOpen(false), []);
  const closeStartOver = useCallback(() => setIsStartOverOpen(false), []);
  const closeMobileAdd = useCallback(() => setIsMobileAddOpen(false), []);
  const closeMobileProps = useCallback(() => setIsMobilePropsOpen(false), []);
  const openMobileProps = useCallback(() => {
    if (window.matchMedia('(max-width: 767px)').matches) setIsMobilePropsOpen(true);
  }, []);

  useEffect(() => {
    const desktopLayout = window.matchMedia('(min-width: 768px)');
    const closeMobileSheets = () => {
      if (!desktopLayout.matches) return;
      setIsMobileAddOpen(false);
      setIsMobileLayersOpen(false);
      setIsMobilePropsOpen(false);
    };
    desktopLayout.addEventListener('change', closeMobileSheets);
    return () => desktopLayout.removeEventListener('change', closeMobileSheets);
  }, []);
  const closeMobileLayers = useCallback(() => setIsMobileLayersOpen(false), []);
  const closeTemplateLibrary = useCallback(() => {
    if (loadingTemplateId) return;
    setIsTemplateLibraryOpen(false);
  }, [loadingTemplateId]);
  const cancelExpansion = useCallback(() => {
    const side = expansionSideRef.current;
    setExpansionDraft(null);
    window.requestAnimationFrame(() => {
      const controls = document.querySelectorAll<HTMLElement>(`[data-canvas-edge="${side}"]`);
      Array.from(controls)
        .find((control) => control.checkVisibility())
        ?.focus({ preventScroll: true });
    });
  }, []);
  const aboutDialogRef = useDialogFocus(isAboutOpen, closeAbout);
  const startOverDialogRef = useDialogFocus(isStartOverOpen, closeStartOver);
  const installHelpDialogRef = useDialogFocus(isInstallHelpOpen, dismissInstallHelp);
  const mobileAddDialogRef = useDialogFocus(isMobileAddOpen, closeMobileAdd);
  const mobilePropsDialogRef = useDialogFocus<HTMLElement>(isMobilePropsOpen, closeMobileProps);
  const mobileLayersDialogRef = useDialogFocus(isMobileLayersOpen, closeMobileLayers);
  const mobilePropsSheetDrag = useBottomSheetDrag(closeMobileProps);

  const showZoomHud = useCallback(() => {
    if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current);
    setIsZoomHudVisible(true);
    zoomHudTimerRef.current = setTimeout(() => {
      setIsZoomHudVisible(false);
      zoomHudTimerRef.current = null;
    }, 700);
  }, []);

  useEffect(() => {
    const previousHitOnDragEnabled = Konva.hitOnDragEnabled;
    Konva.hitOnDragEnabled = true;
    return () => {
      Konva.hitOnDragEnabled = previousHitOnDragEnabled;
    };
  }, []);

  useEffect(() => {
    const canvasViewport = canvasViewportRef.current;
    if (!canvasViewport) return;

    const preventNativeCanvasGesture: EventListener = (event) => event.preventDefault();
    const options: AddEventListenerOptions = { passive: false };
    canvasViewport.addEventListener('gesturestart', preventNativeCanvasGesture, options);
    canvasViewport.addEventListener('gesturechange', preventNativeCanvasGesture, options);
    canvasViewport.addEventListener('gestureend', preventNativeCanvasGesture, options);

    return () => {
      canvasViewport.removeEventListener('gesturestart', preventNativeCanvasGesture, options);
      canvasViewport.removeEventListener('gesturechange', preventNativeCanvasGesture, options);
      canvasViewport.removeEventListener('gestureend', preventNativeCanvasGesture, options);
    };
  }, [canvas]);

  useEffect(() => {
    if (!isExportMenuOpen) return;

    const handleMenuKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsExportMenuOpen(false);
        exportMenuButtonRef.current?.focus();
        return;
      }

      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const activeElement = document.activeElement;
      if (
        activeElement !== exportMenuButtonRef.current &&
        !(activeElement instanceof Node && exportMenuRef.current?.contains(activeElement))
      )
        return;
      const menuItems = Array.from(
        exportMenuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [],
      );
      if (menuItems.length === 0) return;

      const activeIndex = menuItems.findIndex((item) => item === document.activeElement);
      let nextIndex = 0;
      if (event.key === 'End') nextIndex = menuItems.length - 1;
      else if (event.key === 'ArrowUp')
        nextIndex = activeIndex <= 0 ? menuItems.length - 1 : activeIndex - 1;
      else if (event.key === 'ArrowDown')
        nextIndex = activeIndex >= menuItems.length - 1 ? 0 : activeIndex + 1;

      event.preventDefault();
      menuItems[nextIndex].focus();
    };

    document.addEventListener('keydown', handleMenuKeyDown);
    return () => document.removeEventListener('keydown', handleMenuKeyDown);
  }, [isExportMenuOpen]);

  // --- Background Removal State ---
  const [bgRemovalState, setBgRemovalState] = useState<BackgroundRemovalState>({ status: 'idle' });
  const workerRef = useRef<Worker | null>(null);
  const workerReadyRef = useRef(false);
  const pendingBgRemovalRef = useRef<PendingBackgroundRemoval | null>(null);
  const isEditorDialogOpen =
    isAboutOpen ||
    isStartOverOpen ||
    isTemplateLibraryOpen ||
    isInstallHelpOpen ||
    isMobileAddOpen ||
    isMobilePropsOpen ||
    isMobileLayersOpen ||
    bgRemovalState.status === 'warning';

  // --- History State ---
  const [past, setPast] = useState<EditorSnapshot[]>([]);
  const [future, setFuture] = useState<EditorSnapshot[]>([]);
  const [hasPendingHistoryChange, setHasPendingHistoryChange] = useState(false);
  const [isAdjustingProperty, setIsAdjustingProperty] = useState(false);
  const isHistoryAction = useRef(false);
  const lastSaved = useRef<EditorSnapshot>({ canvas, texts, lines, images });

  const stageRef = useRef<Konva.Stage | null>(null);
  const artworkLayerRef = useRef<Konva.Layer | null>(null);
  const controlsLayerRef = useRef<Konva.Layer | null>(null);
  const isCoarsePointer = useIsCoarsePointer();

  // --- Image Handling Logic ---

  const projectVersion = useRef(0);
  const currentFrames = useRef(frames);
  React.useLayoutEffect(() => {
    currentFrames.current = frames;
  }, [frames]);
  const handleImageLoad = useCallback(
    async (
      src: string,
      isSvg: boolean,
      mode: ImageLoadMode,
      placement: ImagePlacement | null = null,
      version = projectVersion.current,
    ) => {
      let finalImage: HTMLImageElement | HTMLCanvasElement;
      let imgWidth: number;
      let imgHeight: number;

      if (isSvg) {
        const { Canvg } = await import('canvg');
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('The browser could not create an image canvas.');
        const v = await Canvg.from(ctx, src);
        await v.render();
        imgWidth = canvas.width || 300;
        imgHeight = canvas.height || 300;
        finalImage = canvas;
      } else {
        const img = new window.Image();
        img.crossOrigin = 'Anonymous';
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('The selected image could not be loaded.'));
          img.src = src;
        });
        imgWidth = img.width;
        imgHeight = img.height;
        finalImage = img;
      }

      if (
        version !== projectVersion.current ||
        (mode === 'add-layer' &&
          canvas &&
          !currentFrames.current.some((frame) => frame.id === activePanelId))
      ) {
        throw new Error('The destination panel or project was closed.');
      }
      if (mode === 'start-project' || !canvas) {
        projectVersion.current++;
        const newImage = createImageElement(finalImage, {
          x: 0,
          y: 0,
          width: imgWidth,
          height: imgHeight,
        });
        const nextCanvas: CanvasState = {
          width: imgWidth,
          height: imgHeight,
          fill: { type: 'transparent' },
        };
        const nextSnapshot: EditorSnapshot = {
          canvas: nextCanvas,
          images: [newImage],
          lines: [],
          texts: [],
        };
        isHistoryAction.current = true;
        lastSaved.current = nextSnapshot;
        setPast([]);
        setFuture([]);
        setHasPendingHistoryChange(false);
        setCanvas(nextCanvas);
        setPanelId(FIRST_PANEL);
        setShowComicTools(false);
        setImages(nextSnapshot.images);
        setTexts([]);
        setLines([]);
        setCropSession(null);
        setExpansionDraft(null);
        setCanvasResizeAnchor('tl');
        setCanvasZoom(1);
        setIsFitZoom(true);
        setIsMobilePropsOpen(false);
        pendingBgRemovalRef.current = null;
        setBgRemovalState({ status: 'idle' });
        setSelectedId(newImage.id);
      } else {
        const target = placement ?? {
          x: 0,
          y: 0,
          width: activePanel.width,
          height: activePanel.height,
        };
        const ratio = placement
          ? Math.min(target.width / imgWidth, target.height / imgHeight)
          : Math.min(
              1,
              300 / imgWidth,
              (target.width * 0.5) / imgWidth,
              (target.height * 0.5) / imgHeight,
            );
        const width = imgWidth * ratio;
        const height = imgHeight * ratio;
        const newImage = createImageElement(finalImage, {
          x: target.x + (target.width - width) / 2,
          y: target.y + (target.height - height) / 2,
          width,
          height,
        });
        newImage.panelId = activePanelId;
        setPanelId(activePanelId);
        setImages((previous) => [...previous, newImage]);
        setSelectedId(newImage.id);
      }

      setTool('select');
    },
    [setSelectedId, canvas, activePanel, activePanelId],
  );

  const loadImageFile = useCallback(
    (file: File) => {
      const version = projectVersion.current;
      const placement = pendingImagePlacementRef.current;
      pendingImagePlacementRef.current = null;
      if (!isSupportedImageMimeType(file.type)) {
        notify({
          kind: 'error',
          message: 'Unsupported image format. Choose a PNG, JPG, WebP, or SVG file.',
        });
        return;
      }

      void runWithFeedback(
        async () => {
          const source = await readImageFile(file);
          await handleImageLoad(
            source,
            file.type === 'image/svg+xml',
            canvas ? 'add-layer' : 'start-project',
            placement,
            version,
          );
        },
        {
          success: 'Image added to your meme.',
          error: 'The image could not be loaded. Try another file.',
        },
      );
    },
    [canvas, handleImageLoad, notify, runWithFeedback],
  );

  const startWithTemplate = useCallback(
    async (template: CatalogTemplate) => {
      if (
        canvas &&
        !window.confirm(
          `Start a new meme with “${template.title}”? Your current canvas will be replaced.`,
        )
      ) {
        return;
      }

      setLoadingTemplateId(template.id);
      await runWithFeedback(
        async () => {
          try {
            await handleImageLoad(template.sourceUrl, false, 'start-project');
            setIsTemplateLibraryOpen(false);
          } finally {
            setLoadingTemplateId(null);
          }
        },
        {
          success: `Started a new meme with ${template.title}.`,
          error: `${template.title} could not be loaded. Try again or choose another template.`,
        },
      );
    },
    [canvas, handleImageLoad, runWithFeedback],
  );

  const createBlankCanvas = useCallback(() => {
    if (
      canvas &&
      !window.confirm('Start a new blank meme? Your current canvas will be replaced.')
    ) {
      return;
    }

    projectVersion.current++;
    const nextCanvas: CanvasState = {
      width: 1080,
      height: 1080,
      fill: { type: 'solid', color: '#ffffff' },
    };
    const nextSnapshot: EditorSnapshot = {
      canvas: nextCanvas,
      images: [],
      lines: [],
      texts: [],
    };
    isHistoryAction.current = true;
    lastSaved.current = nextSnapshot;
    setPast([]);
    setFuture([]);
    setHasPendingHistoryChange(false);
    setCanvas(nextCanvas);
    setPanelId(FIRST_PANEL);
    setShowComicTools(false);
    setImages([]);
    setTexts([]);
    setLines([]);
    setSelectedId(CANVAS_ID);
    setTool('select');
    setCropSession(null);
    setExpansionDraft(null);
    setCanvasResizeAnchor('tl');
    setCanvasZoom(1);
    setIsFitZoom(true);
    setIsMobilePropsOpen(false);
    setIsMobileAddOpen(false);
    pendingBgRemovalRef.current = null;
    setBgRemovalState({ status: 'idle' });
  }, [setSelectedId, canvas]);

  const onFileUpload = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) loadImageFile(file);
      e.target.value = '';
    },
    [loadImageFile],
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer.files?.[0];
      if (file) loadImageFile(file);
    },
    [loadImageFile],
  );

  useEffect(() => {
    const input = addImageInputRef.current;
    if (!input) return;

    const clearPendingImagePlacement = () => {
      pendingImagePlacementRef.current = null;
    };
    input.addEventListener('cancel', clearPendingImagePlacement);
    return () => input.removeEventListener('cancel', clearPendingImagePlacement);
  }, []);

  useEffect(() => {
    const canvasArea = canvasAreaRef.current;
    if (!canvasArea || !canvas) return;

    const updateFitZoom = () => {
      const horizontalPadding = window.innerWidth < 768 ? 88 : 112;
      const verticalPadding = window.innerWidth < 768 ? 96 : 112;
      const availableWidth = Math.max(canvasArea.clientWidth - horizontalPadding, MIN_CANVAS_SIZE);
      const availableHeight = Math.max(canvasArea.clientHeight - verticalPadding, MIN_CANVAS_SIZE);
      const nextFitZoom = Math.min(
        1,
        availableWidth / canvas.width,
        availableHeight / canvas.height,
      );
      setFitZoom(nextFitZoom);
      if (isFitZoom) {
        setCanvasZoom(nextFitZoom);
        canvasArea.scrollTo({ left: 0, top: 0 });
      }
    };

    updateFitZoom();
    const observer = new ResizeObserver(updateFitZoom);
    observer.observe(canvasArea);
    return () => observer.disconnect();
  }, [canvas, isFitZoom]);

  const setManualCanvasZoomAtClientPoint = useCallback(
    (requestedZoom: number, clientPoint: ViewportPoint) => {
      if (!canvas) return;

      const zoom = clampZoom(requestedZoom, MIN_CANVAS_ZOOM, MAX_CANVAS_ZOOM);
      const canvasArea = canvasAreaRef.current;
      const canvasViewport = canvasViewportRef.current;
      const logicalPoint = canvasViewport
        ? getLogicalPointAtClientPosition(
            canvasViewport.getBoundingClientRect(),
            clientPoint,
            canvasZoom,
          )
        : { x: canvas.width / 2, y: canvas.height / 2 };

      setIsFitZoom(false);
      setCanvasZoom(zoom);
      showZoomHud();

      if (gestureFrameRef.current !== null) {
        window.cancelAnimationFrame(gestureFrameRef.current);
      }
      gestureFrameRef.current = window.requestAnimationFrame(() => {
        gestureFrameRef.current = null;
        if (!canvasArea || !canvasViewport) return;
        if (zoom <= fitZoom) {
          canvasArea.scrollTo({ left: 0, top: 0 });
          return;
        }

        const delta = getScrollDeltaForLogicalPoint(
          canvasViewport.getBoundingClientRect(),
          clientPoint,
          logicalPoint,
          zoom,
        );
        canvasArea.scrollBy({ left: delta.x, top: delta.y });
      });
    },
    [canvas, canvasZoom, fitZoom, showZoomHud],
  );

  const setManualCanvasZoom = useCallback(
    (requestedZoom: number) => {
      const canvasArea = canvasAreaRef.current;
      if (!canvasArea) return;

      const rect = canvasArea.getBoundingClientRect();
      setManualCanvasZoomAtClientPoint(requestedZoom, {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      });
    },
    [setManualCanvasZoomAtClientPoint],
  );

  const zoomCanvasIn = useCallback(() => {
    const nextZoom = ZOOM_LEVELS.find((level) => level > canvasZoom + 0.001) ?? MAX_CANVAS_ZOOM;
    setManualCanvasZoom(nextZoom);
  }, [canvasZoom, setManualCanvasZoom]);

  const zoomCanvasOut = useCallback(() => {
    const nextZoom =
      [...ZOOM_LEVELS].reverse().find((level) => level < canvasZoom - 0.001) ?? MIN_CANVAS_ZOOM;
    setManualCanvasZoom(nextZoom);
  }, [canvasZoom, setManualCanvasZoom]);

  const fitCanvasToViewport = useCallback(() => {
    setIsFitZoom(true);
    setCanvasZoom(fitZoom);
    canvasAreaRef.current?.scrollTo({ left: 0, top: 0 });
    showZoomHud();
  }, [fitZoom, showZoomHud]);

  useEffect(
    () => () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      workerReadyRef.current = false;
      pendingBgRemovalRef.current = null;
      if (gestureFrameRef.current !== null) {
        window.cancelAnimationFrame(gestureFrameRef.current);
      }
      if (zoomHudTimerRef.current) clearTimeout(zoomHudTimerRef.current);
    },
    [],
  );

  // --- Background Removal Logic ---
  const applyMask = useCallback(
    async (
      originalImageUrl: string,
      maskData: Uint8Array | Float32Array,
      maskWidth: number,
      maskHeight: number,
      channels: number,
    ) => {
      return new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return reject(new Error('Could not create an image canvas context.'));

            ctx.drawImage(img, 0, 0);

            const maskCanvas = document.createElement('canvas');
            maskCanvas.width = maskWidth;
            maskCanvas.height = maskHeight;
            const maskCtx = maskCanvas.getContext('2d');
            if (!maskCtx) return reject(new Error('Could not create a mask canvas context.'));

            const maskImageData = maskCtx.createImageData(maskWidth, maskHeight);
            const isFloat = maskData instanceof Float32Array;

            for (let i = 0; i < maskWidth * maskHeight; i++) {
              let alpha = 255;
              if (channels === 1) {
                alpha = maskData[i];
              } else if (channels === 4) {
                alpha = maskData[i * 4 + 3];
              } else if (channels === 3) {
                alpha = maskData[i * 3]; // Use R channel
              }

              if (isFloat) {
                alpha = Math.round(alpha * 255);
              }

              maskImageData.data[i * 4] = 0;
              maskImageData.data[i * 4 + 1] = 0;
              maskImageData.data[i * 4 + 2] = 0;
              maskImageData.data[i * 4 + 3] = alpha;
            }
            maskCtx.putImageData(maskImageData, 0, 0);

            ctx.globalCompositeOperation = 'destination-in';
            ctx.drawImage(maskCanvas, 0, 0, canvas.width, canvas.height);

            const finalImg = new Image();
            finalImg.onload = () => resolve(finalImg);
            finalImg.onerror = reject;
            finalImg.src = canvas.toDataURL('image/png');
          } catch (error) {
            reject(
              error instanceof Error
                ? error
                : new Error('The background mask could not be applied.'),
            );
          }
        };
        img.onerror = reject;
        img.src = originalImageUrl;
      });
    },
    [],
  );

  const failBackgroundRemoval = useCallback(
    (detail: string) => {
      console.error('Background removal failed:', detail);
      pendingBgRemovalRef.current = null;
      workerRef.current?.terminate();
      workerRef.current = null;
      workerReadyRef.current = false;
      setBgRemovalState({ status: 'idle' });
      notify({
        kind: 'error',
        message: BACKGROUND_REMOVAL_ERROR,
      });
    },
    [notify],
  );

  const initWorker = useCallback((): Worker => {
    if (workerRef.current) return workerRef.current;

    const worker = new Worker(new URL('./bgRemovalWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<BackgroundRemovalWorkerResponse>) => {
      const message = event.data;

      if (message.type === 'PROGRESS') {
        if (message.data.status === 'progress' && message.data.total > 0) {
          const progress = Math.round((message.data.loaded / message.data.total) * 100);
          setBgRemovalState((current) =>
            current.status === 'downloading' ? { ...current, progress } : current,
          );
        }
        return;
      }

      if (message.type === 'INIT_DONE') {
        workerReadyRef.current = true;
        const pending = pendingBgRemovalRef.current;
        if (!pending) {
          setBgRemovalState({ status: 'idle' });
          return;
        }

        setBgRemovalState({ status: 'processing', targetId: pending.id });
        try {
          worker.postMessage({
            type: 'REMOVE_BG',
            data: { imageUrl: pending.imageUrl, id: pending.id },
          });
        } catch (error) {
          failBackgroundRemoval(
            error instanceof Error ? error.message : 'The worker could not process this image.',
          );
        }
        return;
      }

      if (message.type === 'RESULT') {
        const { id, maskData, width, height, channels } = message.data;
        const pending = pendingBgRemovalRef.current;
        const originalUrl = pending?.id === id ? pending.originalUrl : null;

        if (!originalUrl) {
          setBgRemovalState((current) =>
            'targetId' in current && current.targetId === id ? { status: 'idle' } : current,
          );
          return;
        }

        void runWithFeedback(
          async () => {
            try {
              const newImage = await applyMask(originalUrl, maskData, width, height, channels);
              setImages((currentImages) =>
                patchItemById(currentImages, id, {
                  image: newImage,
                  bgRemoved: true,
                  originalSrc: originalUrl,
                }),
              );
            } finally {
              if (pendingBgRemovalRef.current?.id === id) pendingBgRemovalRef.current = null;
              setBgRemovalState((current) =>
                'targetId' in current && current.targetId === id ? { status: 'idle' } : current,
              );
            }
          },
          {
            success: 'Background removed. Use Download PNG in the image menu to save it.',
            error: BACKGROUND_REMOVAL_ERROR,
          },
        );
        return;
      }

      failBackgroundRemoval(message.data);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      failBackgroundRemoval(event.message);
    };
    worker.onmessageerror = () =>
      failBackgroundRemoval('The background removal worker returned unreadable data.');

    workerRef.current = worker;
    return worker;
  }, [applyMask, failBackgroundRemoval, runWithFeedback]);

  const startBackgroundRemoval = useCallback(
    (targetId: string) => {
      const targetImage = images.find((image) => image.id === targetId);
      if (!targetImage || targetImage.bgRemoved) return;
      if (bgRemovalState.status === 'downloading' || bgRemovalState.status === 'processing') return;

      try {
        const originalCanvas = document.createElement('canvas');
        originalCanvas.width = targetImage.image.width;
        originalCanvas.height = targetImage.image.height;
        const originalContext = originalCanvas.getContext('2d');
        if (!originalContext) throw new Error('The image canvas could not be created.');
        originalContext.drawImage(targetImage.image, 0, 0);
        const originalUrl = originalCanvas.toDataURL('image/png');

        const processingCanvas = document.createElement('canvas');
        processingCanvas.width = targetImage.image.width;
        processingCanvas.height = targetImage.image.height;
        const processingContext = processingCanvas.getContext('2d');
        if (!processingContext) throw new Error('The processing canvas could not be created.');
        processingContext.fillStyle = '#ffffff';
        processingContext.fillRect(0, 0, processingCanvas.width, processingCanvas.height);
        processingContext.drawImage(targetImage.image, 0, 0);

        const pending = {
          id: targetId,
          imageUrl: processingCanvas.toDataURL('image/jpeg', 0.9),
          originalUrl,
        } satisfies PendingBackgroundRemoval;
        pendingBgRemovalRef.current = pending;

        const worker = initWorker();
        if (workerReadyRef.current) {
          setBgRemovalState({ status: 'processing', targetId });
          worker.postMessage({
            type: 'REMOVE_BG',
            data: { imageUrl: pending.imageUrl, id: targetId },
          });
          return;
        }

        setBgRemovalState({ status: 'downloading', targetId, progress: 0 });
        worker.postMessage({ type: 'INIT' });
      } catch (error) {
        failBackgroundRemoval(
          error instanceof Error
            ? error.message
            : 'The background removal model could not be started.',
        );
      }
    },
    [bgRemovalState.status, images, initWorker, failBackgroundRemoval],
  );

  const requestBackgroundRemoval = useCallback(
    (targetId: string) => {
      if (bgRemovalState.status === 'downloading' || bgRemovalState.status === 'processing') return;

      try {
        if (localStorage.getItem('bg-model-accepted')) startBackgroundRemoval(targetId);
        else setBgRemovalState({ status: 'warning', targetId });
      } catch {
        notify({
          kind: 'error',
          message: 'Background removal could not start. Allow site storage and try again.',
        });
      }
    },
    [bgRemovalState.status, startBackgroundRemoval, notify],
  );

  const acceptModelDownload = useCallback(() => {
    if (bgRemovalState.status !== 'warning') return;
    const targetId = bgRemovalState.targetId;
    try {
      localStorage.setItem('bg-model-accepted', 'true');
      startBackgroundRemoval(targetId);
    } catch {
      notify({
        kind: 'error',
        message: 'The model download could not start. Allow site storage and try again.',
      });
    }
  }, [bgRemovalState, startBackgroundRemoval, notify]);

  const cancelModelDownload = useCallback(() => {
    pendingBgRemovalRef.current = null;
    setBgRemovalState({ status: 'idle' });
  }, []);
  const modelDownloadDialogRef = useDialogFocus(
    bgRemovalState.status === 'warning',
    cancelModelDownload,
  );

  // --- History Logic ---
  const saveHistorySnapshot = useCallback((snapshot: EditorSnapshot) => {
    setPast((current) => [...current, snapshot].slice(-50));
  }, []);

  const restoreEditorSnapshot = useCallback((snapshot: EditorSnapshot) => {
    activeDrawStrokeRef.current = null;
    setIsAdjustingProperty(false);
    isHistoryAction.current = true;
    lastSaved.current = snapshot;
    setHasPendingHistoryChange(false);
    setCanvas(snapshot.canvas);
    setTexts(snapshot.texts);
    setLines(snapshot.lines);
    setImages(snapshot.images);
    setCropSession(null);
    setExpansionDraft(null);
  }, []);

  const savePendingHistory = useCallback(() => {
    const snapshot = { canvas, texts, lines, images } satisfies EditorSnapshot;
    if (!areEditorSnapshotsEqual(lastSaved.current, snapshot)) {
      saveHistorySnapshot(lastSaved.current);
      lastSaved.current = snapshot;
    }
    setHasPendingHistoryChange(false);
  }, [canvas, texts, lines, images, saveHistorySnapshot]);

  useEffect(() => {
    const currentSnapshot = { canvas, texts, lines, images } satisfies EditorSnapshot;

    if (isHistoryAction.current) {
      isHistoryAction.current = false;
      lastSaved.current = currentSnapshot;
      setHasPendingHistoryChange(false);
      return;
    }

    const hasChanges = !areEditorSnapshotsEqual(lastSaved.current, currentSnapshot);
    setHasPendingHistoryChange(hasChanges);
    if (!hasChanges) return;
    setFuture((current) => (current.length > 0 ? [] : current));
    // Continuous gestures stay one edit, including pauses before release.
    if (activeDrawStrokeRef.current || isAdjustingProperty) return;

    const timeout = setTimeout(savePendingHistory, 400);
    return () => clearTimeout(timeout);
  }, [canvas, texts, lines, images, isAdjustingProperty, savePendingHistory]);

  const beginPropertyAdjustment = useCallback(() => {
    savePendingHistory();
    setIsAdjustingProperty(true);
  }, [savePendingHistory]);

  const endPropertyAdjustment = useCallback(() => {
    savePendingHistory();
    setIsAdjustingProperty(false);
  }, [savePendingHistory]);

  const undo = useCallback(() => {
    const currentSnapshot = { canvas, texts, lines, images } satisfies EditorSnapshot;
    if (!areEditorSnapshotsEqual(lastSaved.current, currentSnapshot)) {
      setFuture((current) => [currentSnapshot, ...current]);
      restoreEditorSnapshot(lastSaved.current);
      return;
    }

    const previous = past.at(-1);
    if (!previous) return;
    setPast(past.slice(0, -1));
    setFuture((current) => [currentSnapshot, ...current]);
    restoreEditorSnapshot(previous);
  }, [canvas, texts, lines, images, past, restoreEditorSnapshot]);

  const redo = useCallback(() => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    saveHistorySnapshot({ canvas, texts, lines, images });
    restoreEditorSnapshot(next);
  }, [canvas, texts, lines, images, future, restoreEditorSnapshot, saveHistorySnapshot]);

  const groupSelection = useCallback(() => {
    if (selectedUnits.length < 2) return;
    savePendingHistory();
    const ids = new Set(selectedMembers);
    const groupId = `group-${crypto.randomUUID()}`;
    const order = getGroupedOrder(canvasLayers, ids);
    setImages((current) => groupObjects(current, ids, groupId, order));
    setTexts((current) => groupObjects(current, ids, groupId, order));
    setLines((current) => applyZIndexes(current, order));
    setSelection(selectedMembers);
    setMultiSelect(false);
    setAnnouncement(`Grouped ${ids.size} objects.`);
  }, [canvasLayers, selectedMembers, selectedUnits.length, savePendingHistory]);

  const ungroupSelection = useCallback(() => {
    if (!selectedGroup) return;
    savePendingHistory();
    setTexts((current) => ungroupObjects(current, selectedGroup.id));
    setImages((current) => ungroupObjects(current, selectedGroup.id));
    setSelection(selectedMembers);
    setMultiSelect(false);
    setAnnouncement('Objects ungrouped.');
  }, [savePendingHistory, selectedGroup, selectedMembers]);

  const deleteObjects = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      savePendingHistory();
      const removed = new Set(ids);
      setTexts((items) => items.filter((item) => !removed.has(item.id)));
      setImages((items) => items.filter((item) => !removed.has(item.id)));
      setSelection((current) => current.filter((id) => !removed.has(id)));
      setCropSession((current) =>
        current?.kind === 'image' && removed.has(current.targetId) ? null : current,
      );
      if (pendingBgRemovalRef.current && removed.has(pendingBgRemovalRef.current.id))
        pendingBgRemovalRef.current = null;
      setBgRemovalState((current) =>
        'targetId' in current && removed.has(current.targetId) ? { status: 'idle' } : current,
      );
    },
    [savePendingHistory],
  );
  const deleteElement = (id: string) => deleteObjects([id]);
  const deleteSelected = useCallback(
    () => deleteObjects(selectedMembers),
    [deleteObjects, selectedMembers],
  );

  const arrangeLayer = useCallback(
    (id: string, action: LayerOrderAction) => {
      const order = reorderLayer(layerUnits, id, action);
      if (!order) return;
      savePendingHistory();
      const ids = sortLayers(applyZIndexes(layerUnits, order)).flatMap(layerMemberIds);
      const zIndexes = new Map(ids.map((id, index) => [id, index + 1]));
      setImages((current) => applyZIndexes(current, zIndexes));
      setTexts((current) => applyZIndexes(current, zIndexes));
      setLines((current) => applyZIndexes(current, zIndexes));
    },
    [layerUnits, savePendingHistory],
  );

  const [layerMenu, setLayerMenu] = useState<LayerContextMenuState | null>(null);
  const closeLayerMenu = useCallback(() => setLayerMenu(null), []);

  const openLayerMenu = useCallback(
    (id: string, event: Konva.KonvaEventObject<PointerEvent>) => {
      event.evt.preventDefault();
      if (tool !== 'select' || cropSession) return;
      const unit = layerById.get(id);
      const layer = canvasLayers.find((item) => item.id === id);
      if (!layer || layer.type === 'line') return;
      setPanelId(layer.panelId ?? FIRST_PANEL);
      if (!unit || !selectedUnits.includes(unit)) setSelectedId(id);
      setLayerMenu({
        id: layer.groupId ?? id,
        x: event.evt.clientX,
        y: event.evt.clientY,
      });
    },
    [tool, cropSession, layerById, selectedUnits, setSelectedId, canvasLayers],
  );

  // --- Keyboard Shortcuts ---
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isEditorDialogOpen) return;
      if (cropSession) return;
      if (e.key === 'Escape' && expansionDraft) {
        e.preventDefault();
        cancelExpansion();
        return;
      }
      if (isTextEditingTarget(e.target)) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        zoomCanvasIn();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        zoomCanvasOut();
      } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        fitCanvasToViewport();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g' && tool === 'select') {
        if (e.shiftKey ? !selectedGroup : selectedUnits.length < 2) return;
        e.preventDefault();
        if (e.shiftKey) ungroupSelection();
        else groupSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.code === 'BracketRight' || e.code === 'BracketLeft')
      ) {
        if (!selectedId || selectedId === CANVAS_ID) return;
        e.preventDefault();
        const isUp = e.code === 'BracketRight';
        arrangeLayer(
          selectedId,
          e.shiftKey ? (isUp ? 'front' : 'back') : isUp ? 'forward' : 'backward',
        );
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    undo,
    redo,
    deleteSelected,
    arrangeLayer,
    groupSelection,
    ungroupSelection,
    selectedGroup,
    selectedUnits.length,
    tool,
    selectedId,
    cropSession,
    expansionDraft,
    cancelExpansion,
    zoomCanvasIn,
    zoomCanvasOut,
    fitCanvasToViewport,
    isEditorDialogOpen,
  ]);

  // --- Editor Logic ---

  const lastText = texts[texts.length - 1];

  const focusTextContent = useCallback((selectAll: boolean = false) => {
    const field = textContentRef.current;
    if (!field) return;
    field.focus();
    if (selectAll) field.select();
  }, []);

  const editText = useCallback(
    (id: string) => {
      if (tool !== 'select' || cropSession) return;
      // Mount the selected caption's controls before focusing within the user gesture.
      flushSync(() => {
        setSelectedId(id);
        openMobileProps();
      });
      focusTextContent();
    },
    [setSelectedId, cropSession, focusTextContent, openMobileProps, tool],
  );

  const addText = useCallback(() => {
    if (!canvas) return;
    const newText = createTextElement(
      'TOP TEXT',
      Math.min(50, (activePanel?.width ?? canvas.width) / 8),
      Math.min(50, (activePanel?.height ?? canvas.height) / 8),
      undefined,
      lastText?.fontSize ?? 40,
      lastText ? getTextStyle(lastText) : undefined,
    );
    newText.panelId = activePanelId;
    flushSync(() => {
      setTexts((prev) => [...prev, newText]);
      setSelectedId(newText.id);
      setTool('select');
      setIsMobileAddOpen(false);
      setIsMobileLayersOpen(false);
      openMobileProps();
    });
    focusTextContent(true);
  }, [
    setSelectedId,
    canvas,
    activePanel,
    activePanelId,
    focusTextContent,
    lastText,
    openMobileProps,
  ]);

  const updateText = useCallback((id: string, attrs: ItemPatch<TextElement>) => {
    setTexts((currentTexts) => patchItemById(currentTexts, id, attrs));
  }, []);

  const updateImage = useCallback((id: string, attrs: ItemPatch<ImageElement>) => {
    setImages((currentImages) => patchItemById(currentImages, id, attrs));
  }, []);

  const flipImage = useCallback((id: string, axis: TransformAxis) => {
    setImages((currentImages) =>
      updateItemById(currentImages, id, (image) => getFlippedImage(image, axis)),
    );
  }, []);

  const restoreImageBackground = useCallback(
    (id: string) => {
      const targetImage = images.find((image) => image.id === id);
      if (!targetImage?.originalSrc) return;
      const originalSrc = targetImage.originalSrc;
      void runWithFeedback(
        async () => {
          const restoredImage = await new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new window.Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('The original image could not be loaded.'));
            image.src = originalSrc;
          });
          updateImage(id, { image: restoredImage, bgRemoved: false, originalSrc: undefined });
        },
        {
          success: 'Image background restored.',
          error: 'The original image could not be restored. Try again.',
        },
      );
    },
    [images, updateImage, runWithFeedback],
  );

  const shiftContent = useCallback((deltaX: number, deltaY: number) => {
    if (deltaX === 0 && deltaY === 0) return;

    setImages((current) =>
      current.map((image) => ({
        ...image,
        x: round2(image.x + deltaX),
        y: round2(image.y + deltaY),
      })),
    );
    setTexts((current) =>
      current.map((text) => ({
        ...text,
        x: round2(text.x + deltaX),
        y: round2(text.y + deltaY),
      })),
    );
    setLines((current) =>
      current.map((line) => ({
        ...line,
        points: line.points.map((point, index) =>
          round2(point + (index % 2 === 0 ? deltaX : deltaY)),
        ),
      })),
    );
  }, []);

  const cancelCrop = useCallback(() => {
    setCropSession(null);
    setAnnouncement('Crop canceled.');
  }, []);

  const selectCanvas = useCallback(() => {
    if (!canvas || cropSession) return;

    setTool('select');
    setSelectedId(CANVAS_ID);
    setExpansionDraft(null);
    setAnnouncement('Canvas selected.');
  }, [setSelectedId, canvas, cropSession]);

  const beginImageCrop = useCallback(
    (id: string) => {
      const image = images.find((candidate) => candidate.id === id);
      if (!image) return;

      setTool('select');
      setSelectedId(id);
      setIsMobileAddOpen(false);
      setIsMobileLayersOpen(false);
      setExpansionDraft(null);
      setIsMobilePropsOpen(false);
      setCropSession({ kind: 'image', targetId: id, draft: { ...image.crop }, aspect: 'free' });
      setAnnouncement('Image crop mode. Adjust the crop frame, then apply or cancel.');
    },
    [setSelectedId, images],
  );

  const beginCanvasCrop = useCallback(() => {
    if (!canvas || canvas.comic) return;

    setTool('select');
    setSelectedId(CANVAS_ID);
    setExpansionDraft(null);
    setIsMobileAddOpen(false);
    setIsMobileLayersOpen(false);
    setIsMobilePropsOpen(false);
    setCropSession({
      kind: 'canvas',
      aspect: 'free',
      draft: { x: 0, y: 0, width: canvas.width, height: canvas.height },
    });
    setAnnouncement('Canvas crop mode. Adjust the crop frame, then apply or cancel.');
  }, [setSelectedId, canvas]);

  const getCropSource = useCallback(
    (session: CropSession) => {
      if (session.kind === 'canvas') return canvas;
      const image = images.find((candidate) => candidate.id === session.targetId);
      return image ? getImageSourceSize(image.image) : null;
    },
    [canvas, images],
  );

  const updateCropDraft = useCallback((draft: CropRect) => {
    setCropSession((current) => (current ? { ...current, draft } : current));
  }, []);

  const changeCropAspect = useCallback(
    (aspect: CropAspect) => {
      setCropSession((current) => {
        if (!current) return current;
        const source = getCropSource(current);
        if (!source) return current;
        const draft = fitCropToAspectRatio(
          current.draft,
          source,
          getCropAspectRatio(aspect, source),
          current.kind === 'canvas' ? MIN_CANVAS_SIZE : 1,
        );
        return draft ? { ...current, aspect, draft } : current;
      });
    },
    [getCropSource],
  );

  const resetCrop = useCallback(() => {
    setCropSession((current) => {
      if (!current) return current;
      const source = getCropSource(current);
      return source ? { ...current, aspect: 'free', draft: getFullCrop(source) } : null;
    });
  }, [getCropSource]);

  const checkpointEditorHistory = useCallback(() => {
    const snapshot = { canvas, texts, lines, images } satisfies EditorSnapshot;
    if (!areEditorSnapshotsEqual(lastSaved.current, snapshot)) {
      saveHistorySnapshot(lastSaved.current);
    }
    saveHistorySnapshot(snapshot);
    setFuture([]);
    setHasPendingHistoryChange(false);
    isHistoryAction.current = true;
  }, [canvas, images, lines, texts, saveHistorySnapshot]);

  const selectPanel = (id: string) => {
    setPanelId(id);
    setSelectedId(CANVAS_ID);
    setLayerMenu(null);
  };
  const revealPanel = (id: string) => {
    requestAnimationFrame(() => {
      const area = canvasAreaRef.current;
      const frame = canvasViewportRef.current?.querySelector<HTMLElement>(
        `[data-panel-frame="${id}"]`,
      );
      if (!frame || !area) return;
      const r = frame.getBoundingClientRect(),
        v = area.getBoundingClientRect();
      if (r.left < v.left || r.right > v.right || r.top < v.top || r.bottom > v.bottom) {
        area.scrollBy({
          left: r.left + r.width / 2 - v.left - v.width / 2,
          top: r.top + r.height / 2 - v.top - v.height / 2,
        });
      }
    });
  };
  const addPanel = (action: PanelAction) => {
    if (!canvas || !layout || cropSession || expansionDraft) return;
    const id = `panel-${crypto.randomUUID()}`;
    const comic = insertPanel(layout, activePanelId, action, id);
    if (!comic) return;
    checkpointEditorHistory();
    if (action === 'duplicate') {
      const copies = duplicatePanelLayers(activePanelId, id, texts, images, lines);
      setTexts((current) => [...current, ...copies.texts]);
      setImages((current) => [...current, ...copies.images]);
      setLines((current) => [...current, ...copies.lines]);
    }
    setCanvas({ ...canvas, comic, ...comicSize(comic) });
    setTool('select');
    setIsMobileAddOpen(false);
    setIsMobilePropsOpen(false);
    setShowComicTools(false);
    selectPanel(id);
    revealPanel(id);
    setAnnouncement(
      action === 'duplicate' ? 'Panel duplicated to the right.' : 'Blank panel added.',
    );
  };
  const setComicGutter = (gutter: number) => {
    if (!canvas?.comic || gutter === canvas.comic.gutter) return;
    const comic = { ...canvas.comic, gutter };
    const size = comicSize(comic);
    if (Math.max(size.width, size.height) > MAX_CANVAS_SIZE) return;
    checkpointEditorHistory();
    setCanvas({ ...canvas, ...size, comic });
  };

  useEffect(() => {
    const canUseCanvasClipboard = (event: ClipboardEvent): boolean =>
      !event.defaultPrevented &&
      !isEditorDialogOpen &&
      !cropSession &&
      !expansionDraft &&
      !isTextEditingTarget(event.target);

    const handleCopy = (event: ClipboardEvent) => {
      if (!canUseCanvasClipboard(event) || tool !== 'select') return;
      if (window.getSelection()?.isCollapsed === false) return;
      const text = texts.find((element) => element.id === selectedId);
      if (!text) return;
      event.preventDefault();
      void runWithFeedback(
        () => {
          if (!event.clipboardData) throw new Error('Clipboard access is unavailable.');
          copyTextElement(event.clipboardData, text);
          lastTextPasteRef.current = null;
        },
        {
          success: 'Text layer copied. Paste to create a copy.',
          error: 'The text layer could not be copied. Select it and try again.',
        },
      );
    };

    const handlePaste = (event: ClipboardEvent) => {
      if (!canUseCanvasClipboard(event)) return;
      event.preventDefault();
      try {
        if (!event.clipboardData) throw new Error('Clipboard access is unavailable.');
        const serialized = event.clipboardData.getData(TEXT_ELEMENT_CLIPBOARD_TYPE);
        if (serialized) {
          const copiedText = readCopiedTextElement(serialized);
          if (!copiedText) throw new Error('The copied text layer is invalid.');
          if (!canvas) {
            notify({
              kind: 'error',
              message: 'Open an image or start a blank meme before pasting a text layer.',
            });
            return;
          }
          const previousPaste = lastTextPasteRef.current;
          const offset = previousPaste?.serialized === serialized ? previousPaste.offset + 20 : 20;
          const topZIndex = getTopZIndex([...texts, ...images, ...lines]);
          const pastedText = createPastedTextElement(copiedText, offset, topZIndex + 1);
          pastedText.panelId = activePanelId;
          checkpointEditorHistory();
          setTexts((current) => [...current, pastedText]);
          setSelectedId(pastedText.id);
          setTool('select');
          lastTextPasteRef.current = { serialized, offset };
          notify({ kind: 'success', message: 'Text layer pasted.' });
          return;
        }

        const files = Array.from(event.clipboardData.items).filter((item) => item.kind === 'file');
        if (files.length === 0) {
          notify({
            kind: 'error',
            message:
              'Paste an image or a copied MemeSquid text layer. To paste plain text, select a text layer and use its text field.',
          });
          return;
        }
        for (const item of files) {
          const file = item.getAsFile();
          if (!file) throw new Error('The clipboard image could not be read.');
          loadImageFile(file);
        }
      } catch (error) {
        console.error('Paste failed:', error);
        notify({
          kind: 'error',
          message:
            'The clipboard contents could not be pasted. Copy the image or text layer again and retry.',
        });
      }
    };

    window.addEventListener('copy', handleCopy);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('copy', handleCopy);
      window.removeEventListener('paste', handlePaste);
    };
  }, [
    setSelectedId,
    canvas,
    checkpointEditorHistory,
    activePanelId,
    cropSession,
    expansionDraft,
    images,
    isEditorDialogOpen,
    lines,
    loadImageFile,
    selectedId,
    texts,
    tool,
    notify,
    runWithFeedback,
  ]);

  const applyCrop = useCallback(() => {
    if (!cropSession) return;

    if (cropSession.kind === 'image') {
      const image = images.find((candidate) => candidate.id === cropSession.targetId);
      if (!image) {
        setCropSession(null);
        return;
      }
      const cropped = applyImageCrop(image, cropSession.draft);
      const nextImage = {
        ...cropped,
        x: round2(cropped.x),
        y: round2(cropped.y),
        width: round2(cropped.width),
        height: round2(cropped.height),
        crop: roundCropRect(cropped.crop),
      };
      if (!areCropRectsEqual(image.crop, nextImage.crop)) {
        checkpointEditorHistory();
        setImages((currentImages) =>
          updateItemById(currentImages, cropSession.targetId, () => nextImage),
        );
      }
      setCropSession(null);
      setAnnouncement(
        areCropRectsEqual(image.crop, nextImage.crop)
          ? 'Image crop unchanged.'
          : 'Image crop applied.',
      );
      return;
    }

    if (!canvas) return;
    const crop = roundCropRect(clampCropRect(cropSession.draft, canvas, MIN_CANVAS_SIZE));
    const unchanged = areCropRectsEqual(crop, {
      x: 0,
      y: 0,
      width: canvas.width,
      height: canvas.height,
    });
    if (unchanged) {
      setCropSession(null);
      setAnnouncement('Canvas crop unchanged.');
      return;
    }
    checkpointEditorHistory();
    shiftContent(-crop.x, -crop.y);
    setCanvas({ ...canvas, width: crop.width, height: crop.height });
    setCropSession(null);
    setSelectedId(CANVAS_ID);
    setAnnouncement(`Canvas cropped to ${crop.width} by ${crop.height} pixels.`);
  }, [setSelectedId, canvas, checkpointEditorHistory, cropSession, images, shiftContent]);

  useEffect(() => {
    if (!cropSession) return;

    const handleCropKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditorDialogOpen) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelCrop();
      } else if (
        event.key === 'Enter' &&
        !(event.target instanceof HTMLButtonElement) &&
        !(event.target instanceof HTMLInputElement)
      ) {
        event.preventDefault();
        applyCrop();
      }
    };

    window.addEventListener('keydown', handleCropKeyDown);
    return () => window.removeEventListener('keydown', handleCropKeyDown);
  }, [applyCrop, cancelCrop, cropSession, isEditorDialogOpen]);

  const resizeCanvasTo = useCallback(
    (requestedWidth: number, requestedHeight: number, anchor: CanvasAnchor) => {
      if (!canvas) return;

      const width = Math.min(
        MAX_CANVAS_SIZE,
        Math.max(MIN_CANVAS_SIZE, Math.round(requestedWidth)),
      );
      const height = Math.min(
        MAX_CANVAS_SIZE,
        Math.max(MIN_CANVAS_SIZE, Math.round(requestedHeight)),
      );
      const widthDelta = width - canvas.width;
      const heightDelta = height - canvas.height;
      const horizontalAnchor = anchor.at(-1);
      const verticalAnchor = anchor.at(0);
      const deltaX =
        horizontalAnchor === 'r' ? widthDelta : horizontalAnchor === 'c' ? widthDelta / 2 : 0;
      const deltaY =
        verticalAnchor === 'b' ? heightDelta : verticalAnchor === 'm' ? heightDelta / 2 : 0;

      shiftContent(deltaX, deltaY);
      setCanvas({ ...canvas, width, height });
    },
    [canvas, shiftContent],
  );

  const updateCanvasFill = useCallback((fill: CanvasFill) => {
    setCanvas((current) => (current ? { ...current, fill } : current));
  }, []);

  const openExpansion = useCallback(
    (side: CanvasSide) => {
      if (!canvas) return;
      const perpendicularSize = side === 'left' || side === 'right' ? canvas.width : canvas.height;
      const maxAddition = expansionLimit(canvas, side);
      if (maxAddition < 1) return;
      setIsMobileAddOpen(false);
      setSelectedId(CANVAS_ID);
      setTool('select');
      expansionSideRef.current = side;
      setExpansionDraft({
        side,
        mode: 'blank',
        size: Math.max(1, Math.min(maxAddition, Math.round(perpendicularSize * 0.25))),
        fill:
          canvas.fill.type === 'transparent' ? { type: 'solid', color: '#ffffff' } : canvas.fill,
      });
    },
    [canvas, setSelectedId],
  );

  const setExpansionMode = useCallback(
    (mode: ExpansionMode) => {
      setExpansionDraft((current) => {
        if (!current || !canvas) return current;
        const perpendicularSize =
          current.side === 'left' || current.side === 'right' ? canvas.width : canvas.height;
        const maxAddition = expansionLimit(canvas, current.side);
        return {
          ...current,
          mode,
          size: mode === 'image' ? Math.min(maxAddition, perpendicularSize) : current.size,
        };
      });
    },
    [canvas],
  );

  const applyExpansion = useCallback(() => {
    if (!canvas || !expansionDraft) return;

    const { side, mode, fill } = expansionDraft;
    const maxAddition = expansionLimit(canvas, side);
    if (maxAddition < 1) {
      setExpansionDraft(null);
      return;
    }
    const size = Math.max(1, Math.min(maxAddition, Math.round(expansionDraft.size)));
    const shiftsLeft = side === 'left' ? size : 0;
    const shiftsDown = side === 'top' ? size : 0;
    const nextCanvas = {
      ...canvas,
      width: canvas.width + (side === 'left' || side === 'right' ? size : 0),
      height: canvas.height + (side === 'top' || side === 'bottom' ? size : 0),
      fill,
    };

    shiftContent(shiftsLeft, shiftsDown);
    setCanvas(nextCanvas);

    const placement: ImagePlacement =
      side === 'top'
        ? { x: 0, y: 0, width: canvas.width, height: size }
        : side === 'bottom'
          ? { x: 0, y: canvas.height, width: canvas.width, height: size }
          : side === 'left'
            ? { x: 0, y: 0, width: size, height: canvas.height }
            : { x: canvas.width, y: 0, width: size, height: canvas.height };

    if (mode === 'text') {
      const horizontal = side === 'top' || side === 'bottom';
      const padding = Math.min(40, size * 0.1);
      const textWidth = Math.max(40, placement.width - padding * 2);
      const fontSize = Math.max(
        18,
        Math.min(64, (horizontal ? placement.height : placement.width) * 0.28),
      );
      const text = createTextElement(
        'YOUR TEXT',
        placement.x + padding,
        placement.y + Math.max(padding, (placement.height - fontSize) / 2),
        textWidth,
        lastText?.fontSize ?? fontSize,
        lastText ? getTextStyle(lastText) : undefined,
      );
      setTexts((current) => [...current, text]);
      setSelectedId(text.id);
    } else if (mode === 'image') {
      pendingImagePlacementRef.current = placement;
      addImageInputRef.current?.click();
      setSelectedId(CANVAS_ID);
    } else {
      setSelectedId(CANVAS_ID);
    }

    setExpansionDraft(null);
    window.requestAnimationFrame(() => {
      const selector = window.matchMedia('(max-width: 767px)').matches
        ? '[aria-controls="mobile-add"]'
        : '.keyboard-layer-controls [aria-pressed="true"]';
      document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    });
  }, [setSelectedId, canvas, expansionDraft, lastText, shiftContent]);

  const alignElementToCanvas = useCallback(
    (pos: AlignmentPosition) => {
      if (!canvas || !selectedId || selectedId === CANVAS_ID || !stageRef.current) return;
      const node =
        artworkLayerRef.current?.findOne(`#${selectedId}`) ??
        stageRef.current.findOne(`#${selectedId}`);
      if (node) {
        const isText = selectedId.startsWith('text-');
        const updates: { x?: number; y?: number; align?: string } = {};
        const padding = 20;
        const bounds = node.getClientRect({ relativeTo: node.getParent() ?? undefined });
        const canvasW = activePanel?.width ?? canvas.width;
        const canvasH = activePanel?.height ?? canvas.height;

        // X alignment
        if (pos.endsWith('l')) {
          updates.x = round2(node.x() + padding - bounds.x);
          if (isText) updates.align = 'left';
        } else if (pos.endsWith('c')) {
          updates.x = round2(node.x() + canvasW / 2 - (bounds.x + bounds.width / 2));
          if (isText) updates.align = 'center';
        } else if (pos.endsWith('r')) {
          updates.x = round2(node.x() + canvasW - padding - (bounds.x + bounds.width));
          if (isText) updates.align = 'right';
        }

        // Y alignment
        if (pos.startsWith('t')) {
          updates.y = round2(node.y() + padding - bounds.y);
        } else if (pos.startsWith('m')) {
          updates.y = round2(node.y() + canvasH / 2 - (bounds.y + bounds.height / 2));
        } else if (pos.startsWith('b')) {
          updates.y = round2(node.y() + canvasH - padding - (bounds.y + bounds.height));
        }

        if (isText) {
          updateText(selectedId, updates);
        } else {
          updateImage(selectedId, updates);
        }
      }
    },
    [canvas, activePanel, selectedId, updateText, updateImage],
  );

  const handleRotationChange = useCallback(
    (newRotation: number) => {
      if (!stageRef.current || !selectedId) return;
      const node =
        artworkLayerRef.current?.findOne(`#${selectedId}`) ??
        stageRef.current.findOne(`#${selectedId}`);
      if (node) {
        const w = node.width();
        const h = node.height();

        const center = node.getTransform().point({ x: w / 2, y: h / 2 });

        const oldRotation = node.rotation();
        node.rotation(newRotation);

        const newCenter = node.getTransform().point({ x: w / 2, y: h / 2 });
        node.rotation(oldRotation);

        const dx = center.x - newCenter.x;
        const dy = center.y - newCenter.y;

        const updates = {
          rotation: newRotation,
          x: round2(node.x() + dx),
          y: round2(node.y() + dy),
        };

        if (selectedId.startsWith('text-')) {
          updateText(selectedId, updates);
        } else {
          updateImage(selectedId, updates);
        }
      }
    },
    [selectedId, updateText, updateImage],
  );

  const updateBrushCursor = (event: CanvasPointerEvent) => {
    const cursor = brushCursorRef.current;
    if (!cursor || !(event.evt instanceof MouseEvent)) return;

    const stroke = activeDrawStrokeRef.current;
    const frame = stroke && frames.find((item) => item.id === stroke.line.panelId);
    const point =
      stroke && frame
        ? { x: stroke.filteredPoint.x + frame.x, y: stroke.filteredPoint.y + frame.y }
        : artworkLayerRef.current?.getRelativePointerPosition();
    if (!point) return;

    cursor.style.opacity = '1';
    cursor.style.transform =
      `translate3d(${point.x * canvasZoom}px, ${point.y * canvasZoom}px, 0) ` +
      'translate(-50%, -50%)';
  };

  const hideBrushCursor = () => {
    if (brushCursorRef.current) brushCursorRef.current.style.opacity = '0';
  };

  const handleMouseDown = (event: CanvasPointerEvent) => {
    if (cropSession || ('button' in event.evt && event.evt.button !== 0)) return;
    if (tool === 'select') {
      const stage = event.target.getStage();
      const clickedOnEmpty = event.target === stage;
      const targetId = event.target.id() || null;
      const owner = event.target.findAncestor('.comic-panel')?.id();
      if (owner && owner !== activePanelId) {
        setPanelId(owner);
        const selectable =
          targetId?.startsWith('text-') || targetId?.startsWith('image-') ? targetId : null;
        setSelectedId(selectable ?? CANVAS_ID);
        crossPanelSelectRef.current = selectable
          ? { id: selectable, until: performance.now() + CROSS_PANEL_SELECT_CLICK_MS }
          : null;
        return;
      }
      const clickedOnCanvas = targetId === CANVAS_ID || targetId?.startsWith('panel-');
      const isSelectable = targetId?.startsWith('text-') || targetId?.startsWith('image-');
      const isTransformer = event.target.getParent()?.className === 'Transformer';

      if (clickedOnCanvas || clickedOnEmpty) {
        setSelectedId(CANVAS_ID);
        setExpansionDraft(null);
      } else if (!isSelectable && !isTransformer) {
        setSelectedId(null);
      } else if (isSelectable) {
        const id = targetId;
        if (!id) return;
        if (!multiSelect && !event.evt.shiftKey && !selectedMembers.includes(id))
          selectLayer(id, false);
        setExpansionDraft(null);
      }
      return;
    }

    if (tool === 'draw') {
      const pos = artworkLayerRef.current?.getRelativePointerPosition() ?? null;
      if (!pos || !canvas) return;
      if (pos.x < 0 || pos.y < 0 || pos.x > canvas.width || pos.y > canvas.height) return;
      const panel = frames.find(
        (frame) =>
          pos.x >= frame.x &&
          pos.x < frame.x + frame.width &&
          pos.y >= frame.y &&
          pos.y < frame.y + frame.height,
      );
      if (!panel) return;
      setPanelId(panel.id);
      if (panel.id !== activePanelId) setSelectedId(CANVAS_ID);
      savePendingHistory();
      const lineId = `line-${crypto.randomUUID()}`;
      const stroke = createDrawStroke(
        {
          id: lineId,
          panelId: panel.id,
          type: 'line',
          color: drawColor,
          strokeWidth: drawWidth,
          opacity: drawOpacity / 100,
          smoothing: drawSmoothing,
          zIndex: Date.now(),
        },
        { x: pos.x - panel.x, y: pos.y - panel.y },
        canvasZoom,
      );
      activeDrawStrokeRef.current = stroke;
      setLines((prev) => [...prev, stroke.line]);
      updateBrushCursor(event);
    }
  };

  const strokePointer = (p = artworkLayerRef.current?.getRelativePointerPosition()) => {
    const frame = frames.find((f) => f.id === activeDrawStrokeRef.current?.line.panelId);
    return p && frame ? { x: p.x - frame.x, y: p.y - frame.y } : null;
  };
  const handleMouseMove = (event: CanvasPointerEvent) => {
    const stroke = activeDrawStrokeRef.current;
    if (tool !== 'draw' || !stroke) {
      updateBrushCursor(event);
      return;
    }

    const point = strokePointer();
    if (!point) return;

    const next = appendDrawPoint(stroke, point);
    activeDrawStrokeRef.current = next;
    updateBrushCursor(event);
    if (next.line !== stroke.line) {
      setLines((current) => updateItemById(current, stroke.line.id, () => next.line));
    }
  };

  const finishDrawing = (point: ViewportPoint | null) => {
    const stroke = activeDrawStrokeRef.current;
    if (stroke) {
      activeDrawStrokeRef.current = null;
      const line = finishDrawStroke(stroke, point ?? stroke.pointer);
      const finishedLines = updateItemById(lines, line.id, () => line);
      setLines((current) => updateItemById(current, line.id, () => line));
      // Include the finished endpoint in the same undo entry as the stroke.
      const snapshot = { canvas, texts, lines: finishedLines, images } satisfies EditorSnapshot;
      if (!areEditorSnapshotsEqual(lastSaved.current, snapshot)) {
        saveHistorySnapshot(lastSaved.current);
        setFuture([]);
        lastSaved.current = snapshot;
      }
      setHasPendingHistoryChange(false);
    }
  };

  const handleMouseUp = (event: CanvasPointerEvent) => {
    finishDrawing(strokePointer());
    updateBrushCursor(event);
  };

  const handleMouseLeave = () => {
    hideBrushCursor();
    finishDrawing(null);
  };

  const cancelActiveCanvasInteraction = () => {
    const stroke = activeDrawStrokeRef.current;
    if (stroke) {
      setLines((currentLines) => removeItemById(currentLines, stroke.line.id));
      activeDrawStrokeRef.current = null;
    }

    stageRef.current?.find('Transformer').forEach((node) => {
      if (node instanceof Konva.Transformer) node.stopTransform();
    });

    stageRef.current
      ?.find((node: Konva.Node) => node.isDragging())
      .forEach((node) => node.stopDrag());
  };

  const createSelectedElementPinchGesture = (initialDistance: number): PinchGesture | null => {
    if (cropSession || selectedId === CANVAS_ID || selectedMembers.length === 0) return null;

    const singleObject = selectedUnits.length === 1 && selectedUnits[0].type !== 'group';
    if (!singleObject) {
      const layer = artworkLayerRef.current;
      if (!layer) return null;
      const members: SelectionPinchGesture['members'] = [];
      const boxes = [];
      for (const id of selectedMembers) {
        const node = layer.findOne(`#${id}`);
        const parent = node?.getParent();
        if (!node || !parent) continue;
        const box = node.getClientRect({ relativeTo: parent });
        const image = images.find((item) => item.id === id);
        if (image) {
          if (image.width <= 0 || image.height <= 0) continue;
          members.push({
            kind: 'image',
            id,
            x: image.x,
            y: image.y,
            width: image.width,
            height: image.height,
            scaleX: image.scaleX ?? 1,
            scaleY: image.scaleY ?? 1,
            rotation: image.rotation ?? 0,
          });
          boxes.push(box);
          continue;
        }
        const text = texts.find((item) => item.id === id);
        if (!text || !(node instanceof Konva.Text)) continue;
        const width = node.width();
        const height = node.height();
        if (width <= 0 || height <= 0) continue;
        members.push({
          kind: 'text',
          id,
          x: text.x,
          y: text.y,
          width,
          height,
          rotation: text.rotation ?? 0,
          fontSize: text.fontSize,
          strokeWidth: text.strokeWidth,
          hasWidth: text.width !== undefined,
          shadowBlur: text.shadowBlur ?? 0,
          shadowOffsetX: text.shadowOffsetX ?? 0,
          shadowOffsetY: text.shadowOffsetY ?? 0,
        });
        boxes.push(box);
      }
      const origin = boundsCenter(boxes);
      if (!origin || members.length === 0) return null;
      return { kind: 'selection', initialDistance, origin, members };
    }

    if (!selectedId) return null;
    const node = artworkLayerRef.current?.findOne(`#${selectedId}`);
    if (!node) return null;

    const width = node.width();
    const height = node.height();
    if (width <= 0 || height <= 0) return null;

    const selectedImage = images.find((image) => image.id === selectedId);
    if (selectedImage) {
      const scaleX = selectedImage.scaleX ?? 1;
      const scaleY = selectedImage.scaleY ?? 1;
      const rotation = selectedImage.rotation ?? 0;
      return {
        kind: 'image',
        elementId: selectedImage.id,
        initialDistance,
        initialScaleX: scaleX,
        initialScaleY: scaleY,
        width: selectedImage.width,
        height: selectedImage.height,
        rotation,
        center: elementCenter(
          selectedImage.x,
          selectedImage.y,
          selectedImage.width,
          selectedImage.height,
          scaleX,
          scaleY,
          rotation,
        ),
      };
    }

    const selectedText = texts.find((text) => text.id === selectedId);
    if (!selectedText) return null;

    const rotation = selectedText.rotation ?? 0;
    return {
      kind: 'text',
      elementId: selectedText.id,
      initialDistance,
      initialFontSize: selectedText.fontSize,
      initialStrokeWidth: selectedText.strokeWidth,
      width,
      height,
      rotation,
      center: elementCenter(selectedText.x, selectedText.y, width, height, 1, 1, rotation),
    };
  };

  const handleCanvasTouchStart = (event: Konva.KonvaEventObject<TouchEvent>) => {
    const touches = event.evt.touches;
    if (touches.length < 2) {
      if (!suppressSingleTouchRef.current) handleMouseDown(event);
      return;
    }

    event.evt.preventDefault();
    suppressSingleTouchRef.current = true;
    cancelActiveCanvasInteraction();
    if (canvasPinchGestureRef.current) return;

    const canvasViewport = canvasViewportRef.current;
    if (!canvasViewport) return;

    const firstPoint = getTouchPoint(touches[0]);
    const secondPoint = getTouchPoint(touches[1]);
    const center = getPointCenter(firstPoint, secondPoint);
    const initialDistance = getPointDistance(firstPoint, secondPoint);
    if (initialDistance <= 0) return;

    const targetId = event.target.id();
    const pinchStartedOnSelection =
      selectedMembers.includes(targetId) || event.target.getParent()?.className === 'Transformer';
    const elementGesture =
      !cropSession && pinchStartedOnSelection
        ? createSelectedElementPinchGesture(initialDistance)
        : null;
    if (elementGesture) {
      canvasPinchGestureRef.current = elementGesture;
      return;
    }

    canvasPinchGestureRef.current = {
      kind: 'canvas',
      focalPoint: getLogicalPointAtClientPosition(
        canvasViewport.getBoundingClientRect(),
        center,
        canvasZoom,
      ),
      initialDistance,
      initialZoom: canvasZoom,
    };
    showZoomHud();
  };

  const handleCanvasTouchMove = (event: Konva.KonvaEventObject<TouchEvent>) => {
    const gesture = canvasPinchGestureRef.current;
    const touches = event.evt.touches;
    if (!gesture) {
      if (!suppressSingleTouchRef.current) handleMouseMove(event);
      return;
    }
    if (touches.length < 2) return;

    event.evt.preventDefault();
    const firstPoint = getTouchPoint(touches[0]);
    const secondPoint = getTouchPoint(touches[1]);
    const scale = getPinchScale(gesture.initialDistance, getPointDistance(firstPoint, secondPoint));

    if (gesture.kind === 'image') {
      const scaleX = gesture.initialScaleX * scale;
      const scaleY = gesture.initialScaleY * scale;
      const position = elementPositionForCenter(
        gesture.center,
        gesture.width,
        gesture.height,
        scaleX,
        scaleY,
        gesture.rotation,
      );
      updateImage(gesture.elementId, {
        x: round2(position.x),
        y: round2(position.y),
        scaleX: round2(scaleX),
        scaleY: round2(scaleY),
      });
      return;
    }

    if (gesture.kind === 'text') {
      const width = gesture.width * scale;
      const height = gesture.height * scale;
      const position = elementPositionForCenter(
        gesture.center,
        width,
        height,
        1,
        1,
        gesture.rotation,
      );
      updateText(gesture.elementId, {
        x: round2(position.x),
        y: round2(position.y),
        width: round2(width),
        fontSize: round2(Math.max(5, gesture.initialFontSize * scale)),
        strokeWidth: round2(Math.max(0, gesture.initialStrokeWidth * scale)),
      });
      return;
    }

    if (gesture.kind === 'selection') {
      for (const member of gesture.members) {
        if (member.kind === 'image') {
          const next = scaleImageAround(member, gesture.origin, scale);
          updateImage(member.id, {
            x: round2(next.x),
            y: round2(next.y),
            scaleX: round2(next.scaleX),
            scaleY: round2(next.scaleY),
          });
          continue;
        }
        const next = scaleTextAround(member, gesture.origin, scale);
        updateText(member.id, {
          x: round2(next.x),
          y: round2(next.y),
          fontSize: round2(next.fontSize),
          strokeWidth: round2(next.strokeWidth),
          shadowBlur: round2(next.shadowBlur),
          shadowOffsetX: round2(next.shadowOffsetX),
          shadowOffsetY: round2(next.shadowOffsetY),
          ...(next.width !== undefined ? { width: round2(next.width) } : {}),
        });
      }
      return;
    }

    const center = getPointCenter(firstPoint, secondPoint);
    const zoom = getPinchZoom(
      gesture.initialZoom,
      gesture.initialDistance,
      getPointDistance(firstPoint, secondPoint),
      MIN_CANVAS_ZOOM,
      MAX_CANVAS_ZOOM,
    );

    setIsFitZoom(false);
    setCanvasZoom(zoom);
    showZoomHud();

    if (gestureFrameRef.current !== null) {
      window.cancelAnimationFrame(gestureFrameRef.current);
    }
    gestureFrameRef.current = window.requestAnimationFrame(() => {
      gestureFrameRef.current = null;
      const canvasArea = canvasAreaRef.current;
      const canvasViewport = canvasViewportRef.current;
      if (!canvasArea || !canvasViewport) return;
      if (zoom <= fitZoom) {
        canvasArea.scrollTo({ left: 0, top: 0 });
        return;
      }

      const delta = getScrollDeltaForLogicalPoint(
        canvasViewport.getBoundingClientRect(),
        center,
        gesture.focalPoint,
        zoom,
      );
      canvasArea.scrollBy({ left: delta.x, top: delta.y });
    });
  };

  const handleCanvasTouchEnd = (event: Konva.KonvaEventObject<TouchEvent>) => {
    if (canvasPinchGestureRef.current) {
      event.evt.preventDefault();
      if (event.evt.touches.length < 2) canvasPinchGestureRef.current = null;
      if (event.evt.touches.length === 0) suppressSingleTouchRef.current = false;
      showZoomHud();
      return;
    }

    if (suppressSingleTouchRef.current) {
      if (event.evt.touches.length === 0) suppressSingleTouchRef.current = false;
      return;
    }
    const touch = event.evt.changedTouches[0];
    const viewport = canvasViewportRef.current;
    const point =
      touch && viewport
        ? getLogicalPointAtClientPosition(
            viewport.getBoundingClientRect(),
            getTouchPoint(touch),
            canvasZoom,
          )
        : null;
    finishDrawing(point ? strokePointer(point) : null);
  };

  const handleCanvasDoubleTap = (event: Konva.KonvaEventObject<TouchEvent>) => {
    if (tool !== 'select' || cropSession) return;

    event.evt.preventDefault();
    if (!isFitZoom && Math.abs(canvasZoom - fitZoom) > 0.005) {
      fitCanvasToViewport();
      return;
    }

    const touch = event.evt.changedTouches[0];
    if (!touch) return;
    setManualCanvasZoomAtClientPoint(fitZoom >= 1 ? 2 : 1, getTouchPoint(touch));
  };

  const exportMeme = useCallback(
    (format: 'png' | 'jpeg' | 'webp' | 'clipboard') => {
      if (!canvas || cropSession) return;
      setIsExportMenuOpen(false);
      void runWithFeedback(
        async () => {
          const artworkLayer = artworkLayerRef.current;
          if (!artworkLayer) throw new Error('There is no canvas to export.');
          const previousPosition = artworkLayer.position();
          const previousScale = artworkLayer.scale();
          let renderedCanvas: HTMLCanvasElement;
          try {
            artworkLayer.position({ x: 0, y: 0 });
            artworkLayer.scale({ x: 1, y: 1 });
            renderedCanvas = artworkLayer.toCanvas({
              x: 0,
              y: 0,
              width: canvas.width,
              height: canvas.height,
              pixelRatio: 2,
            });
          } finally {
            artworkLayer.position(previousPosition);
            artworkLayer.scale(previousScale);
            artworkLayer.batchDraw();
          }

          if (format === 'clipboard') {
            await copyCanvasToClipboard(renderedCanvas);
            return;
          }

          if (format === 'jpeg' && canvas.fill.type === 'transparent') {
            const context = renderedCanvas.getContext('2d');
            if (!context) throw new Error('The export canvas could not be created.');
            context.globalCompositeOperation = 'destination-over';
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, renderedCanvas.width, renderedCanvas.height);
          }
          const uri = renderedCanvas.toDataURL(`image/${format}`, 0.95);
          if (!uri.startsWith(`data:image/${format};`)) {
            throw new Error(`The browser could not encode ${format.toUpperCase()}.`);
          }
          downloadImage(uri, `memesquid-${new Date().toISOString().slice(0, 10)}.${format}`);
        },
        {
          success:
            format === 'clipboard'
              ? 'Meme copied to the clipboard.'
              : `${format.toUpperCase()} download started.`,
          error:
            format === 'clipboard'
              ? 'The meme could not be copied. Try downloading it as PNG instead.'
              : 'The meme could not be exported. Try again or choose another format.',
        },
      );
    },
    [canvas, cropSession, runWithFeedback],
  );

  const exportBackgroundRemovedPng = useCallback(
    (image: ImageElement) => {
      void runWithFeedback(
        () => {
          const width = image.image.width;
          const height = image.image.height;
          if (width === 0 || height === 0) throw new Error('The image is not ready to download.');
          const imageCanvas = document.createElement('canvas');
          imageCanvas.width = width;
          imageCanvas.height = height;
          const context = imageCanvas.getContext('2d');
          if (!context) throw new Error('The export canvas could not be created.');
          context.drawImage(image.image, 0, 0);
          downloadImage(
            imageCanvas.toDataURL('image/png'),
            `background-removed-${new Date().toISOString().slice(0, 10)}.png`,
          );
        },
        {
          success: 'Transparent PNG download started.',
          error: 'The transparent PNG could not be exported. Try again.',
        },
      );
    },
    [runWithFeedback],
  );

  const feedbackNotice = <FeedbackNotice notice={notice} onDismiss={dismissNotice} />;
  const selectedText = texts.find((t) => t.id === selectedId);
  const selectedImage = images.find((i) => i.id === selectedId);
  const isCanvasScrollable = Boolean(canvas && canvasZoom > fitZoom + 0.001);
  const cropSource = cropSession ? getCropSource(cropSession) : null;
  const cropAspectRatio =
    cropSession && cropSource ? getCropAspectRatio(cropSession.aspect, cropSource) : null;
  const cropTargetImage =
    cropSession?.kind === 'image'
      ? images.find((candidate) => candidate.id === cropSession.targetId)
      : undefined;
  const cropProjection =
    cropSession && cropSource
      ? cropSession.kind === 'canvas'
        ? createCanvasCropProjection(canvasZoom)
        : cropTargetImage
          ? createImageCropProjection(
              {
                ...cropTargetImage,
                x: cropTargetImage.x + (activePanel?.x ?? 0),
                y: cropTargetImage.y + (activePanel?.y ?? 0),
              },
              cropSource,
              canvasZoom,
            )
          : null
      : null;
  const stageMetrics = canvas
    ? getStageViewportMetrics(canvas.width, canvas.height, canvasZoom)
    : null;
  const showTransformer = selectedMembers.length > 0 && tool === 'select' && !cropSession;
  const selectionRefreshKey = stageMetrics
    ? selectedText
      ? `${stageMetrics.stageScale}:${stageMetrics.cssScale}:${stageMetrics.stageBleed}:${isCoarsePointer}:${selectedText.x}:${selectedText.y}:${selectedText.width ?? 'auto'}:${selectedText.fontSize}:${selectedText.strokeWidth}:${selectedText.rotation ?? 0}:${selectedText.text}:${selectedText.fontFamily}:${selectedText.fontWeight}:${selectedText.allCaps}`
      : selectedImage
        ? `${stageMetrics.stageScale}:${stageMetrics.cssScale}:${stageMetrics.stageBleed}:${isCoarsePointer}:${selectedImage.x}:${selectedImage.y}:${selectedImage.width}:${selectedImage.height}:${selectedImage.scaleX ?? 1}:${selectedImage.scaleY ?? 1}:${selectedImage.rotation ?? 0}:${selectedImage.crop.x}:${selectedImage.crop.y}:${selectedImage.crop.width}:${selectedImage.crop.height}`
        : ''
    : '';
  const mobileControlsTitle = cropSession
    ? cropSession.kind === 'canvas'
      ? 'Crop canvas'
      : 'Crop image'
    : tool === 'draw'
      ? 'Draw'
      : selectedGroup
        ? 'Group'
        : selectedUnits.length > 1
          ? 'Selection'
          : selectedText
            ? 'Text'
            : selectedImage
              ? 'Image'
              : selectedId === CANVAS_ID
                ? 'Canvas'
                : 'Properties';

  const layerLabel = (element: (typeof allElements)[number]) =>
    element.type === 'group'
      ? `Group (${element.members.length} objects)`
      : element.type === 'text'
        ? `Text: ${element.text || 'empty text'}`
        : `Image ${images.findIndex((image) => image.id === element.id) + 1}`;
  const groupingButton =
    selectedGroup || selectedUnits.length > 1 ? (
      <button
        type="button"
        onClick={selectedGroup ? ungroupSelection : groupSelection}
        title={selectedGroup ? 'Ungroup (Ctrl/Cmd Shift G)' : 'Group (Ctrl/Cmd G)'}
        className="flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-3 text-sm font-medium text-on-accent hover:bg-accent-hover"
      >
        {selectedGroup ? <Ungroup size={16} /> : <GroupIcon size={16} />}
        {selectedGroup ? 'Ungroup' : 'Group objects'}
      </button>
    ) : null;
  const showExpansionControls =
    canvas &&
    !canvas.comic &&
    !showComicTools &&
    selectedId === CANVAS_ID &&
    tool === 'select' &&
    !expansionDraft &&
    !cropSession;
  const canvasDescription = canvas
    ? `Meme canvas, ${canvas.width} by ${canvas.height} pixels. ${images.length} ${images.length === 1 ? 'image' : 'images'}, ${texts.length} text ${texts.length === 1 ? 'element' : 'elements'}, and ${lines.length} drawn ${lines.length === 1 ? 'line' : 'lines'}.${texts.length > 0 ? ` Text content: ${texts.map((text) => text.text || 'empty text').join('; ')}.` : ''}`
    : 'No meme canvas has been created yet.';

  return (
    <div className="flex flex-col h-dvh bg-background text-content-strong font-sans selection:bg-accent selection:text-on-accent">
      <a
        href="#editor-workspace"
        className="sr-only z-[100] rounded-lg bg-accent-hover px-4 py-2 font-medium text-on-accent focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to meme editor
      </a>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      {/* Header */}
      <header className="safe-header relative z-40 flex min-h-14 items-center justify-between border-b border-border bg-background px-3 py-1.5 md:min-h-0 md:px-4 md:py-2">
        <a
          href="/"
          aria-label="MemeSquid home"
          onClick={(event) => {
            if (!canvas) return;
            event.preventDefault();
            setIsStartOverOpen(true);
          }}
          className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-on-accent">
            <SquidMark className="h-7 w-7" />
          </div>
          <h1
            className={`${canvas ? 'hidden min-[430px]:block' : 'block'} min-w-0 text-base font-semibold text-content-strong md:block`}
          >
            MemeSquid
          </h1>
        </a>

        {!canvas && (
          <button
            type="button"
            onClick={() => setIsAboutOpen(true)}
            aria-label="About MemeSquid"
            className="flex h-11 w-11 items-center justify-center rounded-full text-content-muted transition-colors hover:bg-surface hover:text-content-strong md:hidden"
          >
            <HelpCircle size={21} />
          </button>
        )}

        <div className={`${canvas ? 'flex' : 'hidden md:flex'} items-center gap-1 md:gap-3`}>
          <div className="flex items-center gap-1 border-r border-border pr-2 md:pr-3">
            <button
              type="button"
              onClick={undo}
              disabled={Boolean(cropSession) || (past.length === 0 && !hasPendingHistoryChange)}
              aria-label="Undo last change"
              className="flex h-11 w-11 items-center justify-center rounded-md text-content-muted transition-colors hover:bg-surface hover:text-content-strong disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-content-muted pointer-fine:h-9 pointer-fine:w-9"
              title="Undo (Ctrl/Cmd Z)"
            >
              <Undo2 size={18} />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={Boolean(cropSession) || future.length === 0}
              aria-label="Redo last change"
              className="flex h-11 w-11 items-center justify-center rounded-md text-content-muted transition-colors hover:bg-surface hover:text-content-strong disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-content-muted pointer-fine:h-9 pointer-fine:w-9"
              title="Redo (Ctrl/Cmd Shift Z or Ctrl Y)"
            >
              <Redo2 size={18} />
            </button>
          </div>
          <div className="relative z-50">
            <div className="flex h-11 items-stretch pointer-fine:h-9">
              <button
                type="button"
                onClick={() => exportMeme('png')}
                disabled={!canvas || Boolean(cropSession)}
                aria-label="Export meme as PNG"
                className="flex h-full min-w-11 items-center justify-center gap-2 rounded-l-md border-r border-accent-strong bg-accent px-3 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Share2 size={16} className="h-4 w-4 md:hidden" />
                <Download size={16} className="hidden h-4 w-4 md:block" />{' '}
                <span className="hidden sm:inline">Export</span>
              </button>
              <button
                ref={exportMenuButtonRef}
                type="button"
                onClick={() => setIsExportMenuOpen(!isExportMenuOpen)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setIsExportMenuOpen(true);
                    window.requestAnimationFrame(() =>
                      exportMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus(),
                    );
                  }
                }}
                disabled={!canvas || Boolean(cropSession)}
                aria-label="Choose export format"
                aria-expanded={isExportMenuOpen}
                aria-controls={isExportMenuOpen ? 'export-menu' : undefined}
                className="flex h-full w-11 items-center justify-center rounded-r-md bg-accent text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40 pointer-fine:w-8"
              >
                <ChevronDown size={16} className="w-4 h-4" />
              </button>
            </div>

            {isExportMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-[105]"
                  onClick={() => setIsExportMenuOpen(false)}
                  aria-hidden="true"
                />
                <div
                  ref={exportMenuRef}
                  id="export-menu"
                  role="group"
                  aria-label="Export options"
                  onBlur={(event) => {
                    if (
                      !(event.relatedTarget instanceof Node) ||
                      !event.currentTarget.contains(event.relatedTarget)
                    ) {
                      setIsExportMenuOpen(false);
                    }
                  }}
                  className="absolute right-0 top-full z-[110] mt-1 w-48 overflow-hidden rounded-lg border border-border bg-surface p-1 shadow-lg"
                >
                  <button
                    type="button"
                    onClick={() => exportMeme('clipboard')}
                    className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm text-content hover:bg-surface-hover hover:text-content-strong pointer-fine:min-h-9"
                  >
                    <Copy size={14} /> Copy to clipboard
                  </button>
                  <div role="separator" className="my-1 h-px bg-border" />
                  <button
                    type="button"
                    onClick={() => exportMeme('png')}
                    className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm text-content hover:bg-surface-hover hover:text-content-strong pointer-fine:min-h-9"
                  >
                    <ImageIcon size={14} /> Download as PNG
                  </button>
                  <button
                    type="button"
                    onClick={() => exportMeme('jpeg')}
                    className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm text-content hover:bg-surface-hover hover:text-content-strong pointer-fine:min-h-9"
                  >
                    <ImageIcon size={14} /> Download as JPG
                  </button>
                  <button
                    type="button"
                    onClick={() => exportMeme('webp')}
                    className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm text-content hover:bg-surface-hover hover:text-content-strong pointer-fine:min-h-9"
                  >
                    <ImageIcon size={14} /> Download as WEBP
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>
      {!isEditorDialogOpen && (
        <div className="pointer-events-none fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[65] mx-auto max-w-md md:bottom-6 md:left-20 md:right-[21rem]">
          {feedbackNotice}
        </div>
      )}

      <main className="flex flex-col md:flex-row flex-1 overflow-hidden relative">
        {/* Toolbar */}
        <aside
          role="group"
          aria-label="Editor tools"
          className={`${canvas ? 'grid' : 'hidden'} mobile-toolbar z-20 order-2 w-full shrink-0 grid-cols-5 border-t border-border bg-background md:order-1 md:flex md:h-auto md:w-14 md:overflow-y-auto md:flex-col md:items-center md:justify-start md:border-r md:border-t-0 md:px-0 md:py-2`}
        >
          <div className="contents md:flex md:flex-col md:items-center md:gap-1">
            <button
              type="button"
              onClick={() => {
                setIsMobileLayersOpen(true);
                setIsMobileAddOpen(false);
                setIsMobilePropsOpen(false);
              }}
              disabled={Boolean(cropSession)}
              aria-label="Open layers"
              aria-expanded={isMobileLayersOpen}
              aria-controls="mobile-layers"
              className={`mobile-only-tab mobile-tab-item order-1 md:hidden ${isMobileLayersOpen ? 'text-accent-hover' : 'text-content-muted'}`}
              title="Layers"
            >
              <Layers3 size={20} />
              <span className="md:hidden">Layers</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTool('select');
                setMultiSelect(false);
                setIsMobilePropsOpen(false);
              }}
              disabled={Boolean(cropSession)}
              aria-label="Select tool"
              aria-pressed={tool === 'select' && !multiSelect && !cropSession}
              className={`hidden md:order-1 md:flex ${TOOLBAR_BUTTON_CLASS} ${tool === 'select' && !multiSelect && !cropSession ? TOOLBAR_BUTTON_ACTIVE_CLASS : TOOLBAR_BUTTON_IDLE_CLASS}`}
              title="Select (Shift-click to select multiple objects)"
            >
              <MousePointer2 size={20} />
            </button>
            <button
              type="button"
              aria-label="Select multiple objects"
              aria-pressed={multiSelect}
              title="Select multiple objects (or Shift-click)"
              disabled={Boolean(cropSession) || allElements.length < 2}
              onClick={() => {
                setTool('select');
                setMultiSelect((value) => !value);
              }}
              className={`hidden md:order-1 md:flex ${TOOLBAR_BUTTON_CLASS} ${multiSelect ? TOOLBAR_BUTTON_ACTIVE_CLASS : TOOLBAR_BUTTON_IDLE_CLASS} disabled:opacity-40`}
            >
              <GroupIcon size={20} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (cropSession) openMobileProps();
                else if (canvas?.comic && selectedImage) beginImageCrop(selectedImage.id);
                else beginCanvasCrop();
              }}
              disabled={Boolean(canvas?.comic && !selectedImage && !cropSession)}
              aria-label={
                cropSession ? 'Crop settings' : canvas?.comic ? 'Crop image' : 'Crop canvas'
              }
              aria-pressed={Boolean(cropSession)}
              className={`mobile-tab-item order-3 md:order-2 md:flex md:h-11 md:w-11 md:items-center md:justify-center md:rounded-md md:transition-colors md:pointer-fine:h-10 md:pointer-fine:w-10 ${cropSession ? 'text-accent-hover md:bg-accent/15' : 'text-content-muted md:hover:bg-surface md:hover:text-content-strong'}`}
              title={cropSession ? 'Crop settings' : canvas?.comic ? 'Crop image' : 'Crop canvas'}
            >
              <CropIcon size={20} />
              <span className="md:hidden">Crop</span>
            </button>
            <button
              type="button"
              aria-label="Comic panels"
              title="Comic panels"
              disabled={!canvas || Boolean(cropSession || expansionDraft)}
              aria-pressed={Boolean(canvas?.comic || showComicTools)}
              onClick={() => {
                selectCanvas();
                setShowComicTools((value) => !value);
              }}
              className={`hidden md:order-5 md:flex ${TOOLBAR_BUTTON_CLASS} ${canvas?.comic || showComicTools ? TOOLBAR_BUTTON_ACTIVE_CLASS : TOOLBAR_BUTTON_IDLE_CLASS}`}
            >
              <PanelsTopLeft size={20} />
            </button>
            <button
              type="button"
              onClick={selectCanvas}
              disabled={!canvas || Boolean(cropSession)}
              aria-label="Canvas settings"
              className={`hidden md:order-5 md:flex ${TOOLBAR_BUTTON_CLASS} ${TOOLBAR_BUTTON_IDLE_CLASS}`}
              title="Canvas settings"
            >
              <LayoutPanelTop size={20} />
            </button>
            <button
              type="button"
              onClick={() => {
                setTool('draw');
                setIsMobileAddOpen(false);
                setIsMobileLayersOpen(false);
                openMobileProps();
              }}
              disabled={!canvas || Boolean(cropSession)}
              aria-label="Draw tool"
              aria-pressed={tool === 'draw'}
              className={`mobile-tab-item order-4 md:order-3 md:flex md:h-11 md:w-11 md:items-center md:justify-center md:rounded-md md:transition-colors md:pointer-fine:h-10 md:pointer-fine:w-10 ${tool === 'draw' ? 'text-accent-hover md:bg-accent/15' : 'text-content-muted md:hover:bg-surface md:hover:text-content-strong'}`}
              title="Draw Tool"
            >
              <Pencil size={20} />
              <span className="md:hidden">Draw</span>
            </button>
            <div
              className="hidden md:order-4 md:my-1.5 md:block md:h-px md:w-6 md:bg-border"
              aria-hidden="true"
            />
            <button
              type="button"
              onClick={() => {
                setIsMobileAddOpen(true);
                setIsMobileLayersOpen(false);
                setIsMobilePropsOpen(false);
              }}
              disabled={!canvas || Boolean(cropSession)}
              aria-controls="mobile-add"
              aria-label="Add to meme"
              aria-expanded={isMobileAddOpen}
              className={`mobile-only-tab mobile-tab-item order-2 md:hidden ${isMobileAddOpen ? 'text-accent-hover' : 'text-content-muted'}`}
            >
              <Plus size={20} />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={addText}
              disabled={!canvas || Boolean(cropSession)}
              aria-label="Add text"
              className={`hidden md:order-7 md:flex ${TOOLBAR_BUTTON_CLASS} ${TOOLBAR_BUTTON_IDLE_CLASS}`}
              title="Add Text"
            >
              <Type size={20} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!selectedMembers.length && !selectedId) selectCanvas();
                setTool('select');
                setIsMobileAddOpen(false);
                setIsMobileLayersOpen(false);
                openMobileProps();
              }}
              aria-label={cropSession ? 'Crop settings' : 'Adjust selection'}
              aria-expanded={isMobilePropsOpen}
              aria-controls="meme-controls"
              className={`mobile-only-tab mobile-tab-item order-5 md:hidden ${isMobilePropsOpen ? 'text-accent-hover' : 'text-content-muted'}`}
            >
              <Settings2 size={20} />
              <span>Adjust</span>
            </button>

            <button
              type="button"
              onClick={() => setIsTemplateLibraryOpen(true)}
              disabled={Boolean(cropSession)}
              aria-label="Browse meme templates"
              className={`hidden md:order-6 md:flex ${TOOLBAR_BUTTON_CLASS} ${TOOLBAR_BUTTON_IDLE_CLASS}`}
              title="Templates"
            >
              <TemplateLibraryIcon size={20} />
            </button>
            <button
              type="button"
              onClick={() => {
                pendingImagePlacementRef.current = null;
                addImageInputRef.current?.click();
              }}
              disabled={Boolean(cropSession)}
              className={`hidden md:order-8 md:flex ${TOOLBAR_BUTTON_CLASS} ${TOOLBAR_BUTTON_IDLE_CLASS}`}
              title="Add Image"
              aria-label="Add image"
            >
              <ImagePlus size={20} />
            </button>
            <input
              ref={addImageInputRef}
              type="file"
              className="hidden"
              onChange={onFileUpload}
              accept={IMAGE_ACCEPT}
            />
          </div>

          <div className="mt-auto hidden md:block">
            <button
              type="button"
              onClick={() => setIsAboutOpen(true)}
              aria-label="About MemeSquid"
              className={`flex ${TOOLBAR_BUTTON_CLASS} ${TOOLBAR_BUTTON_IDLE_CLASS}`}
              title="About"
            >
              <HelpCircle size={20} />
            </button>
          </div>
        </aside>

        {/* Canvas Area */}
        <div className="relative order-1 flex min-h-0 min-w-0 flex-1 flex-col md:order-2">
          {cropSession && (
            <div className="z-30 flex shrink-0 justify-center border-b border-border bg-background/95 px-3 py-2">
              <CropControlBar
                ariaLabel={
                  cropSession.kind === 'canvas' ? 'Canvas crop controls' : 'Image crop controls'
                }
                label={`${Math.round(cropSession.draft.width)} × ${Math.round(cropSession.draft.height)}`}
                onApply={applyCrop}
                onCancel={cancelCrop}
                onReset={resetCrop}
              />
            </div>
          )}
          {canvas &&
            layout &&
            (canvas.comic || showComicTools) &&
            !cropSession &&
            !expansionDraft && (
              <ComicPanelControls
                layout={layout}
                active={activePanelId}
                onAdd={addPanel}
                onSelect={(id) => {
                  selectPanel(id);
                  revealPanel(id);
                }}
              />
            )}
          {canvas && showExpansionControls && (
            <CanvasEdgeControls canvas={canvas} onAdd={openExpansion} mobile />
          )}
          {!cropSession && !expansionDraft && selectedImage && tool === 'select' && (
            <div className="z-30 flex shrink-0 justify-center border-b border-border bg-background/95 px-2 py-1.5 md:hidden">
              <ImageContextualControls
                image={selectedImage}
                backgroundRemovalState={bgRemovalState}
                onFlip={flipImage}
                onCrop={beginImageCrop}
                onRemoveBackground={requestBackgroundRemoval}
                onRestoreBackground={restoreImageBackground}
                onDelete={deleteElement}
                onDownloadPng={exportBackgroundRemovedPng}
              />
            </div>
          )}
          <section
            id="editor-workspace"
            ref={canvasAreaRef}
            tabIndex={-1}
            aria-labelledby="editor-workspace-title"
            className={`relative flex min-h-0 flex-1 bg-canvas ${
              !canvas
                ? 'items-start justify-center overflow-auto p-0 md:items-center md:p-8'
                : isCanvasScrollable || expansionDraft
                  ? 'items-start justify-start overflow-auto p-14'
                  : 'items-center justify-center overflow-hidden p-3 md:p-8'
            }`}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) selectCanvas();
            }}
          >
            <h2 id="editor-workspace-title" className="sr-only">
              Meme editor workspace
            </h2>
            {!canvas || !stageMetrics ? (
              <div className="flex min-h-full w-full max-w-xl flex-col items-center justify-center md:min-h-0">
                <div className="flex w-full flex-col items-center justify-center px-4 py-8 text-center sm:px-6">
                  <h2 className="text-2xl font-semibold text-content-strong md:text-3xl">
                    Make a meme
                  </h2>
                  <p className="mt-2 max-w-md text-sm leading-relaxed text-content-muted">
                    Start from a template, upload an image, or begin with a blank canvas. Everything
                    runs locally in your browser.
                  </p>
                  <div className="mt-6 flex w-full max-w-sm flex-col items-stretch justify-center gap-2 md:max-w-none md:flex-row md:items-center">
                    <button
                      type="button"
                      onClick={() => setIsTemplateLibraryOpen(true)}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover pointer-fine:min-h-10"
                    >
                      <TemplateLibraryIcon size={16} /> Browse templates
                    </button>
                    <button
                      type="button"
                      onClick={() => addImageInputRef.current?.click()}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border-strong px-4 text-sm font-medium text-content-strong transition-colors hover:bg-surface pointer-fine:min-h-10"
                    >
                      <ImageIcon size={16} /> Upload image
                    </button>
                    <button
                      type="button"
                      onClick={createBlankCanvas}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border-strong px-4 text-sm font-medium text-content-strong transition-colors hover:bg-surface pointer-fine:min-h-10"
                    >
                      <LayoutPanelTop size={16} /> Blank canvas
                    </button>
                  </div>
                  <p className="mt-5 hidden text-xs text-content-subtle min-[375px]:block">
                    You can also drop or paste an image. PNG, JPG, WEBP, and SVG are supported.
                  </p>
                  {canInstall && (
                    <button
                      type="button"
                      onClick={() => void install()}
                      className="mt-6 flex w-full max-w-sm items-center gap-3 rounded-lg border border-border p-3 text-left transition-colors hover:bg-surface"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface text-content-secondary">
                        {installMode === 'ios-instructions' ? (
                          <Share2 size={18} />
                        ) : (
                          <Smartphone size={18} />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-content-strong">
                          {installMode === 'ios-instructions'
                            ? 'Add to Home Screen'
                            : 'Install MemeSquid'}
                        </span>
                        <span className="mt-0.5 block text-xs text-content-muted">
                          {installMode === 'ios-instructions'
                            ? 'Open like an app and keep editing offline.'
                            : 'Launch faster and work offline.'}
                        </span>
                      </span>
                      <ChevronDown size={18} className="-rotate-90 text-content-subtle" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                ref={canvasViewportRef}
                role="region"
                aria-label="Meme canvas editor"
                aria-describedby="canvas-description"
                className="canvas-gesture-surface relative shrink-0 leading-[0]"
                style={{
                  width: canvas.width * canvasZoom,
                  height: canvas.height * canvasZoom,
                  marginTop:
                    expansionDraft?.side === 'top' ? expansionDraft.size * canvasZoom : undefined,
                  marginRight:
                    expansionDraft?.side === 'right' ? expansionDraft.size * canvasZoom : undefined,
                  marginBottom:
                    expansionDraft?.side === 'bottom'
                      ? expansionDraft.size * canvasZoom
                      : undefined,
                  marginLeft:
                    expansionDraft?.side === 'left' ? expansionDraft.size * canvasZoom : undefined,
                }}
              >
                <p id="canvas-description" className="sr-only">
                  {canvasDescription}
                </p>
                <div className="keyboard-layer-controls" role="group" aria-label="Canvas layers">
                  <span className="text-xs font-medium text-content">Select layer</span>
                  <button
                    type="button"
                    onClick={() => setSelectedId(CANVAS_ID)}
                    aria-pressed={selectedId === CANVAS_ID}
                  >
                    Canvas
                  </button>
                  {allElements.map((element) => (
                    <button
                      key={`keyboard-${element.id}`}
                      type="button"
                      onClick={(event) => selectLayer(element.id, multiSelect || event.shiftKey)}
                      aria-pressed={selectedUnits.includes(element)}
                    >
                      {layerLabel(element)}
                    </button>
                  ))}
                </div>
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-0 overflow-hidden shadow-lg ${canvas.fill.type === 'transparent' ? 'canvas-transparency-grid' : ''}`}
                >
                  {tool === 'draw' && (
                    <div
                      ref={brushCursorRef}
                      aria-hidden="true"
                      className="pointer-events-none absolute left-0 top-0 z-10 box-border overflow-hidden rounded-full border border-white opacity-0 shadow-[0_0_0_1px_rgba(0,0,0,0.85)] will-change-transform"
                      style={{
                        width: drawWidth * canvasZoom,
                        height: drawWidth * canvasZoom,
                      }}
                    >
                      <div
                        className="h-full w-full opacity-20"
                        style={{ backgroundColor: drawColor }}
                      />
                    </div>
                  )}
                </div>
                <Stage
                  width={stageMetrics.stageWidth}
                  height={stageMetrics.stageHeight}
                  ref={stageRef}
                  style={{
                    position: 'absolute',
                    left: -STAGE_BLEED_CSS,
                    top: -STAGE_BLEED_CSS,
                    cursor: tool === 'draw' ? 'none' : undefined,
                    touchAction: 'none',
                    transform: `scale(${stageMetrics.cssScale})`,
                    transformOrigin: 'top left',
                  }}
                  onClick={(event) => {
                    if (tool === 'select' && !cropSession && event.evt.button === 0)
                      selectFromPointer(event.target.id(), multiSelect || event.evt.shiftKey);
                  }}
                  onTap={(event) => {
                    if (tool === 'select' && !cropSession)
                      selectFromPointer(event.target.id(), multiSelect);
                  }}
                  onMouseDown={handleMouseDown}
                  onMouseEnter={updateBrushCursor}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={handleMouseLeave}
                  onTouchStart={handleCanvasTouchStart}
                  onTouchMove={handleCanvasTouchMove}
                  onTouchEnd={handleCanvasTouchEnd}
                  onTouchCancel={handleCanvasTouchEnd}
                  onDblTap={handleCanvasDoubleTap}
                >
                  <Layer
                    ref={artworkLayerRef}
                    x={stageMetrics.stageBleed}
                    y={stageMetrics.stageBleed}
                    scaleX={stageMetrics.stageScale}
                    scaleY={stageMetrics.stageScale}
                  >
                    <Group clipX={0} clipY={0} clipWidth={canvas.width} clipHeight={canvas.height}>
                      <Rect
                        id={CANVAS_ID}
                        width={canvas.width}
                        height={canvas.height}
                        fill={canvas.fill.type === 'solid' ? canvas.fill.color : 'rgba(0,0,0,0)'}
                      />
                      {frames.map((frame) => {
                        const border = canvas.comic
                          ? comicPanelBorder(frame.width, frame.height)
                          : null;
                        const layers = layersByPanel.get(frame.id)?.map((element) => {
                          if (element.type === 'line') {
                            return element.points.length === 2 ? (
                              <Circle
                                key={element.id}
                                x={element.points[0]}
                                y={element.points[1]}
                                radius={element.strokeWidth / 2}
                                fill={element.color}
                                opacity={element.opacity}
                                listening={false}
                              />
                            ) : (
                              <KonvaLine
                                key={element.id}
                                points={element.points}
                                stroke={element.color}
                                strokeWidth={element.strokeWidth}
                                opacity={element.opacity}
                                tension={(element.smoothing / 100) * 0.4}
                                lineCap="round"
                                lineJoin="round"
                                globalCompositeOperation="source-over"
                                listening={false}
                              />
                            );
                          }
                          return element.type === 'image' ? (
                            <ImageElementItem
                              key={element.id}
                              data={toKonvaElementData(element)}
                              isSelected={selectedMembers.includes(element.id) && tool === 'select'}
                              singleSelection={element.id === selectedId}
                              onContextMenu={openLayerMenu}
                              onChange={updateImage}
                              tool={tool}
                              onFlip={flipImage}
                              onRemoveBackground={requestBackgroundRemoval}
                              onRestoreBackground={restoreImageBackground}
                              onDownloadPng={exportBackgroundRemovedPng}
                              canvasWidth={frame.width}
                              canvasHeight={frame.height}
                              canvasZoom={canvasZoom}
                              onDelete={deleteElement}
                              backgroundRemovalState={bgRemovalState}
                              cropDraft={
                                cropSession?.kind === 'image' && cropSession.targetId === element.id
                                  ? cropSession.draft
                                  : null
                              }
                              onBeginCrop={beginImageCrop}
                            />
                          ) : (
                            <TextElementItem
                              key={element.id}
                              data={toKonvaElementData(element)}
                              isSelected={selectedMembers.includes(element.id) && tool === 'select'}
                              singleSelection={element.id === selectedId}
                              onEdit={editText}
                              onContextMenu={openLayerMenu}
                              onChange={updateText}
                              tool={tool}
                            />
                          );
                        });
                        return (
                          <Group
                            key={frame.id}
                            id={frame.id}
                            name="comic-panel"
                            x={frame.x}
                            y={frame.y}
                            clipX={0}
                            clipY={0}
                            clipWidth={frame.width}
                            clipHeight={frame.height}
                          >
                            {canvas.comic && (
                              <Rect
                                id={`panel-bg-${frame.id}`}
                                width={frame.width}
                                height={frame.height}
                                fill="rgba(0,0,0,0)"
                              />
                            )}
                            {border ? (
                              <Group {...comicPanelContentClip(frame.width, frame.height)}>
                                {layers}
                              </Group>
                            ) : (
                              layers
                            )}
                            {border && (
                              <Rect
                                x={border.x}
                                y={border.y}
                                width={border.width}
                                height={border.height}
                                stroke="#171717"
                                strokeWidth={border.strokeWidth}
                                listening={false}
                              />
                            )}
                          </Group>
                        );
                      })}
                    </Group>
                  </Layer>
                  <Layer ref={controlsLayerRef}>
                    {showTransformer && (
                      <SelectionTransformer
                        targetIds={selectedMembers}
                        onStart={savePendingHistory}
                        isText={Boolean(selectedText)}
                        isImage={Boolean(selectedImage)}
                        refreshKey={selectionRefreshKey}
                        artworkLayerRef={artworkLayerRef}
                        stageMetrics={stageMetrics}
                        canvasZoom={canvasZoom}
                        isCoarsePointer={isCoarsePointer}
                      />
                    )}
                  </Layer>
                </Stage>
                {canvas.comic &&
                  frames.map((frame) => (
                    <div
                      key={frame.id}
                      data-panel-frame={frame.id}
                      aria-hidden="true"
                      className={`pointer-events-none absolute ${frame.id === activePanelId ? 'outline-2 outline-accent-hover' : ''}`}
                      style={{
                        left: frame.x * canvasZoom,
                        top: frame.y * canvasZoom,
                        width: frame.width * canvasZoom,
                        height: frame.height * canvasZoom,
                      }}
                    />
                  ))}
                {canvas.comic &&
                  activePanel &&
                  !cropSession &&
                  tool === 'select' &&
                  selectedId === CANVAS_ID && (
                    <ComicPanelEdges
                      layout={canvas.comic}
                      frame={activePanel}
                      zoom={canvasZoom}
                      onAdd={addPanel}
                    />
                  )}
                {showExpansionControls && (
                  <CanvasEdgeControls canvas={canvas} onAdd={openExpansion} />
                )}
                {cropSession && cropSource && cropProjection && (
                  <CropOverlay
                    kind={cropSession.kind}
                    bounds={cropSource}
                    draft={cropSession.draft}
                    aspectRatio={cropAspectRatio}
                    minimumSize={cropSession.kind === 'canvas' ? MIN_CANVAS_SIZE : 1}
                    projection={cropProjection}
                    canvasDisplaySize={{
                      width: canvas.width * canvasZoom,
                      height: canvas.height * canvasZoom,
                    }}
                    onChange={updateCropDraft}
                  />
                )}
                {expansionDraft && (
                  <CanvasExpansionPreview
                    canvas={canvas}
                    zoom={canvasZoom}
                    draft={expansionDraft}
                    onChange={setExpansionDraft}
                  />
                )}
              </div>
            )}
          </section>
          {canvas && expansionDraft && (
            <CanvasExpansionForm
              canvas={canvas}
              draft={expansionDraft}
              onChange={setExpansionDraft}
              onModeChange={setExpansionMode}
              onApply={applyExpansion}
              onCancel={cancelExpansion}
            />
          )}
        </div>

        {canvas && !expansionDraft && !isMobilePropsOpen && (
          <>
            <output
              className={`pointer-events-none absolute bottom-[calc(5rem+env(safe-area-inset-bottom))] left-1/2 z-20 -translate-x-1/2 rounded-full bg-background px-3 py-2 text-xs font-semibold tabular-nums text-content-strong shadow-lg transition-opacity md:hidden ${isZoomHudVisible ? 'opacity-100' : 'opacity-0'}`}
              aria-label={`Canvas zoom ${Math.round(canvasZoom * 100)} percent`}
              aria-live="polite"
            >
              {Math.round(canvasZoom * 100)}%
            </output>
            {!isFitZoom && (
              <button
                type="button"
                onClick={fitCanvasToViewport}
                className="absolute bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3 z-20 flex min-h-11 items-center gap-2 rounded-full border border-border bg-background px-3 text-xs font-semibold text-content-strong shadow-lg md:hidden"
                aria-label="Fit canvas to viewport"
              >
                <Maximize2 size={17} /> Fit
              </button>
            )}
            <div className="pointer-events-none absolute bottom-4 right-[21rem] z-20 hidden md:block">
              <CanvasZoomControls
                zoom={canvasZoom}
                isFit={isFitZoom}
                onZoomIn={zoomCanvasIn}
                onZoomOut={zoomCanvasOut}
                onFit={fitCanvasToViewport}
              />
            </div>
          </>
        )}

        {/* Mobile Overlay */}
        {isMobilePropsOpen && (
          <div
            className="fixed inset-0 z-50 bg-overlay/55 md:hidden"
            onClick={closeMobileProps}
            aria-hidden="true"
          />
        )}

        {/* Properties Panel */}
        <aside
          ref={mobilePropsDialogRef}
          id="meme-controls"
          role={isMobilePropsOpen ? 'dialog' : undefined}
          aria-modal={isMobilePropsOpen ? true : undefined}
          aria-labelledby="meme-controls-title"
          tabIndex={-1}
          data-sheet-open={isMobilePropsOpen}
          data-sheet-dragging={mobilePropsSheetDrag.isDragging}
          style={getBottomSheetStyle(mobilePropsSheetDrag.dragOffset)}
          className="mobile-bottom-sheet properties-panel fixed inset-x-0 bottom-0 z-[60] order-3 flex max-h-[85dvh] w-full flex-col rounded-t-2xl border-t border-border bg-background shadow-lg md:static md:z-auto md:max-h-none md:w-80 md:rounded-none md:border-l md:border-t-0 md:shadow-none"
        >
          <BottomSheetDragHandle
            drag={mobilePropsSheetDrag}
            className="shrink-0 md:touch-auto md:select-auto"
            pillClassName="md:hidden"
          >
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 pb-3 pt-1 md:h-12 md:py-0">
              <h2 id="meme-controls-title" className="text-sm font-semibold text-content-strong">
                {mobileControlsTitle}
              </h2>
              <button
                aria-label="Close meme controls"
                className="dialog-close-button md:hidden"
                onClick={closeMobileProps}
              >
                <X size={20} />
              </button>
            </div>
          </BottomSheetDragHandle>

          <div className="flex-1 overflow-y-auto p-4">
            {isMobilePropsOpen && feedbackNotice}
            {canvas && (
              <MobileCanvasZoomSettings
                zoom={canvasZoom}
                isFit={isFitZoom}
                onZoomChange={setManualCanvasZoom}
                onFit={fitCanvasToViewport}
              />
            )}
            {cropSession && cropSource ? (
              <CropProperties
                aspect={cropSession.aspect}
                draft={cropSession.draft}
                source={cropSource}
                minimumSize={cropSession.kind === 'canvas' ? MIN_CANVAS_SIZE : 1}
                onAspectChange={changeCropAspect}
                onClose={closeMobileProps}
              />
            ) : tool === 'draw' ? (
              <div className="space-y-6">
                <div className="space-y-3">
                  <h3 className="section-title">Brush</h3>

                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label htmlFor="brush-color" className="field-label">
                        Brush color
                      </label>
                      <ColorPicker
                        id="brush-color"
                        value={drawColor}
                        onChange={setDrawColor}
                        ariaLabel="Brush color"
                      />
                    </div>

                    <SliderControl
                      id="brush-size"
                      label="Brush size"
                      unit="px"
                      min={1}
                      max={50}
                      expandRange
                      value={drawWidth}
                      onChange={setDrawWidth}
                      preview={
                        <div
                          aria-hidden="true"
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border bg-canvas/50"
                        >
                          <div
                            className="rounded-full"
                            style={{
                              width: `${Math.min(drawWidth, 38)}px`,
                              height: `${Math.min(drawWidth, 38)}px`,
                              backgroundColor: drawColor,
                              opacity: drawOpacity / 100,
                            }}
                          />
                        </div>
                      }
                    />
                    <SliderControl
                      id="brush-opacity"
                      label="Brush opacity"
                      unit="%"
                      min={0}
                      max={100}
                      value={drawOpacity}
                      onChange={setDrawOpacity}
                    />
                    <div className="space-y-1.5">
                      <SliderControl
                        id="brush-smoothing"
                        label="Smoothing"
                        unit="%"
                        min={0}
                        max={100}
                        value={drawSmoothing}
                        onChange={setDrawSmoothing}
                        descriptionId="brush-smoothing-help"
                      />
                      <p
                        id="brush-smoothing-help"
                        className="text-xs leading-relaxed text-content-subtle"
                      >
                        Higher values steady the brush and make it trail your pointer more. Set to 0
                        for direct drawing. Applies to new strokes.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ) : selectedId === CANVAS_ID && canvas ? (
              <CanvasProperties
                canvas={canvas}
                anchor={canvasResizeAnchor}
                onAnchorChange={setCanvasResizeAnchor}
                onResize={resizeCanvasTo}
                onFillChange={updateCanvasFill}
                onGutterChange={setComicGutter}
              />
            ) : groupingButton ? (
              <div className="grid gap-3">
                <h3 className="section-title">{selectedMembers.length} objects selected</h3>
                {groupingButton}
                <button
                  type="button"
                  onClick={deleteSelected}
                  className="min-h-11 rounded-md text-sm text-danger hover:bg-danger-strong/10"
                >
                  {selectedGroup ? 'Delete group' : 'Delete selected objects'}
                </button>
              </div>
            ) : selectedText ? (
              <div key={selectedText.id} className="space-y-6">
                {/* Content Section */}
                <div className="space-y-3">
                  <h3 className="section-title">Content</h3>
                  <textarea
                    ref={textContentRef}
                    id="text-content"
                    aria-label="Meme text content"
                    value={selectedText.text}
                    onChange={(e) => updateText(selectedText.id, { text: e.target.value })}
                    className="field-input resize-none py-2"
                    rows={3}
                  />
                </div>

                {/* Typography Section */}
                <div className="space-y-3">
                  <h3 className="section-title">Typography</h3>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5 col-span-2">
                      <label htmlFor="text-font-family" className="field-label">
                        Font family
                      </label>
                      <div className="relative">
                        <select
                          id="text-font-family"
                          value={selectedText.fontFamily}
                          onChange={(e) =>
                            updateText(selectedText.id, { fontFamily: e.target.value })
                          }
                          className="field-input appearance-none pr-8"
                        >
                          <option value="Impact, sans-serif">Impact</option>
                          <option value="Arial, sans-serif">Arial</option>
                          <option value='"Comic Sans MS", Comic Sans, cursive'>Comic Sans</option>
                          <option value='"Times New Roman", Times, serif'>Times New Roman</option>
                          <option value='"Courier New", Courier, monospace'>Courier New</option>
                          <option value="Verdana, sans-serif">Verdana</option>
                          <option value="Georgia, serif">Georgia</option>
                          <option value='"Trebuchet MS", sans-serif'>Trebuchet MS</option>
                        </select>
                        <ChevronDown
                          size={14}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-content-subtle pointer-events-none"
                        />
                      </div>
                    </div>
                    <div className="col-span-2">
                      <SliderControl
                        id="text-font-size"
                        label="Font size"
                        unit="px"
                        min={5}
                        max={300}
                        expandRange
                        buttonStep={2}
                        value={selectedText.fontSize}
                        onChange={(fontSize) => updateText(selectedText.id, { fontSize })}
                        onAdjustmentStart={beginPropertyAdjustment}
                        onAdjustmentEnd={endPropertyAdjustment}
                      />
                    </div>
                    <div className="space-y-1.5 col-span-2">
                      <span className="field-label">Style</span>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            updateText(selectedText.id, {
                              fontWeight: selectedText.fontWeight === 'bold' ? 'normal' : 'bold',
                            })
                          }
                          aria-pressed={selectedText.fontWeight === 'bold'}
                          className={`flex items-center justify-center gap-2 rounded-md border px-2 text-sm font-medium transition-colors ${selectedText.fontWeight === 'bold' ? 'border-accent/60 bg-accent/15 text-accent-hover' : 'border-border text-content-secondary hover:bg-surface'}`}
                        >
                          <Bold size={16} /> Bold
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateText(selectedText.id, { allCaps: !selectedText.allCaps })
                          }
                          aria-pressed={selectedText.allCaps}
                          className={`flex items-center justify-center gap-2 rounded-md border px-2 text-sm font-medium transition-colors ${selectedText.allCaps ? 'border-accent/60 bg-accent/15 text-accent-hover' : 'border-border text-content-secondary hover:bg-surface'}`}
                        >
                          <CaseUpper size={16} /> All caps
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Appearance Section */}
                <div className="space-y-3">
                  <h3 className="section-title">Appearance</h3>
                  <div className="space-y-3">
                    <SliderControl
                      id="text-opacity"
                      label="Text opacity"
                      unit="%"
                      min={0}
                      max={100}
                      value={Math.round((selectedText.opacity ?? 1) * 100)}
                      onChange={(opacity) =>
                        updateText(selectedText.id, { opacity: opacity / 100 })
                      }
                      onAdjustmentStart={beginPropertyAdjustment}
                      onAdjustmentEnd={endPropertyAdjustment}
                    />
                    <div className="space-y-1.5">
                      <label htmlFor="text-fill-color" className="field-label">
                        Text color
                      </label>
                      <ColorPicker
                        id="text-fill-color"
                        value={selectedText.fill}
                        onChange={(fill) => updateText(selectedText.id, { fill })}
                        ariaLabel="Text fill color"
                      />
                    </div>
                    <SliderControl
                      id="text-stroke-width"
                      label="Outline width"
                      unit="px"
                      min={0}
                      max={20}
                      expandRange
                      value={selectedText.strokeWidth}
                      onChange={(strokeWidth) => updateText(selectedText.id, { strokeWidth })}
                      onAdjustmentStart={beginPropertyAdjustment}
                      onAdjustmentEnd={endPropertyAdjustment}
                    />
                    <div className="space-y-1.5">
                      <label htmlFor="text-outline-color" className="field-label">
                        Outline color
                      </label>
                      <ColorPicker
                        id="text-outline-color"
                        value={selectedText.stroke}
                        onChange={(stroke) => updateText(selectedText.id, { stroke })}
                        ariaLabel="Text outline color"
                      />
                    </div>
                  </div>
                </div>

                {/* Shadow Section */}
                <details className="group border-t border-border pt-3">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between section-title [&::-webkit-details-marker]:hidden">
                    Shadow
                    <ChevronDown
                      size={16}
                      className="text-content-muted transition-transform group-open:rotate-180"
                    />
                  </summary>
                  <div className="mt-3 space-y-4">
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <label htmlFor="text-shadow-color" className="field-label">
                          Color
                        </label>
                        <ColorPicker
                          id="text-shadow-color"
                          value={selectedText.shadowColor || '#000000'}
                          onChange={(shadowColor) => updateText(selectedText.id, { shadowColor })}
                          ariaLabel="Text shadow color"
                        />
                      </div>
                      <SliderControl
                        id="text-shadow-blur"
                        label="Blur"
                        unit="px"
                        min={0}
                        max={50}
                        expandRange
                        value={selectedText.shadowBlur ?? 0}
                        onChange={(shadowBlur) => updateText(selectedText.id, { shadowBlur })}
                        onAdjustmentStart={beginPropertyAdjustment}
                        onAdjustmentEnd={endPropertyAdjustment}
                      />
                      <SliderControl
                        id="text-shadow-opacity"
                        label="Opacity"
                        unit="%"
                        min={0}
                        max={100}
                        value={(selectedText.shadowOpacity ?? 1) * 100}
                        onChange={(opacity) =>
                          updateText(selectedText.id, { shadowOpacity: opacity / 100 })
                        }
                        onAdjustmentStart={beginPropertyAdjustment}
                        onAdjustmentEnd={endPropertyAdjustment}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <label htmlFor="text-shadow-offset-x" className="field-label">
                          Offset X (px)
                        </label>
                        <NumericInput
                          id="text-shadow-offset-x"
                          value={selectedText.shadowOffsetX || 0}
                          onCommit={(shadowOffsetX) =>
                            updateText(selectedText.id, { shadowOffsetX })
                          }
                          className="field-input"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="text-shadow-offset-y" className="field-label">
                          Offset Y (px)
                        </label>
                        <NumericInput
                          id="text-shadow-offset-y"
                          value={selectedText.shadowOffsetY || 0}
                          onCommit={(shadowOffsetY) =>
                            updateText(selectedText.id, { shadowOffsetY })
                          }
                          className="field-input"
                        />
                      </div>
                    </div>
                  </div>
                </details>

                {/* Layout Section */}
                <div className="space-y-3">
                  <h3 className="section-title">Layout</h3>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="text-position-x" className="field-label">
                        Position X (px)
                      </label>
                      <NumericInput
                        id="text-position-x"
                        value={selectedText.x}
                        onCommit={(x) => updateText(selectedText.id, { x })}
                        className="field-input"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="text-position-y" className="field-label">
                        Position Y (px)
                      </label>
                      <NumericInput
                        id="text-position-y"
                        value={selectedText.y}
                        onCommit={(y) => updateText(selectedText.id, { y })}
                        className="field-input"
                      />
                    </div>
                    <div className="space-y-1.5 col-span-2">
                      <p className="field-label">Align to canvas</p>
                      <CanvasAlignmentControl onAlign={alignElementToCanvas} />
                    </div>
                    <div className="col-span-2">
                      <SliderControl
                        id="text-rotation"
                        label="Rotation"
                        unit="°"
                        min={-180}
                        max={180}
                        value={selectedText.rotation ?? 0}
                        onChange={handleRotationChange}
                        onAdjustmentStart={beginPropertyAdjustment}
                        onAdjustmentEnd={endPropertyAdjustment}
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-border pt-4">
                  <button
                    onClick={deleteSelected}
                    className="flex w-full items-center justify-center gap-2 rounded-md px-3 text-sm font-medium text-danger transition-colors hover:bg-danger-strong/10"
                  >
                    <Trash2 size={16} /> Delete text
                  </button>
                </div>
              </div>
            ) : selectedImage ? (
              <div key={selectedImage.id} className="space-y-6">
                <div className="space-y-3">
                  <h3 className="section-title">Appearance</h3>
                  <SliderControl
                    id="image-opacity"
                    label="Image opacity"
                    unit="%"
                    min={0}
                    max={100}
                    value={Math.round((selectedImage.opacity ?? 1) * 100)}
                    onChange={(opacity) =>
                      updateImage(selectedImage.id, { opacity: opacity / 100 })
                    }
                    onAdjustmentStart={beginPropertyAdjustment}
                    onAdjustmentEnd={endPropertyAdjustment}
                  />
                </div>
                {/* Layout Section */}
                <div className="space-y-3">
                  <h3 className="section-title">Layout</h3>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="image-position-x" className="field-label">
                        Position X (px)
                      </label>
                      <NumericInput
                        id="image-position-x"
                        value={selectedImage.x}
                        onCommit={(x) => updateImage(selectedImage.id, { x })}
                        className="field-input"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="image-position-y" className="field-label">
                        Position Y (px)
                      </label>
                      <NumericInput
                        id="image-position-y"
                        value={selectedImage.y}
                        onCommit={(y) => updateImage(selectedImage.id, { y })}
                        className="field-input"
                      />
                    </div>
                    <div className="space-y-1.5 col-span-2">
                      <p className="field-label">Align to canvas</p>
                      <CanvasAlignmentControl onAlign={alignElementToCanvas} />
                    </div>
                    <div className="col-span-2">
                      <SliderControl
                        id="image-rotation"
                        label="Rotation"
                        unit="°"
                        min={-180}
                        max={180}
                        value={selectedImage.rotation ?? 0}
                        onChange={handleRotationChange}
                        onAdjustmentStart={beginPropertyAdjustment}
                        onAdjustmentEnd={endPropertyAdjustment}
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-border pt-4">
                  <button
                    onClick={deleteSelected}
                    className="flex w-full items-center justify-center gap-2 rounded-md px-3 text-sm font-medium text-danger transition-colors hover:bg-danger-strong/10"
                  >
                    <Trash2 size={16} /> Delete image
                  </button>
                </div>
              </div>
            ) : (
              <p className="flex h-full items-center justify-center px-4 text-center text-sm text-content-muted">
                Select something on the canvas to edit it.
              </p>
            )}
          </div>
        </aside>
      </main>

      {layerMenu && allElements.some((element) => element.id === layerMenu.id) && (
        <LayerContextMenu
          menu={layerMenu}
          {...getLayerOrderAvailability(layerUnits, layerMenu.id)}
          onGroup={selectedUnits.length > 1 ? groupSelection : undefined}
          onUngroup={selectedGroup ? ungroupSelection : undefined}
          onArrange={arrangeLayer}
          onClose={closeLayerMenu}
        />
      )}

      <MobileDialogSheet
        id="mobile-layers"
        title="Layers"
        description="Topmost layer is listed first."
        isOpen={isMobileLayersOpen}
        onClose={closeMobileLayers}
        dialogRef={mobileLayersDialogRef}
        feedback={feedbackNotice}
      >
        {allElements.length > 1 && (
          <button
            type="button"
            aria-pressed={multiSelect}
            className="min-h-11 text-sm font-medium text-accent-hover"
            onClick={() => {
              setTool('select');
              setMultiSelect((value) => !value);
            }}
          >
            {multiSelect ? 'Finish selecting' : 'Select multiple'}
          </button>
        )}
        <div className="max-h-[55dvh] overflow-y-auto rounded-xl bg-surface">
          {allElements.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-content-muted">No layers yet.</p>
          ) : (
            [...allElements].reverse().map((element, index) => {
              const isSelected = selectedUnits.includes(element);
              const label = layerLabel(element);
              return (
                <button
                  key={element.id}
                  type="button"
                  aria-pressed={isSelected}
                  data-dialog-initial-focus={index === 0 ? true : undefined}
                  onClick={() => {
                    selectLayer(element.id, multiSelect);
                    setTool('select');
                    if (multiSelect) return;
                    closeMobileLayers();
                    openMobileProps();
                  }}
                  className={`flex min-h-14 w-full items-center gap-3 border-b border-border px-4 py-2 text-left last:border-b-0 ${isSelected ? 'bg-accent/15 text-accent-hover' : 'text-content-secondary'}`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-background text-content-muted">
                    {element.type === 'group' ? (
                      <GroupIcon size={18} />
                    ) : element.type === 'text' ? (
                      <Type size={18} />
                    ) : (
                      <ImageIcon size={18} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm font-medium">{label}</strong>
                    <small className="block text-xs text-content-muted">
                      {index === 0 ? 'Top layer' : `Layer ${allElements.length - index}`}
                    </small>
                  </span>
                  {isSelected && <Check size={18} aria-label="Selected" />}
                </button>
              );
            })
          )}
        </div>
        {groupingButton && <div className="mt-3 grid">{groupingButton}</div>}
      </MobileDialogSheet>

      <MobileDialogSheet
        id="mobile-add"
        title="Add to your meme"
        description="Choose what you want to add."
        isOpen={isMobileAddOpen}
        onClose={closeMobileAdd}
        dialogRef={mobileAddDialogRef}
        feedback={feedbackNotice}
      >
        <div className="overflow-hidden rounded-xl bg-surface">
          <button
            type="button"
            data-dialog-initial-focus
            onClick={addText}
            className="mobile-sheet-action border-b border-border"
          >
            <span className="mobile-sheet-action-icon bg-accent/15 text-accent-hover">
              <Type size={21} />
            </span>
            <span>
              <strong>Add text</strong>
              <small>Add a caption to your meme</small>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              closeMobileAdd();
              setIsTemplateLibraryOpen(true);
            }}
            className="mobile-sheet-action"
          >
            <span className="mobile-sheet-action-icon bg-accent/15 text-accent-hover">
              <TemplateLibraryIcon size={21} />
            </span>
            <span>
              <strong>Browse templates</strong>
              <small>Start from a popular meme format</small>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              closeMobileAdd();
              window.requestAnimationFrame(() => {
                pendingImagePlacementRef.current = null;
                addImageInputRef.current?.click();
              });
            }}
            className="mobile-sheet-action border-t border-border"
          >
            <span className="mobile-sheet-action-icon bg-content-strong text-on-accent">
              <ImagePlus size={21} />
            </span>
            <span>
              <strong>Choose a photo</strong>
              <small>Add an image from this device</small>
            </span>
          </button>
        </div>
        {layout && !expansionDraft && (
          <ComicPanelControls layout={layout} active={activePanelId} onAdd={addPanel} />
        )}
        {canvas && !canvas.comic && (
          <CanvasEdgeControls canvas={canvas} onAdd={openExpansion} mobile />
        )}
        <button
          type="button"
          onClick={() => {
            closeMobileAdd();
            createBlankCanvas();
          }}
          className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-danger-strong/30 bg-danger-strong/10 px-3 text-xs font-medium text-danger transition-colors hover:bg-danger-strong/20"
        >
          <LayoutPanelTop size={17} /> New project
        </button>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {canInstall && (
            <button
              type="button"
              onClick={() => {
                closeMobileAdd();
                void install();
              }}
              className="flex min-h-11 items-center justify-center gap-2 rounded-lg bg-surface px-3 text-xs font-medium text-content-secondary"
            >
              {installMode === 'ios-instructions' ? <Share2 size={17} /> : <Smartphone size={17} />}
              {installMode === 'ios-instructions' ? 'Add to Home' : 'Install app'}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              closeMobileAdd();
              setIsAboutOpen(true);
            }}
            className={`flex min-h-11 items-center justify-center gap-2 rounded-lg bg-surface px-3 text-xs font-medium text-content-secondary ${canInstall ? '' : 'col-span-2'}`}
          >
            <HelpCircle size={17} /> About MemeSquid
          </button>
        </div>
      </MobileDialogSheet>

      {isTemplateLibraryOpen && (
        <React.Suspense
          fallback={
            <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-overlay/80 p-4">
              <div
                role="status"
                className="flex items-center gap-3 rounded-xl border border-border bg-background px-5 py-4 font-medium text-content-strong shadow-lg"
              >
                <Loader2 size={20} className="animate-spin text-accent" /> Loading templates…
              </div>
              <div className="max-w-md">{feedbackNotice}</div>
            </div>
          }
        >
          <TemplateLibraryDialog
            isOpen
            loadingTemplateId={loadingTemplateId}
            feedback={feedbackNotice}
            onClose={closeTemplateLibrary}
            onSelect={(template) => void startWithTemplate(template)}
          />
        </React.Suspense>
      )}

      {isStartOverOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-overlay/70 p-4">
          <div
            ref={startOverDialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="start-over-title"
            aria-describedby="start-over-description"
            tabIndex={-1}
            className="dialog-panel relative w-full max-w-md rounded-xl border border-border bg-background p-6 shadow-lg"
          >
            <h2 id="start-over-title" className="text-lg font-semibold text-content-strong">
              Delete this canvas and start over?
            </h2>
            {feedbackNotice}
            <p id="start-over-description" className="mt-3 text-sm text-content-secondary">
              Going home will delete your current canvas and all its edits. This cannot be undone.
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={closeStartOver}
                data-dialog-initial-focus
                className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium text-content-strong transition-colors hover:bg-surface"
              >
                Cancel
              </button>
              <a
                href="/"
                className="flex min-h-11 items-center justify-center rounded-lg border border-danger-strong/30 bg-danger-strong/10 px-4 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger-strong/20"
              >
                Delete and go home
              </a>
            </div>
          </div>
        </div>
      )}

      {/* About Modal */}
      {isAboutOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-overlay/70 p-4">
          <div
            ref={aboutDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="about-title"
            aria-describedby="about-description"
            tabIndex={-1}
            className="dialog-panel bg-background border border-border rounded-xl p-6 max-w-md w-full shadow-lg relative"
          >
            <button
              type="button"
              onClick={closeAbout}
              aria-label="Close About MemeSquid"
              className="dialog-close-button absolute top-2 right-2 z-10"
            >
              <X size={20} />
            </button>
            <div className="mb-4 flex items-center gap-3 pr-8">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-on-accent">
                <SquidMark className="h-8 w-8" />
              </div>
              <h2 id="about-title" className="text-lg font-semibold text-content-strong">
                About MemeSquid
              </h2>
            </div>
            {feedbackNotice}
            <div className="relative space-y-4 text-content-secondary text-sm leading-relaxed">
              <p id="about-description">
                MemeSquid is a free browser-based editor for creating memes and reaction images.
                Remove backgrounds, combine images, add text, and export in a few clicks.
              </p>
              <p>
                Your images stay on your device. MemeSquid runs locally, works offline after initial
                setup, and is open source.
              </p>
              {canInstall && (
                <button
                  type="button"
                  onClick={() => {
                    closeAbout();
                    void install();
                  }}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 font-semibold text-on-accent transition-colors hover:bg-accent-hover"
                >
                  {installMode === 'ios-instructions' ? (
                    <Share2 size={18} />
                  ) : (
                    <Smartphone size={18} />
                  )}
                  {installMode === 'ios-instructions'
                    ? 'Add MemeSquid to Home Screen'
                    : 'Install MemeSquid'}
                </button>
              )}
              <p className="text-content-subtle">
                Vibe coded with{' '}
                <a
                  href="https://aistudio.google.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent hover:underline"
                >
                  Google AI Studio
                </a>{' '}
                and Gemini.
              </p>
              <div className="pt-4 border-t border-border space-y-3">
                <a
                  href="https://memesquid.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center gap-2 rounded-lg text-content-muted hover:text-accent transition-colors"
                >
                  <Globe2 size={16} /> memesquid.com
                </a>
                <a
                  href="https://github.com/KyleTryon/Gemini-Meme-Generator"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center gap-2 rounded-lg text-content-muted hover:text-accent transition-colors"
                >
                  <LinkIcon size={16} /> GitHub Repository
                </a>
                <a
                  href="https://x.com/TechSquidTV"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center gap-2 rounded-lg text-content-muted hover:text-accent transition-colors"
                >
                  <LinkIcon size={16} /> @TechSquidTV
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {isInstallHelpOpen && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-overlay/70 md:items-center md:p-4">
          <div
            ref={installHelpDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-help-title"
            aria-describedby="install-help-description"
            tabIndex={-1}
            className="mobile-sheet relative w-full max-w-sm rounded-t-2xl border-t border-border bg-background px-5 pb-5 pt-7 shadow-lg md:rounded-xl md:border md:p-6"
          >
            <div
              className="absolute inset-x-0 top-2 flex justify-center md:hidden"
              aria-hidden="true"
            >
              <span className="h-1 w-9 rounded-full bg-border-emphasis" />
            </div>
            <button
              type="button"
              onClick={dismissInstallHelp}
              aria-label="Close install instructions"
              className="dialog-close-button absolute right-3 top-3 bg-surface md:right-2 md:top-2 md:bg-transparent"
            >
              <X size={20} />
            </button>
            <h2 id="install-help-title" className="pr-10 text-lg font-semibold text-content-strong">
              {isAppleMobile ? 'Add to Home Screen' : 'Install MemeSquid'}
            </h2>
            {feedbackNotice}
            <div id="install-help-description">
              {isAppleMobile ? (
                <ol className="mt-5 overflow-hidden rounded-xl bg-surface text-sm leading-relaxed text-content-secondary">
                  <li className="flex gap-3 p-4">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-hover">
                      <Share2 size={18} />
                    </span>
                    <span>
                      Tap the <strong className="text-content-strong">Share</strong> button in
                      Safari.
                    </span>
                  </li>
                  <li className="flex gap-3 border-t border-border p-4">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-hover">
                      <SquarePlus size={18} />
                    </span>
                    <span>
                      Choose <strong className="text-content-strong">Add to Home Screen</strong>,
                      then tap Add.
                    </span>
                  </li>
                </ol>
              ) : (
                <p className="mt-4 text-sm leading-relaxed text-content-secondary">
                  Open your browser menu and choose{' '}
                  <strong className="text-content-strong">Install app</strong> or{' '}
                  <strong className="text-content-strong">Add to Home screen</strong>.
                </p>
              )}
              <p className="mt-5 rounded-lg bg-canvas p-3 text-xs leading-relaxed text-content-muted">
                Once installed, MemeSquid opens like a regular app and its core editor works
                offline.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Background Removal Warning Modal */}
      {bgRemovalState.status === 'warning' && (
        <div className="fixed inset-0 bg-overlay/80 z-[70] flex items-center justify-center p-4">
          <div
            ref={modelDownloadDialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="model-download-title"
            aria-describedby="model-download-description"
            tabIndex={-1}
            className="dialog-panel bg-background border border-border rounded-xl p-6 max-w-md w-full shadow-lg relative"
          >
            <button
              type="button"
              onClick={cancelModelDownload}
              aria-label="Cancel AI model download"
              className="dialog-close-button absolute top-2 right-2"
            >
              <X size={20} />
            </button>
            <div className="flex items-center gap-3 mb-4 pr-8 text-accent">
              <Wand2 size={28} />
              <h2 id="model-download-title" className="text-lg font-semibold text-content-strong">
                Download background removal?
              </h2>
            </div>
            {feedbackNotice}
            <p
              id="model-download-description"
              className="text-content-secondary mb-4 leading-relaxed"
            >
              To remove backgrounds locally in your browser, we need to download the
              background-removal AI model (approximately 176 MB).
            </p>
            <p className="text-content-muted text-sm mb-6">
              This only happens once. The model will be cached in your browser for future use.
            </p>
            <div className="flex flex-wrap gap-3 justify-end">
              <button
                type="button"
                data-dialog-initial-focus
                onClick={cancelModelDownload}
                className="min-h-11 rounded-lg px-4 text-sm font-semibold text-content-secondary hover:text-content-strong hover:bg-surface transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={acceptModelDownload}
                className="min-h-11 rounded-lg bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover transition-colors"
              >
                Download and continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface CanvasZoomControlsProps {
  zoom: number;
  isFit: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}

interface MobileCanvasZoomSettingsProps {
  zoom: number;
  isFit: boolean;
  onZoomChange: (zoom: number) => void;
  onFit: () => void;
}

const MobileCanvasZoomSettings = memo(
  ({ zoom, isFit, onZoomChange, onFit }: MobileCanvasZoomSettingsProps) => (
    <details className="group mb-6 rounded-lg border border-border px-3 md:hidden">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 section-title [&::-webkit-details-marker]:hidden">
        Canvas zoom
        <span className="flex items-center gap-2 text-content-muted">
          <output htmlFor="mobile-canvas-zoom" className="text-xs font-medium tabular-nums">
            {Math.round(zoom * 100)}%
          </output>
          <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="space-y-3 pb-3">
        <p className="text-xs leading-relaxed text-content-subtle">
          Pinch or move two fingers. Double-tap to toggle zoom.
        </p>
        <input
          id="mobile-canvas-zoom"
          type="range"
          min={MIN_CANVAS_ZOOM * 100}
          max={MAX_CANVAS_ZOOM * 100}
          step="1"
          value={Math.round(zoom * 100)}
          onChange={(event) => onZoomChange(Number(event.target.value) / 100)}
          className="touch-slider block h-11 w-full touch-none accent-accent"
          aria-label="Canvas zoom percentage"
        />
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onFit}
            aria-pressed={isFit}
            className={`min-h-11 rounded-lg border px-3 text-xs font-semibold transition-colors ${isFit ? 'border-accent bg-accent/15 text-accent-hover' : 'border-border bg-background text-content-secondary'}`}
          >
            Fit
          </button>
          <button
            type="button"
            onClick={() => onZoomChange(1)}
            aria-pressed={Math.abs(zoom - 1) < 0.005}
            className={`min-h-11 rounded-lg border px-3 text-xs font-semibold transition-colors ${Math.abs(zoom - 1) < 0.005 ? 'border-accent bg-accent/15 text-accent-hover' : 'border-border bg-background text-content-secondary'}`}
          >
            100%
          </button>
        </div>
      </div>
    </details>
  ),
);

const CanvasZoomControls = memo(
  ({ zoom, isFit, onZoomIn, onZoomOut, onFit }: CanvasZoomControlsProps) => {
    const iconButtonClass =
      'pointer-events-auto flex h-11 w-11 items-center justify-center text-content-muted pointer-fine:h-9 pointer-fine:w-9 transition-colors hover:bg-surface-hover hover:text-content-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-hover disabled:cursor-not-allowed disabled:opacity-35';

    return (
      <div
        role="group"
        aria-label="Canvas zoom"
        className="flex items-center overflow-hidden rounded-md border border-border bg-background shadow-md"
      >
        <button
          type="button"
          onClick={onZoomOut}
          disabled={zoom <= MIN_CANVAS_ZOOM}
          className={iconButtonClass}
          aria-label="Zoom out"
          title="Zoom out (Ctrl/Cmd −)"
        >
          <ZoomOut size={18} />
        </button>
        <output
          className="flex h-11 min-w-14 items-center justify-center border-x pointer-fine:h-9 border-border px-2 text-xs font-medium tabular-nums text-content"
          aria-label={`Canvas zoom ${Math.round(zoom * 100)} percent`}
        >
          {Math.round(zoom * 100)}%
        </output>
        <button
          type="button"
          onClick={onZoomIn}
          disabled={zoom >= MAX_CANVAS_ZOOM}
          className={iconButtonClass}
          aria-label="Zoom in"
          title="Zoom in (Ctrl/Cmd +)"
        >
          <ZoomIn size={18} />
        </button>
        <button
          type="button"
          onClick={onFit}
          className={`${iconButtonClass} border-l border-border ${isFit ? 'bg-accent/15 text-accent-hover' : ''}`}
          aria-label="Fit canvas to viewport"
          aria-pressed={isFit}
          title="Fit canvas (Ctrl/Cmd 0)"
        >
          <Maximize2 size={18} />
        </button>
      </div>
    );
  },
);

interface CropControlBarProps {
  ariaLabel: string;
  label: string;
  onApply: () => void;
  onCancel: () => void;
  onReset: () => void;
  className?: string;
}

const CropControlBar = memo(
  ({ ariaLabel, label, onApply, onCancel, onReset, className = '' }: CropControlBarProps) => (
    <div
      role="toolbar"
      aria-label={ariaLabel}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      className={`flex w-max max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-background p-1.5 text-content-strong shadow-lg ${className}`}
    >
      <output className="whitespace-nowrap px-2 text-xs font-medium tabular-nums text-content-secondary">
        {label}
      </output>
      <button
        type="button"
        onClick={onReset}
        className={IMAGE_ACTION_ICON_BUTTON_CLASS}
        aria-label="Reset crop"
        title="Reset crop"
      >
        <RotateCcw size={18} />
      </button>
      <button
        type="button"
        onClick={onCancel}
        className={IMAGE_ACTION_ICON_BUTTON_CLASS}
        aria-label="Cancel crop"
        title="Cancel crop (Escape)"
      >
        <X size={18} />
      </button>
      <button
        type="button"
        onClick={onApply}
        className="flex min-h-11 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover"
        aria-label="Apply crop"
        title="Apply crop (Enter)"
      >
        <Check size={18} /> Apply
      </button>
    </div>
  ),
);

interface SelectionTransformerProps {
  targetIds: string[];
  onStart: () => void;
  isText: boolean;
  isImage: boolean;
  refreshKey: string;
  artworkLayerRef: React.RefObject<Konva.Layer | null>;
  stageMetrics: StageViewportMetrics;
  canvasZoom: number;
  isCoarsePointer: boolean;
}

const SelectionTransformer = memo(
  ({
    targetIds,
    onStart,
    isText,
    isImage,
    refreshKey,
    artworkLayerRef,
    stageMetrics,
    canvasZoom,
    isCoarsePointer,
  }: SelectionTransformerProps) => {
    const transformerRef = useRef<Konva.Transformer | null>(null);
    const themeColors = getEditorThemeColors();
    const metrics = getTransformerHandleMetrics(stageMetrics.cssScale, isCoarsePointer, isText);

    useSelectedTransformer(
      targetIds,
      artworkLayerRef,
      transformerRef,
      refreshKey,
      (node, transformer) => {
        const rect = node.getClientRect({ skipTransform: true });
        const displayWidth = rect.width * Math.abs(node.scaleX()) * canvasZoom;
        const displayHeight = rect.height * Math.abs(node.scaleY()) * canvasZoom;
        transformer.enabledAnchors(
          targetIds.length > 1
            ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
            : getEnabledTransformerAnchors(displayWidth, displayHeight, isCoarsePointer),
        );
      },
    );

    const anchorStyleFunc = useCallback(
      (anchor: Konva.Rect) => {
        anchor.hitStrokeWidth(metrics.hitStrokeWidth);
        if (anchor.hasName('rotater')) anchor.cornerRadius(anchor.width() / 2);
      },
      [metrics.hitStrokeWidth],
    );

    const boundBoxFunc = useCallback(
      (previousBox: TransformBox, nextBox: TransformBox): TransformBox => {
        if (targetIds.length > 1 && nextBox.width < previousBox.width) {
          const ratio = nextBox.width / previousBox.width;
          const tooSmall = transformerRef.current
            ?.nodes()
            .some(
              (node) => node instanceof Konva.Text && node.fontSize() * node.scaleY() * ratio < 5,
            );
          if (tooSmall) return previousBox;
        }
        if (isImage || targetIds.length > 1) {
          return constrainImageTransform(previousBox, nextBox, 5 * stageMetrics.stageScale);
        }
        return {
          ...nextBox,
          width: Math.max(30 * stageMetrics.stageScale, nextBox.width),
        };
      },
      [isImage, stageMetrics.stageScale, targetIds.length],
    );

    return (
      <Transformer
        ref={transformerRef}
        anchorSize={metrics.anchorSize}
        anchorCornerRadius={metrics.anchorCornerRadius}
        anchorStrokeWidth={metrics.anchorStrokeWidth}
        borderStrokeWidth={metrics.borderStrokeWidth}
        rotateAnchorOffset={metrics.rotateAnchorOffset}
        padding={metrics.padding}
        borderStroke={themeColors.accent}
        anchorStroke={themeColors.onAccent}
        anchorFill={themeColors.accent}
        anchorStyleFunc={anchorStyleFunc}
        onTransformStart={onStart}
        onDragStart={onStart}
        flipEnabled={isImage}
        boundBoxFunc={boundBoxFunc}
      />
    );
  },
);

const EXPANSION_EDGES = [
  {
    side: 'top',
    label: 'Above',
    description: 'above',
    position: '-top-5 left-1/2 -translate-x-1/2',
  },
  {
    side: 'right',
    label: 'Right',
    description: 'to the right of',
    position: '-right-5 top-1/2 -translate-y-1/2',
  },
  {
    side: 'bottom',
    label: 'Below',
    description: 'below',
    position: '-bottom-5 left-1/2 -translate-x-1/2',
  },
  {
    side: 'left',
    label: 'Left',
    description: 'to the left of',
    position: '-left-5 top-1/2 -translate-y-1/2',
  },
] as const;

const expansionLimit = (canvas: CanvasState, side: CanvasSide) =>
  MAX_CANVAS_SIZE - (side === 'left' || side === 'right' ? canvas.width : canvas.height);

interface CanvasEdgeControlsProps {
  canvas: CanvasState;
  onAdd: (side: CanvasSide) => void;
  mobile?: boolean;
}

const CanvasEdgeControls = memo(({ canvas, onAdd, mobile = false }: CanvasEdgeControlsProps) => (
  <div
    role="group"
    aria-label="Expand canvas controls"
    className={
      mobile
        ? 'flex shrink-0 flex-wrap items-center justify-center gap-1 border-y border-border bg-background px-2 py-1 md:hidden md:pointer-coarse:flex'
        : 'hidden md:block md:pointer-coarse:hidden'
    }
  >
    {mobile && <span className="px-1 text-xs font-medium text-content-muted">Expand</span>}
    {EXPANSION_EDGES.map(({ side, label, description, position }) => (
      <button
        key={side}
        type="button"
        data-canvas-edge={side}
        onClick={() => onAdd(side)}
        disabled={expansionLimit(canvas, side) < 1}
        aria-label={`Add ${description} canvas`}
        title={`Add ${description} canvas`}
        className={`flex min-h-11 items-center justify-center gap-1 border border-border-strong bg-background text-content hover:border-accent hover:text-accent-hover disabled:opacity-30 ${mobile ? 'min-w-11 rounded-lg px-1.5 text-xs' : `absolute z-20 w-11 rounded-full shadow-md ${position}`}`}
      >
        <Plus size={mobile ? 14 : 20} />
        {mobile && label}
      </button>
    ))}
  </div>
));

interface CanvasExpansionPreviewProps {
  canvas: CanvasState;
  zoom: number;
  draft: ExpansionDraft;
  onChange: (draft: ExpansionDraft) => void;
}

interface CanvasExpansionFormProps extends Omit<CanvasExpansionPreviewProps, 'zoom'> {
  onModeChange: (mode: ExpansionMode) => void;
  onApply: () => void;
  onCancel: () => void;
}

const CanvasExpansionPreview = memo(
  ({ canvas, zoom, draft, onChange }: CanvasExpansionPreviewProps) => {
    const dragStart = useRef<{ coordinate: number; size: number } | null>(null);
    const sizeOnScreen = draft.size * zoom;
    const isHorizontalAddition = draft.side === 'left' || draft.side === 'right';
    const maxAddition = expansionLimit(canvas, draft.side);
    const previewStyle: React.CSSProperties =
      draft.side === 'top'
        ? { left: 0, top: -sizeOnScreen, width: '100%', height: sizeOnScreen }
        : draft.side === 'right'
          ? { left: '100%', top: 0, width: sizeOnScreen, height: '100%' }
          : draft.side === 'bottom'
            ? { left: 0, top: '100%', width: '100%', height: sizeOnScreen }
            : { right: '100%', top: 0, width: sizeOnScreen, height: '100%' };
    const handleStyle: React.CSSProperties =
      draft.side === 'top'
        ? { left: 0, top: -22, width: '100%', height: 44, cursor: 'ns-resize' }
        : draft.side === 'right'
          ? { right: -22, top: 0, width: 44, height: '100%', cursor: 'ew-resize' }
          : draft.side === 'bottom'
            ? { left: 0, bottom: -22, width: '100%', height: 44, cursor: 'ns-resize' }
            : { left: -22, top: 0, width: 44, height: '100%', cursor: 'ew-resize' };

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragStart.current = {
        coordinate: isHorizontalAddition ? event.clientX : event.clientY,
        size: draft.size,
      };
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
      if (!dragStart.current) return;
      const coordinate = isHorizontalAddition ? event.clientX : event.clientY;
      const direction = draft.side === 'top' || draft.side === 'left' ? -1 : 1;
      const delta =
        ((coordinate - dragStart.current.coordinate) * direction) / Math.max(zoom, 0.01);
      onChange({
        ...draft,
        size: Math.max(1, Math.min(maxAddition, Math.round(dragStart.current.size + delta))),
      });
    };

    const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      dragStart.current = null;
    };

    const sideLabel = { top: 'above', right: 'to the right', bottom: 'below', left: 'to the left' }[
      draft.side
    ];

    const handleResizeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      const isDecreaseKey = isHorizontalAddition
        ? event.key === (draft.side === 'left' ? 'ArrowRight' : 'ArrowLeft')
        : event.key === (draft.side === 'top' ? 'ArrowDown' : 'ArrowUp');
      const isIncreaseKey = isHorizontalAddition
        ? event.key === (draft.side === 'left' ? 'ArrowLeft' : 'ArrowRight')
        : event.key === (draft.side === 'top' ? 'ArrowUp' : 'ArrowDown');
      if (!isDecreaseKey && !isIncreaseKey && event.key !== 'Home' && event.key !== 'End') return;

      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const size =
        event.key === 'Home'
          ? 1
          : event.key === 'End'
            ? maxAddition
            : Math.max(1, Math.min(maxAddition, draft.size + (isIncreaseKey ? step : -step)));
      onChange({ ...draft, size });
    };

    return (
      <div
        className={`pointer-events-none absolute z-10 border-2 border-dashed border-accent-hover/80 ${draft.fill.type === 'transparent' ? 'canvas-transparency-grid' : ''}`}
        style={{
          ...previewStyle,
          backgroundColor: draft.fill.type === 'solid' ? draft.fill.color : undefined,
        }}
      >
        <div
          role="slider"
          tabIndex={0}
          aria-label={`Resize space ${sideLabel}`}
          aria-orientation={isHorizontalAddition ? 'horizontal' : 'vertical'}
          aria-valuemin={1}
          aria-valuemax={maxAddition}
          aria-valuenow={Math.round(draft.size)}
          aria-valuetext={`${Math.round(draft.size)} pixels`}
          className="pointer-events-auto absolute z-30 flex touch-none items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-content-strong"
          style={handleStyle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onKeyDown={handleResizeKeyDown}
        >
          <span
            aria-hidden="true"
            className={`rounded-full bg-accent-hover shadow-[0_0_0_2px_rgba(0,0,0,0.45)] ${
              isHorizontalAddition ? 'h-14 w-1.5' : 'h-1.5 w-14'
            }`}
          />
        </div>
      </div>
    );
  },
);

const CanvasExpansionForm = memo(
  ({ canvas, draft, onChange, onModeChange, onApply, onCancel }: CanvasExpansionFormProps) => {
    const dialogRef = useDialogFocus(true, onCancel, false);
    const sideLabel = EXPANSION_EDGES.find((edge) => edge.side === draft.side)!.label.toLowerCase();
    const maxAddition = expansionLimit(canvas, draft.side);
    return (
      <div
        ref={dialogRef}
        role="dialog"
        aria-labelledby="canvas-expansion-title"
        aria-describedby="canvas-expansion-description"
        tabIndex={-1}
        className="z-40 flex max-h-[65%] min-h-0 shrink-0 flex-col border-t border-border bg-background p-3 text-left leading-normal shadow-lg md:absolute md:left-1/2 md:top-1/2 md:max-h-[95%] md:w-[min(19rem,calc(100%-2rem))] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-xl md:border md:p-4"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain px-1">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="canvas-expansion-title" className="text-sm font-semibold text-content-strong">
                Add {sideLabel}
              </h2>
              <p id="canvas-expansion-description" className="mt-0.5 text-xs text-content-muted">
                Enter a size in pixels or drag the highlighted edge.
              </p>
            </div>
            <button
              type="button"
              onClick={onCancel}
              className="dialog-close-button"
              aria-label="Cancel canvas expansion"
            >
              <X size={17} />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label="Addition type">
            {(
              [
                ['blank', 'Blank'],
                ['text', 'Text area'],
                ['image', 'Image'],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => onModeChange(mode)}
                aria-pressed={draft.mode === mode}
                className={`min-h-11 rounded-lg border px-2 text-xs font-medium transition-colors ${draft.mode === mode ? 'border-accent/60 bg-accent/15 text-accent-hover' : 'border-border text-content-secondary hover:bg-surface'}`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-[1fr_auto] items-end gap-3">
            <label className="field-label space-y-1.5">
              Size
              <NumericInput
                min={1}
                max={maxAddition}
                value={draft.size}
                onCommit={(size) => onChange({ ...draft, size })}
                className="block min-h-11 w-full rounded-lg border border-border bg-canvas px-3 text-sm font-normal text-content-strong outline-none focus:border-accent-hover"
              />
            </label>
            <span className="pb-3 text-xs text-content-subtle">px</span>
          </div>

          <div className="mt-4">
            <p className="field-label mb-2">Canvas background</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onChange({ ...draft, fill: { type: 'solid', color: '#ffffff' } })}
                aria-pressed={
                  draft.fill.type === 'solid' && draft.fill.color.toLowerCase() === '#ffffff'
                }
                className={`min-h-11 flex-1 rounded-lg border text-xs font-medium transition-colors ${draft.fill.type === 'solid' && draft.fill.color.toLowerCase() === '#ffffff' ? 'border-accent-hover text-accent-hover' : 'border-border text-content-secondary hover:border-border-emphasis'}`}
              >
                White
              </button>
              <button
                type="button"
                onClick={() => onChange({ ...draft, fill: { type: 'transparent' } })}
                aria-pressed={draft.fill.type === 'transparent'}
                className={`min-h-11 flex-1 rounded-lg border text-xs font-medium transition-colors ${draft.fill.type === 'transparent' ? 'border-accent-hover text-accent-hover' : 'border-border text-content-secondary hover:border-border-emphasis'}`}
              >
                Transparent
              </button>
            </div>
            <ColorPicker
              value={draft.fill.type === 'solid' ? draft.fill.color : '#ffffff'}
              onChange={(color) => onChange({ ...draft, fill: { type: 'solid', color } })}
              ariaLabel="Custom canvas color"
              className="mt-2"
            />
          </div>
        </div>
        <button
          type="button"
          onClick={onApply}
          className="mt-3 flex min-h-11 w-full shrink-0 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent hover:bg-accent-hover"
        >
          <Check size={17} /> Add {Math.round(draft.size)} px
        </button>
      </div>
    );
  },
);

interface CanvasPropertiesProps {
  canvas: CanvasState;
  anchor: CanvasAnchor;
  onAnchorChange: (anchor: CanvasAnchor) => void;
  onResize: (width: number, height: number, anchor: CanvasAnchor) => void;
  onFillChange: (fill: CanvasFill) => void;
  onGutterChange: (gutter: number) => void;
}

const CanvasProperties = memo(
  ({
    canvas,
    anchor,
    onAnchorChange,
    onResize,
    onFillChange,
    onGutterChange,
  }: CanvasPropertiesProps) => (
    <div className="space-y-6">
      {canvas.comic ? (
        <section className="space-y-3">
          <h3 className="section-title">Comic layout</h3>
          <p className="text-sm">
            {canvas.width} × {canvas.height} px
          </p>
          <label className="field-label">
            Panel gutter (px)
            <NumericInput
              value={canvas.comic.gutter}
              min={0}
              max={maxComicGutter(canvas.comic)}
              onCommit={onGutterChange}
              className="field-input block"
            />
          </label>
        </section>
      ) : (
        <section className="space-y-4">
          <h3 className="section-title">Size</h3>
          <div className="grid grid-cols-2 gap-4">
            <label className="space-y-1.5 field-label">
              Width (px)
              <NumericInput
                min={MIN_CANVAS_SIZE}
                max={MAX_CANVAS_SIZE}
                className="field-input block text-content-strong"
                value={canvas.width}
                onCommit={(width) => onResize(width, canvas.height, anchor)}
              />
            </label>
            <label className="space-y-1.5 field-label">
              Height (px)
              <NumericInput
                min={MIN_CANVAS_SIZE}
                max={MAX_CANVAS_SIZE}
                className="field-input block text-content-strong"
                value={canvas.height}
                onCommit={(height) => onResize(canvas.width, height, anchor)}
              />
            </label>
          </div>
          <details className="group rounded-lg border border-border px-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-content-muted [&::-webkit-details-marker]:hidden">
              Resize options{' '}
              <ChevronDown size={16} className="transition-transform group-open:rotate-180" />
            </summary>
            <p className="mb-2 field-label">Anchor</p>
            <div
              className="mb-3 grid w-fit grid-cols-3 gap-2"
              role="group"
              aria-label="Canvas resize anchor"
            >
              {ALIGNMENT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => onAnchorChange(option.value)}
                  className={`flex h-11 w-11 items-center justify-center rounded-lg border transition-colors ${anchor === option.value ? 'border-accent-hover bg-accent/15 text-accent-hover' : 'border-border bg-canvas/50 text-content-subtle hover:border-border-emphasis hover:text-content-secondary'}`}
                  aria-label={`Keep ${option.label.toLowerCase()} anchored`}
                  aria-pressed={anchor === option.value}
                  title={`Keep ${option.label.toLowerCase()} anchored`}
                >
                  <span className="h-2 w-2 rounded-full bg-current" />
                </button>
              ))}
            </div>
          </details>
        </section>
      )}

      <section className="space-y-4">
        <h3 className="section-title">Background</h3>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() =>
              onFillChange({
                type: 'solid',
                color: canvas.fill.type === 'solid' ? canvas.fill.color : '#ffffff',
              })
            }
            aria-pressed={canvas.fill.type === 'solid'}
            className={`rounded-lg border text-xs font-medium transition-colors ${canvas.fill.type === 'solid' ? 'border-accent-hover bg-accent/10 text-accent-hover' : 'border-border text-content-secondary hover:border-border-emphasis'}`}
          >
            Solid
          </button>
          <button
            type="button"
            onClick={() => onFillChange({ type: 'transparent' })}
            aria-pressed={canvas.fill.type === 'transparent'}
            className={`rounded-lg border text-xs font-medium transition-colors ${canvas.fill.type === 'transparent' ? 'border-accent-hover bg-accent/10 text-accent-hover' : 'border-border text-content-secondary hover:border-border-emphasis'}`}
          >
            Transparent
          </button>
        </div>
        {canvas.fill.type === 'solid' && (
          <ColorPicker
            value={canvas.fill.color}
            onChange={(color) => onFillChange({ type: 'solid', color })}
            ariaLabel="Canvas background color"
          />
        )}
      </section>
    </div>
  ),
);

// --- Sub-component for individual text nodes ---

type LayerContextMenuHandler = (id: string, event: Konva.KonvaEventObject<PointerEvent>) => void;

interface TextElementItemProps {
  data: TextElement;
  isSelected: boolean;
  singleSelection: boolean;
  onEdit: (id: string) => void;
  onContextMenu: LayerContextMenuHandler;
  onChange: (id: string, attrs: ItemPatch<TextElement>) => void;
  tool: EditorTool;
}

const TextElementItem = memo(
  ({
    data,
    isSelected,
    singleSelection,
    onEdit,
    onContextMenu,
    onChange,
    tool,
  }: TextElementItemProps) => {
    const shapeRef = useRef<Konva.Text | null>(null);
    const axisLockedDragHandlers = useAxisLockedDrag();

    return (
      <Text
        ref={shapeRef}
        {...data}
        text={data.allCaps ? data.text.toUpperCase() : data.text}
        fontStyle={data.fontWeight}
        fillAfterStrokeEnabled
        draggable={tool === 'select' && isSelected}
        listening={tool === 'select'}
        onDblClick={() => singleSelection && onEdit(data.id)}
        onDblTap={(event) => {
          event.cancelBubble = true;
          event.evt.preventDefault();
          if (singleSelection) onEdit(data.id);
        }}
        onContextMenu={(event) => onContextMenu(data.id, event)}
        {...(singleSelection ? axisLockedDragHandlers : {})}
        onDragEnd={(event) => {
          const node = event.target as Konva.Text;
          onChange(data.id, {
            x: round2(node.x()),
            y: round2(node.y()),
          });
        }}
        onTransformEnd={() => {
          const node = shapeRef.current;
          if (!node) return;
          const scaleX = node.scaleX();
          const scaleY = node.scaleY();
          node.scaleX(1);
          node.scaleY(1);
          onChange(data.id, {
            x: round2(node.x()),
            y: round2(node.y()),
            fontSize: round2(Math.max(5, node.fontSize() * scaleY)),
            ...(!singleSelection && {
              shadowBlur: node.shadowBlur() * scaleY,
              shadowOffsetX: node.shadowOffsetX() * scaleX,
              shadowOffsetY: node.shadowOffsetY() * scaleY,
            }),
            width:
              !singleSelection && data.width === undefined
                ? undefined
                : round2(node.width() * scaleX),
            strokeWidth: round2(node.strokeWidth() * scaleY),
            rotation: round2(node.rotation()),
          });
        }}
      />
    );
  },
);

const IMAGE_ACTION_ICON_BUTTON_CLASS =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-content hover:bg-surface-hover hover:text-content-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent transition-colors disabled:cursor-not-allowed disabled:opacity-40';

interface ImageFlipButtonsProps {
  imageId: string;
  onFlip: (id: string, axis: TransformAxis) => void;
}

const ImageFlipButtons = memo(({ imageId, onFlip }: ImageFlipButtonsProps) => (
  <React.Fragment>
    <button
      type="button"
      onClick={() => onFlip(imageId, 'x')}
      className={IMAGE_ACTION_ICON_BUTTON_CLASS}
      aria-label="Flip image horizontally"
      title="Flip horizontal"
    >
      <FlipHorizontal2 size={18} />
    </button>
    <button
      type="button"
      onClick={() => onFlip(imageId, 'y')}
      className={IMAGE_ACTION_ICON_BUTTON_CLASS}
      aria-label="Flip image vertically"
      title="Flip vertical"
    >
      <FlipVertical2 size={18} />
    </button>
  </React.Fragment>
));

interface BackgroundRemovalButtonProps {
  image: Pick<ImageElement, 'id' | 'bgRemoved'>;
  backgroundRemovalState: BackgroundRemovalState;
  onRemoveBackground: (id: string) => void;
  onRestoreBackground: (id: string) => void;
}

const BackgroundRemovalButton = memo(
  ({
    image,
    backgroundRemovalState,
    onRemoveBackground,
    onRestoreBackground,
  }: BackgroundRemovalButtonProps) => {
    const targetsImage =
      'targetId' in backgroundRemovalState && backgroundRemovalState.targetId === image.id;
    const isDownloading = targetsImage && backgroundRemovalState.status === 'downloading';
    const isProcessing = targetsImage && backgroundRemovalState.status === 'processing';
    const isBusy =
      backgroundRemovalState.status === 'downloading' ||
      backgroundRemovalState.status === 'processing';
    const progress = isDownloading ? backgroundRemovalState.progress : 0;

    return (
      <button
        type="button"
        onClick={() =>
          image.bgRemoved ? onRestoreBackground(image.id) : onRemoveBackground(image.id)
        }
        disabled={!image.bgRemoved && isBusy}
        className="flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-accent/10 px-3 text-xs font-medium text-accent-hover hover:bg-accent/20 transition-colors disabled:cursor-not-allowed disabled:opacity-40"
        aria-label={
          image.bgRemoved
            ? 'Restore image background'
            : isDownloading
              ? `Downloading background removal model, ${progress} percent`
              : isProcessing
                ? 'Removing image background'
                : 'Remove image background'
        }
        aria-busy={isDownloading || isProcessing}
        title={
          !image.bgRemoved && isBusy && !targetsImage
            ? 'Wait for the current background removal to finish'
            : undefined
        }
      >
        {isDownloading ? (
          <>
            <Loader2 size={18} className="animate-spin" /> Downloading {progress}%
          </>
        ) : isProcessing ? (
          <>
            <Loader2 size={18} className="animate-spin" /> Removing…
          </>
        ) : image.bgRemoved ? (
          <>
            <RotateCcw size={18} /> Restore background
          </>
        ) : (
          <>
            <Wand2 size={18} /> Remove background
          </>
        )}
      </button>
    );
  },
);

interface ImageContextualControlsProps extends BackgroundRemovalButtonProps {
  image: ImageElement;
  onFlip: (id: string, axis: TransformAxis) => void;
  onCrop: (id: string) => void;
  onDelete: (id: string) => void;
  onDownloadPng: (image: ImageElement) => void;
}

const ImageContextualControls = memo(
  ({
    image,
    backgroundRemovalState,
    onFlip,
    onCrop,
    onRemoveBackground,
    onRestoreBackground,
    onDelete,
    onDownloadPng,
  }: ImageContextualControlsProps) => {
    return (
      <div
        role="group"
        aria-label="Selected image actions"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        className="flex w-max max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-border bg-background p-1.5 text-content-strong shadow-lg"
      >
        <BackgroundRemovalButton
          image={image}
          backgroundRemovalState={backgroundRemovalState}
          onRemoveBackground={onRemoveBackground}
          onRestoreBackground={onRestoreBackground}
        />
        {image.bgRemoved && (
          <button
            type="button"
            onClick={() => onDownloadPng(image)}
            className="flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-surface px-3 text-xs font-medium text-content-strong transition-colors hover:bg-surface-hover"
            aria-label="Download selected image as a transparent PNG"
            title="Download selected image as a transparent PNG"
          >
            <Download size={18} /> Download PNG
          </button>
        )}
        <div className="flex items-center gap-1">
          <ImageFlipButtons imageId={image.id} onFlip={onFlip} />
          <button
            type="button"
            onClick={() => onCrop(image.id)}
            className={IMAGE_ACTION_ICON_BUTTON_CLASS}
            aria-label="Crop image"
            title="Crop image"
          >
            <CropIcon size={18} />
          </button>
          <div className="mx-0.5 h-7 w-px bg-border" aria-hidden="true" />
          <button
            type="button"
            onClick={() => onDelete(image.id)}
            className={`${IMAGE_ACTION_ICON_BUTTON_CLASS} text-danger hover:bg-danger-strong/15 hover:text-danger-hover`}
            aria-label="Delete image"
            title="Delete image"
          >
            <Trash2 size={18} />
          </button>
        </div>
      </div>
    );
  },
);

interface ImageElementItemProps extends Omit<ImageContextualControlsProps, 'image' | 'onCrop'> {
  canvasWidth: number;
  canvasHeight: number;
  canvasZoom: number;
  data: ImageElement;
  isSelected: boolean;
  singleSelection: boolean;
  onContextMenu: LayerContextMenuHandler;
  onChange: (id: string, attrs: ItemPatch<ImageElement>) => void;
  tool: EditorTool;
  cropDraft: CropRect | null;
  onBeginCrop: (id: string) => void;
}

const ImageElementItem = memo(
  ({
    data,
    isSelected,
    singleSelection,
    onContextMenu,
    onChange,
    tool,
    onFlip,
    onRemoveBackground,
    onRestoreBackground,
    onDelete,
    onDownloadPng,
    canvasWidth,
    canvasHeight,
    canvasZoom,
    backgroundRemovalState,
    cropDraft,
    onBeginCrop,
  }: ImageElementItemProps) => {
    const shapeRef = useRef<Konva.Image | null>(null);
    const htmlDivRef = useRef<HTMLDivElement | null>(null);
    const imageNodeData = getImageNodeData(data);
    const imageOpacity = data.opacity ?? 1;
    const crop = data.crop;
    const sourceSize = useMemo(() => getImageSourceSize(data.image), [data.image]);
    const fullCrop = getFullCrop(sourceSize);
    const fullPreview = cropDraft ? applyImageCrop(data, fullCrop) : null;
    const draftPreview = cropDraft ? applyImageCrop(data, cropDraft) : null;

    const updateHtmlPos = useCallback(() => {
      const node = shapeRef.current;
      const toolbar = htmlDivRef.current;
      const layer = node?.getLayer();
      if (!node || !toolbar || !layer) return;

      const bounds = node.getClientRect({ relativeTo: node.getParent() ?? layer });
      const visibleWidth = canvasWidth * canvasZoom;
      const visibleHeight = canvasHeight * canvasZoom;
      // Measure after wrapping; controls retain their normal touch size at every zoom.
      toolbar.style.maxWidth = `${Math.max(visibleWidth - 16, 0)}px`;
      toolbar.style.maxHeight = `${Math.max(visibleHeight - 16, 0)}px`;
      const position = getImageActionsPosition(
        {
          x: bounds.x * canvasZoom,
          y: bounds.y * canvasZoom,
          width: bounds.width * canvasZoom,
          height: bounds.height * canvasZoom,
        },
        { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
        { width: visibleWidth, height: visibleHeight },
      );
      toolbar.style.transform = `translate(${position.x / canvasZoom}px, ${position.y / canvasZoom}px) scale(${1 / canvasZoom})`;
    }, [canvasHeight, canvasWidth, canvasZoom]);

    const setHtmlDivRef = useCallback(
      (node: HTMLDivElement | null) => {
        htmlDivRef.current = node;
        if (node) updateHtmlPos();
      },
      [updateHtmlPos],
    );

    useEffect(() => {
      if (isSelected && tool === 'select' && !cropDraft) updateHtmlPos();
    }, [
      backgroundRemovalState,
      cropDraft,
      data.x,
      data.y,
      data.width,
      data.height,
      data.scaleX,
      data.scaleY,
      data.rotation,
      data.bgRemoved,
      isSelected,
      tool,
      updateHtmlPos,
    ]);

    const axisLockedDragHandlers = useAxisLockedDrag(updateHtmlPos);

    return (
      <React.Fragment>
        {cropDraft && fullPreview && draftPreview ? (
          <React.Fragment>
            <KonvaImage
              {...imageNodeData}
              x={fullPreview.x}
              y={fullPreview.y}
              width={fullPreview.width}
              height={fullPreview.height}
              cropX={fullCrop.x}
              cropY={fullCrop.y}
              cropWidth={fullCrop.width}
              cropHeight={fullCrop.height}
              opacity={0.35 * imageOpacity}
              listening={false}
            />
            <KonvaImage
              ref={shapeRef}
              {...imageNodeData}
              x={draftPreview.x}
              y={draftPreview.y}
              width={draftPreview.width}
              height={draftPreview.height}
              cropX={cropDraft.x}
              cropY={cropDraft.y}
              cropWidth={cropDraft.width}
              cropHeight={cropDraft.height}
              opacity={imageOpacity}
              listening={false}
            />
          </React.Fragment>
        ) : (
          <KonvaImage
            ref={shapeRef}
            {...imageNodeData}
            opacity={imageOpacity}
            cropX={crop.x}
            cropY={crop.y}
            cropWidth={crop.width}
            cropHeight={crop.height}
            draggable={tool === 'select' && isSelected}
            listening={tool === 'select'}
            onContextMenu={(event) => onContextMenu(data.id, event)}
            {...(singleSelection ? axisLockedDragHandlers : {})}
            onTransform={updateHtmlPos}
            onDragEnd={(event) => {
              const node = event.target as Konva.Image;
              onChange(data.id, { x: round2(node.x()), y: round2(node.y()) });
            }}
            onTransformEnd={() => {
              const node = shapeRef.current;
              if (!node) return;
              onChange(data.id, {
                x: round2(node.x()),
                y: round2(node.y()),
                scaleX: singleSelection ? round2(node.scaleX()) : node.scaleX(),
                scaleY: singleSelection ? round2(node.scaleY()) : node.scaleY(),
                rotation: round2(node.rotation()),
              });
            }}
          />
        )}
        {singleSelection && isSelected && tool === 'select' && !cropDraft && (
          <Html divProps={{ style: { pointerEvents: 'none' } }}>
            <div
              ref={setHtmlDivRef}
              style={{ position: 'absolute', top: 0, left: 0, transformOrigin: 'top left' }}
              className="pointer-events-auto hidden w-max items-start overflow-auto rounded-xl leading-normal md:flex"
            >
              <ImageContextualControls
                image={data}
                backgroundRemovalState={backgroundRemovalState}
                onFlip={onFlip}
                onCrop={onBeginCrop}
                onRemoveBackground={onRemoveBackground}
                onRestoreBackground={onRestoreBackground}
                onDelete={onDelete}
                onDownloadPng={onDownloadPng}
              />
            </div>
          </Html>
        )}
      </React.Fragment>
    );
  },
);

export default App;
