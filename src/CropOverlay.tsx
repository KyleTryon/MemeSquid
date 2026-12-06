import { memo, useRef } from 'react';
import {
  CROP_ALL_HANDLES,
  CROP_CORNER_HANDLES,
  moveCropRect,
  resizeCropRect,
  type CropHandle,
  type CropPoint,
  type CropProjection,
  type Size,
} from './cropGeometry';
import type { CropRect } from './types';

interface CropOverlayProps {
  kind: 'canvas' | 'image';
  bounds: Size;
  draft: CropRect;
  aspectRatio: number | null;
  minimumSize: number;
  projection: CropProjection;
  canvasDisplaySize: Size;
  onChange: (nextDraft: CropRect) => void;
}

interface ActiveDrag {
  pointerId: number;
  mode: 'move' | CropHandle;
  startX: number;
  startY: number;
  startDraft: CropRect;
}

const HANDLE_LABELS: Record<CropHandle, string> = {
  'top-left': 'Resize top-left crop corner',
  top: 'Resize top crop edge',
  'top-right': 'Resize top-right crop corner',
  right: 'Resize right crop edge',
  'bottom-right': 'Resize bottom-right crop corner',
  bottom: 'Resize bottom crop edge',
  'bottom-left': 'Resize bottom-left crop corner',
  left: 'Resize left crop edge',
};

const getHandlePosition = (
  handle: CropHandle,
  draft: CropRect,
  projection: CropProjection,
): CropPoint => {
  const x = handle.includes('left')
    ? draft.x
    : handle.includes('right')
      ? draft.x + draft.width
      : draft.x + draft.width / 2;
  const y = handle.includes('top')
    ? draft.y
    : handle.includes('bottom')
      ? draft.y + draft.height
      : draft.y + draft.height / 2;

  return projection.sourceToScreen(x, y);
};

const getHandleCursor = (handle: CropHandle, projection: CropProjection): string => {
  const sx = handle.includes('left') ? -1 : handle.includes('right') ? 1 : 0;
  const sy = handle.includes('top') ? -1 : handle.includes('bottom') ? 1 : 0;
  const vx = sx * projection.unitX.x + sy * projection.unitY.x;
  const vy = sx * projection.unitX.y + sy * projection.unitY.y;
  const deg = ((Math.atan2(vy, vx) * 180) / Math.PI + 360) % 180;

  if (deg < 22.5 || deg >= 157.5) return 'ew-resize';
  if (deg < 67.5) return 'nwse-resize';
  if (deg < 112.5) return 'ns-resize';
  return 'nesw-resize';
};

const isPrimaryPointer = (event: React.PointerEvent): boolean =>
  event.isPrimary && (event.pointerType !== 'mouse' || event.button === 0);

const EDGE_HANDLE_MIN_LENGTH = 72;
const CORNER_ARM_LENGTH = 14;
const EDGE_BAR_HALF_LENGTH = 10;

