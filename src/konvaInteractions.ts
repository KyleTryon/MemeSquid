import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type Konva from 'konva';

const COARSE_POINTER_QUERY = '(pointer: coarse)';

const readCoarsePointer = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(COARSE_POINTER_QUERY).matches
    : false;

export const useIsCoarsePointer = (): boolean => {
  const [isCoarsePointer, setIsCoarsePointer] = useState(readCoarsePointer);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia(COARSE_POINTER_QUERY);
    const handleChange = () => setIsCoarsePointer(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  return isCoarsePointer;
};

type DragEventHandler = (event: Konva.KonvaEventObject<DragEvent>) => void;

interface AxisLockedDragHandlers {
  onDragStart: DragEventHandler;
  onDragMove: DragEventHandler;
}

export const useAxisLockedDrag = (afterDragMove?: () => void): AxisLockedDragHandlers => {
  const dragStartPosition = useRef<{ x: number; y: number } | null>(null);
  const lockedAxis = useRef<'x' | 'y' | null>(null);

  const onDragStart = useCallback<DragEventHandler>((event) => {
    dragStartPosition.current = { x: event.target.x(), y: event.target.y() };
    lockedAxis.current = null;
  }, []);

  const onDragMove = useCallback<DragEventHandler>(
    (event) => {
      const startPosition = dragStartPosition.current;

      if (event.evt.shiftKey && startPosition) {
        if (!lockedAxis.current) {
          const deltaX = Math.abs(event.target.x() - startPosition.x);
          const deltaY = Math.abs(event.target.y() - startPosition.y);
          if (deltaX > deltaY) lockedAxis.current = 'x';
          if (deltaY > deltaX) lockedAxis.current = 'y';
        }

        if (lockedAxis.current === 'x') event.target.y(startPosition.y);
        if (lockedAxis.current === 'y') event.target.x(startPosition.x);
      } else {
        lockedAxis.current = null;
      }

      afterDragMove?.();
    },
    [afterDragMove],
  );

  return { onDragStart, onDragMove };
};

export const useSelectedTransformer = (
  isSelected: boolean,
  targetId: string | null,
  containerRef: RefObject<Konva.Container | null>,
  transformerRef: RefObject<Konva.Transformer | null>,
  refreshKey?: string | number,
  afterAttach?: (node: Konva.Node, transformer: Konva.Transformer) => void,
): void => {
  const onAttach = useEffectEvent((node: Konva.Node, transformer: Konva.Transformer) => {
    afterAttach?.(node, transformer);
  });

  useEffect(() => {
    const transformer = transformerRef.current;
    if (!transformer) return;
    const node = isSelected && targetId ? containerRef.current?.findOne(`#${targetId}`) : null;
    if (!node) {
      transformer.nodes([]);
      transformer.getLayer()?.batchDraw();
      return;
    }

    transformer.nodes([node]);
    onAttach(node, transformer);
    transformer.forceUpdate();
    transformer.getLayer()?.batchDraw();
  }, [containerRef, isSelected, refreshKey, targetId, transformerRef]);
};
