import type { CropRect, ImageElement } from './types';

export interface Size {
  width: number;
  height: number;
}

const DEFAULT_MINIMUM_CROP_SIZE = 1;

export const getImageSourceSize = (image: ImageElement['image']): Size =>
  image instanceof HTMLImageElement
    ? { width: image.naturalWidth || image.width, height: image.naturalHeight || image.height }
    : { width: image.width, height: image.height };

export const getFullCrop = (size: Size): CropRect => ({
  x: 0,
  y: 0,
  width: size.width,
  height: size.height,
});

export const clampCropRect = (
  crop: CropRect,
  bounds: Size,
  minimumSize: number = DEFAULT_MINIMUM_CROP_SIZE,
): CropRect => {
  const safeMinimumWidth = Math.min(Math.max(1, minimumSize), bounds.width);
  const safeMinimumHeight = Math.min(Math.max(1, minimumSize), bounds.height);
  const left = Math.min(crop.x, crop.x + crop.width);
  const top = Math.min(crop.y, crop.y + crop.height);
  const requestedWidth = Math.abs(crop.width);
  const requestedHeight = Math.abs(crop.height);
  const x = Math.min(Math.max(0, left), Math.max(0, bounds.width - safeMinimumWidth));
  const y = Math.min(Math.max(0, top), Math.max(0, bounds.height - safeMinimumHeight));

  return {
    x,
    y,
    width: Math.min(Math.max(safeMinimumWidth, requestedWidth), bounds.width - x),
    height: Math.min(Math.max(safeMinimumHeight, requestedHeight), bounds.height - y),
  };
};

export const applyImageCrop = (image: ImageElement, requestedCrop: CropRect): ImageElement => {
  const crop = clampCropRect(requestedCrop, getImageSourceSize(image.image));
  const currentCrop = image.crop;
  const pixelsToLocalX = image.width / currentCrop.width;
  const pixelsToLocalY = image.height / currentCrop.height;
  const localDeltaX = (crop.x - currentCrop.x) * pixelsToLocalX;
  const localDeltaY = (crop.y - currentCrop.y) * pixelsToLocalY;
  const rotation = ((image.rotation ?? 0) * Math.PI) / 180;
  const scaledDeltaX = localDeltaX * (image.scaleX ?? 1);
  const scaledDeltaY = localDeltaY * (image.scaleY ?? 1);

  return {
    ...image,
    x: image.x + scaledDeltaX * Math.cos(rotation) - scaledDeltaY * Math.sin(rotation),
    y: image.y + scaledDeltaX * Math.sin(rotation) + scaledDeltaY * Math.cos(rotation),
    width: crop.width * pixelsToLocalX,
    height: crop.height * pixelsToLocalY,
    crop,
  };
};

export const roundCropRect = (crop: CropRect): CropRect => ({
  x: Math.round(crop.x),
  y: Math.round(crop.y),
  width: Math.round(crop.width),
  height: Math.round(crop.height),
});

export const areCropRectsEqual = (first: CropRect, second: CropRect): boolean =>
  first.x === second.x &&
  first.y === second.y &&
  first.width === second.width &&
  first.height === second.height;

export const CROP_ASPECT_OPTIONS = [
  { value: 'free', label: 'Free', ratio: null },
  { value: 'original', label: 'Original', ratio: 'original' },
  { value: 'square', label: 'Square', ratio: 1 },
  { value: 'portrait', label: 'Portrait', ratio: 4 / 5 },
  { value: 'landscape', label: 'Landscape', ratio: 16 / 9 },
] as const;

export type CropAspect = (typeof CROP_ASPECT_OPTIONS)[number]['value'];

export const getCropAspectRatio = (aspect: CropAspect, source: Size): number | null => {
  const option = CROP_ASPECT_OPTIONS.find((candidate) => candidate.value === aspect);
  if (!option) throw new Error('Invalid crop aspect ratio.');
  return option.ratio === 'original' ? source.width / source.height : option.ratio;
};

export type CropHandle =
  'top-left' | 'top' | 'top-right' | 'right' | 'bottom-right' | 'bottom' | 'bottom-left' | 'left';