export const CropOverlay = memo(
  ({
    kind,
    bounds,
    draft,
    aspectRatio,
    minimumSize,
    projection,
    canvasDisplaySize,
    onChange,
  }: CropOverlayProps) => {
    const activeDragRef = useRef<ActiveDrag | null>(null);

    const tl = projection.sourceToScreen(draft.x, draft.y);
    const tr = projection.sourceToScreen(draft.x + draft.width, draft.y);
    const br = projection.sourceToScreen(draft.x + draft.width, draft.y + draft.height);
    const bl = projection.sourceToScreen(draft.x, draft.y + draft.height);

    const polygonPoints = `${tl.x},${tl.y} ${tr.x},${tr.y} ${br.x},${br.y} ${bl.x},${bl.y}`;
    const horizontalEdgePx = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const verticalEdgePx = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const isMovable = draft.width < bounds.width - 0.5 || draft.height < bounds.height - 0.5;

    const visibleHandles: readonly CropHandle[] =
      aspectRatio !== null
        ? CROP_CORNER_HANDLES
        : CROP_ALL_HANDLES.filter((handle) => {
            if (handle === 'top' || handle === 'bottom') {
              return horizontalEdgePx >= EDGE_HANDLE_MIN_LENGTH;
            }
            if (handle === 'left' || handle === 'right') {
              return verticalEdgePx >= EDGE_HANDLE_MIN_LENGTH;
            }
            return true;
          });

    const beginDrag = (event: React.PointerEvent<Element>, mode: 'move' | CropHandle) => {
      if (!isPrimaryPointer(event)) return;
      event.stopPropagation();
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      activeDragRef.current = {
        pointerId: event.pointerId,
        mode,
        startX: event.clientX,
        startY: event.clientY,
        startDraft: draft,
      };
    };

    const moveDrag = (event: React.PointerEvent<Element>) => {
      const drag = activeDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.stopPropagation();
      const delta = projection.screenDeltaToSourceDelta(
        event.clientX - drag.startX,
        event.clientY - drag.startY,
      );
      if (drag.mode === 'move') {
        onChange(moveCropRect(drag.startDraft, delta.x, delta.y, bounds));
        return;
      }
      onChange(
        resizeCropRect(
          drag.startDraft,
          drag.mode,
          delta.x,
          delta.y,
          bounds,
          aspectRatio,
          minimumSize,
        ),
      );
    };

    const endDrag = (event: React.PointerEvent<Element>) => {
      const drag = activeDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.stopPropagation();
      activeDragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, handle: CropHandle) => {
      let screenX = 0;
      let screenY = 0;
      const step = event.shiftKey ? 10 : 1;

      if (event.key === 'ArrowLeft') screenX = -step;
      else if (event.key === 'ArrowRight') screenX = step;
      else if (event.key === 'ArrowUp') screenY = -step;
      else if (event.key === 'ArrowDown') screenY = step;
      else return;

      event.preventDefault();
      event.stopPropagation();
      const deltaX = screenX * projection.unitX.x + screenY * projection.unitX.y;
      const deltaY = screenX * projection.unitY.x + screenY * projection.unitY.y;
      onChange(resizeCropRect(draft, handle, deltaX, deltaY, bounds, aspectRatio, minimumSize));
    };

    const scrimLeft = Math.max(0, tl.x);
    const scrimTop = Math.max(0, tl.y);
    const scrimRight = Math.min(canvasDisplaySize.width, br.x);
    const scrimBottom = Math.min(canvasDisplaySize.height, br.y);
    const scrimHeight = Math.max(0, scrimBottom - scrimTop);

    const thirds = [1 / 3, 2 / 3].map((ratio) => ({
      vStart: projection.sourceToScreen(draft.x + draft.width * ratio, draft.y),
      vEnd: projection.sourceToScreen(draft.x + draft.width * ratio, draft.y + draft.height),
      hStart: projection.sourceToScreen(draft.x, draft.y + draft.height * ratio),
      hEnd: projection.sourceToScreen(draft.x + draft.width, draft.y + draft.height * ratio),
    }));

    return (
      <>
        {kind === 'canvas' && (
          <div
            className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
            aria-hidden="true"
          >
            <div
              className="absolute bg-canvas-dim"
              style={{ left: 0, top: 0, width: canvasDisplaySize.width, height: scrimTop }}
            />
            <div
              className="absolute bg-canvas-dim"
              style={{
                left: 0,
                top: scrimBottom,
                width: canvasDisplaySize.width,
                height: Math.max(0, canvasDisplaySize.height - scrimBottom),
              }}
            />
            <div
              className="absolute bg-canvas-dim"
              style={{ left: 0, top: scrimTop, width: scrimLeft, height: scrimHeight }}
            />
            <div
              className="absolute bg-canvas-dim"
              style={{
                left: scrimRight,
                top: scrimTop,
                width: Math.max(0, canvasDisplaySize.width - scrimRight),
                height: scrimHeight,
              }}
            />
          </div>
        )}

        <svg
          className="pointer-events-none absolute inset-0 z-10 overflow-visible"
          width={canvasDisplaySize.width}
          height={canvasDisplaySize.height}
          aria-hidden="true"
        >
          {thirds.map(({ vStart, vEnd, hStart, hEnd }, index) => (
            <g key={index}>
              <line
                x1={vStart.x}
                y1={vStart.y}
                x2={vEnd.x}
                y2={vEnd.y}
                stroke="rgba(255, 255, 255, 0.3)"
                strokeWidth={1}
              />
              <line
                x1={hStart.x}
                y1={hStart.y}
                x2={hEnd.x}
                y2={hEnd.y}
                stroke="rgba(255, 255, 255, 0.3)"
                strokeWidth={1}
              />
            </g>
          ))}
          <polygon points={polygonPoints} fill="none" stroke="rgba(0, 0, 0, 0.5)" strokeWidth={4} />
          <polygon
            points={polygonPoints}
            fill="none"
            stroke="var(--color-accent-hover)"
            strokeWidth={2}
          />
          {isMovable && (
            <polygon
              points={polygonPoints}
              fill="transparent"
              className="pointer-events-auto cursor-move touch-none"
              onPointerDown={(event) => beginDrag(event, 'move')}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onLostPointerCapture={endDrag}
            />
          )}
        </svg>

        {visibleHandles.map((handle) => {
          const position = getHandlePosition(handle, draft, projection);
          const cursor = getHandleCursor(handle, projection);
          const isHorizontalEdge = handle === 'top' || handle === 'bottom';
          const isVerticalEdge = handle === 'left' || handle === 'right';
          const isCorner = !isHorizontalEdge && !isVerticalEdge;
          const isWidthControl = isVerticalEdge;
          const valueMax = Math.round(isWidthControl ? bounds.width : bounds.height);
          const valueNow = Math.round(isWidthControl ? draft.width : draft.height);

          let pathD = '';
          let edgeCoords: { x1: number; y1: number; x2: number; y2: number } | null = null;
          if (isCorner) {
            const inwardX = handle.includes('left') ? 1 : -1;
            const inwardY = handle.includes('top') ? 1 : -1;
            const x1 = inwardX * projection.unitX.x * CORNER_ARM_LENGTH;
            const y1 = inwardX * projection.unitX.y * CORNER_ARM_LENGTH;
            const x2 = inwardY * projection.unitY.x * CORNER_ARM_LENGTH;
            const y2 = inwardY * projection.unitY.y * CORNER_ARM_LENGTH;
            pathD = `M ${x1} ${y1} L 0 0 L ${x2} ${y2}`;
          } else {
            const tangent = isHorizontalEdge ? projection.unitX : projection.unitY;
            edgeCoords = {
              x1: -tangent.x * EDGE_BAR_HALF_LENGTH,
              y1: -tangent.y * EDGE_BAR_HALF_LENGTH,
              x2: tangent.x * EDGE_BAR_HALF_LENGTH,
              y2: tangent.y * EDGE_BAR_HALF_LENGTH,
            };
          }

          return (
            <button
              key={handle}
              type="button"
              role="slider"
              tabIndex={0}
              aria-label={HANDLE_LABELS[handle]}
              aria-valuemin={Math.min(valueMax, Math.round(minimumSize))}
              aria-valuemax={valueMax}
              aria-valuenow={valueNow}
              aria-valuetext={`${Math.round(draft.width)} by ${Math.round(draft.height)} pixels`}
              onPointerDown={(event) => beginDrag(event, handle)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onLostPointerCapture={endDrag}
              onKeyDown={(event) => handleKeyDown(event, handle)}
              onClick={(event) => event.stopPropagation()}
              style={{ left: position.x, top: position.y, cursor }}
              className="pointer-events-auto absolute z-20 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none select-none items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-accent-hover pointer-fine:h-8 pointer-fine:w-8"
            >
              <svg
                width="36"
                height="36"
                viewBox="-18 -18 36 36"
                className="pointer-events-none overflow-visible"
                aria-hidden="true"
              >
                {isCorner ? (
                  <>
                    <path
                      d={pathD}
                      fill="none"
                      stroke="rgba(0, 0, 0, 0.72)"
                      strokeWidth={6}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d={pathD}
                      fill="none"
                      stroke="var(--color-accent-hover)"
                      strokeWidth={3.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                ) : (
                  edgeCoords && (
                    <>
                      <line
                        x1={edgeCoords.x1}
                        y1={edgeCoords.y1}
                        x2={edgeCoords.x2}
                        y2={edgeCoords.y2}
                        stroke="rgba(0, 0, 0, 0.72)"
                        strokeWidth={6}
                        strokeLinecap="round"
                      />
                      <line
                        x1={edgeCoords.x1}
                        y1={edgeCoords.y1}
                        x2={edgeCoords.x2}
                        y2={edgeCoords.y2}
                        stroke="var(--color-accent-hover)"
                        strokeWidth={3.5}
                        strokeLinecap="round"
                      />
                    </>
                  )
                )}
              </svg>
            </button>
          );
        })}
      </>
    );
  },
);