export const CROP_CORNER_HANDLES = [
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
] as const;

export const CROP_ALL_HANDLES = [
  'top-left',
  'top',
  'top-right',
  'right',
  'bottom-right',
  'bottom',
  'bottom-left',
  'left',
] as const;

export interface CropPoint {
  x: number;
  y: number;
}

export interface CropProjection {
  sourceToScreen: (x: number, y: number) => CropPoint;
  screenDeltaToSourceDelta: (dx: number, dy: number) => CropPoint;
  unitX: CropPoint;
  unitY: CropPoint;
}

const MINIMUM_PROJECTION_SCALE = 0.0001;

// Fit around the draft's center. A locked ratio must survive both resizing and edge clamping.
export const fitCropToAspectRatio = (
  crop: CropRect,
  bounds: Size,
  ratio: number | null,
  minimumSize: number = DEFAULT_MINIMUM_CROP_SIZE,
): CropRect | null => {
  if (ratio === null) return clampCropRect(crop, bounds, minimumSize);
  const maximumWidth = Math.min(bounds.width, bounds.height * ratio);
  const minimumWidth = Math.max(minimumSize, minimumSize * ratio);
  if (maximumWidth < minimumWidth) return null;
  const width = Math.min(
    maximumWidth,
    Math.max(minimumWidth, Math.min(crop.width, crop.height * ratio)),
  );
  const height = width / ratio;
  return {
    x: Math.max(0, Math.min(crop.x + (crop.width - width) / 2, bounds.width - width)),
    y: Math.max(0, Math.min(crop.y + (crop.height - height) / 2, bounds.height - height)),
    width,
    height,
  };
};

export const moveCropRect = (
  start: CropRect,
  deltaX: number,
  deltaY: number,
  bounds: Size,
): CropRect => ({
  x: Math.min(Math.max(0, start.x + deltaX), Math.max(0, bounds.width - start.width)),
  y: Math.min(Math.max(0, start.y + deltaY), Math.max(0, bounds.height - start.height)),
  width: start.width,
  height: start.height,
});

export const resizeCropRect = (
  start: CropRect,
  handle: CropHandle,
  deltaX: number,
  deltaY: number,
  bounds: Size,
  aspectRatio: number | null,
  minimumSize: number = DEFAULT_MINIMUM_CROP_SIZE,
): CropRect => {
  if (aspectRatio === null) {
    const minW = Math.min(Math.max(1, minimumSize), bounds.width);
    const minH = Math.min(Math.max(1, minimumSize), bounds.height);
    let left = start.x;
    let top = start.y;
    let right = start.x + start.width;
    let bottom = start.y + start.height;

    if (handle.includes('left')) {
      left = Math.max(0, Math.min(start.x + deltaX, right - minW));
    }
    if (handle.includes('right')) {
      right = Math.min(bounds.width, Math.max(left + minW, start.x + start.width + deltaX));
    }
    if (handle.includes('top')) {
      top = Math.max(0, Math.min(start.y + deltaY, bottom - minH));
    }
    if (handle.includes('bottom')) {
      bottom = Math.min(bounds.height, Math.max(top + minH, start.y + start.height + deltaY));
    }

    return {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    };
  }

  const minW = Math.max(minimumSize, minimumSize * aspectRatio);

  if (handle === 'left' || handle === 'right') {
    const dirX = handle === 'left' ? -1 : 1;
    const anchorX = dirX < 0 ? start.x + start.width : start.x;
    const centerY = start.y + start.height / 2;
    const availW = dirX < 0 ? anchorX : bounds.width - anchorX;
    const availH = 2 * Math.min(centerY, bounds.height - centerY);
    const maxW = Math.min(availW, availH * aspectRatio);
    if (maxW < minW) return start;

    const width = Math.min(maxW, Math.max(minW, start.width + dirX * deltaX));
    const height = width / aspectRatio;
    return {
      x: dirX < 0 ? anchorX - width : anchorX,
      y: centerY - height / 2,
      width,
      height,
    };
  }

  if (handle === 'top' || handle === 'bottom') {
    const dirY = handle === 'top' ? -1 : 1;
    const anchorY = dirY < 0 ? start.y + start.height : start.y;
    const centerX = start.x + start.width / 2;
    const availH = dirY < 0 ? anchorY : bounds.height - anchorY;
    const availW = 2 * Math.min(centerX, bounds.width - centerX);
    const maxW = Math.min(availW, availH * aspectRatio);
    if (maxW < minW) return start;

    const reqHeight = Math.min(availH, Math.max(minW / aspectRatio, start.height + dirY * deltaY));
    const width = Math.min(maxW, Math.max(minW, reqHeight * aspectRatio));
    const height = width / aspectRatio;
    return {
      x: centerX - width / 2,
      y: dirY < 0 ? anchorY - height : anchorY,
      width,
      height,
    };
  }

  const dirX = handle.includes('left') ? -1 : 1;
  const dirY = handle.includes('top') ? -1 : 1;
  const anchorX = dirX < 0 ? start.x + start.width : start.x;
  const anchorY = dirY < 0 ? start.y + start.height : start.y;
  const availW = dirX < 0 ? anchorX : bounds.width - anchorX;
  const availH = dirY < 0 ? anchorY : bounds.height - anchorY;
  const maxW = Math.min(availW, availH * aspectRatio);
  if (maxW < minW) return start;

  const reqW = start.width + dirX * deltaX;
  const reqH = start.height + dirY * deltaY;
  const chosenW =
    Math.abs(reqW - start.width) >= Math.abs(reqH * aspectRatio - start.width)
      ? reqW
      : reqH * aspectRatio;
  const width = Math.min(maxW, Math.max(minW, chosenW));
  const height = width / aspectRatio;

  return {
    x: dirX < 0 ? anchorX - width : anchorX,
    y: dirY < 0 ? anchorY - height : anchorY,
    width,
    height,
  };
};

export const createCanvasCropProjection = (zoom: number): CropProjection => {
  const safeZoom = Math.max(zoom, MINIMUM_PROJECTION_SCALE);
  return {
    sourceToScreen: (x, y) => ({ x: x * safeZoom, y: y * safeZoom }),
    screenDeltaToSourceDelta: (dx, dy) => ({ x: dx / safeZoom, y: dy / safeZoom }),
    unitX: { x: 1, y: 0 },
    unitY: { x: 0, y: 1 },
  };
};

const nonZeroProjectionFactor = (value: number | undefined): number => {
  if (value === undefined) return 1;
  if (Math.abs(value) < MINIMUM_PROJECTION_SCALE) return value < 0 ? -1 : 1;
  return value;
};

export const createImageCropProjection = (
  image: ImageElement,
  sourceSize: Size,
  zoom: number,
): CropProjection => {
  const fullPreview = applyImageCrop(image, getFullCrop(sourceSize));
  const safeZoom = Math.max(zoom, MINIMUM_PROJECTION_SCALE);
  const scaleX = nonZeroProjectionFactor(fullPreview.scaleX);
  const scaleY = nonZeroProjectionFactor(fullPreview.scaleY);
  const rad = ((fullPreview.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const stepX = nonZeroProjectionFactor(
    (fullPreview.width / Math.max(sourceSize.width, 1)) * scaleX,
  );
  const stepY = nonZeroProjectionFactor(
    (fullPreview.height / Math.max(sourceSize.height, 1)) * scaleY,
  );
  const signX = Math.sign(stepX) || 1;
  const signY = Math.sign(stepY) || 1;

  return {
    sourceToScreen: (sx, sy) => {
      const lx = sx * stepX;
      const ly = sy * stepY;
      return {
        x: (fullPreview.x + lx * cos - ly * sin) * safeZoom,
        y: (fullPreview.y + lx * sin + ly * cos) * safeZoom,
      };
    },
    screenDeltaToSourceDelta: (dxScreen, dyScreen) => {
      const dx = dxScreen / safeZoom;
      const dy = dyScreen / safeZoom;
      const rx = dx * cos + dy * sin;
      const ry = -dx * sin + dy * cos;
      return {
        x: rx / stepX,
        y: ry / stepY,
      };
    },
    unitX: { x: cos * signX, y: sin * signX },
    unitY: { x: -sin * signY, y: cos * signY },
  };
};
