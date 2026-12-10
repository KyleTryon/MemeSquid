export interface Point {
  x: number;
  y: number;
}

export interface AxisAlignedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const elementCenter = (
  x: number,
  y: number,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
  rotation: number,
): Point => {
  const radians = (rotation * Math.PI) / 180;
  const localX = (width * scaleX) / 2;
  const localY = (height * scaleY) / 2;

  return {
    x: x + localX * Math.cos(radians) - localY * Math.sin(radians),
    y: y + localX * Math.sin(radians) + localY * Math.cos(radians),
  };
};

export const elementPositionForCenter = (
  center: Point,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
  rotation: number,
): Point => {
  const radians = (rotation * Math.PI) / 180;
  const localX = (width * scaleX) / 2;
  const localY = (height * scaleY) / 2;

  return {
    x: center.x - (localX * Math.cos(radians) - localY * Math.sin(radians)),
    y: center.y - (localX * Math.sin(radians) + localY * Math.cos(radians)),
  };
};

export const boundsCenter = (boxes: readonly AxisAlignedBox[]): Point | null => {
  if (boxes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
};

const scaleAround = (point: Point, origin: Point, scale: number): Point => ({
  x: origin.x + (point.x - origin.x) * scale,
  y: origin.y + (point.y - origin.y) * scale,
});

export interface ImageScaleBasis {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
}

export interface TextScaleBasis {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  fontSize: number;
  strokeWidth: number;
  hasWidth: boolean;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
}

export const scaleImageAround = (basis: ImageScaleBasis, origin: Point, scale: number) => {
  const center = elementCenter(
    basis.x,
    basis.y,
    basis.width,
    basis.height,
    basis.scaleX,
    basis.scaleY,
    basis.rotation,
  );
  const nextCenter = scaleAround(center, origin, scale);
  const scaleX = basis.scaleX * scale;
  const scaleY = basis.scaleY * scale;
  return {
    ...elementPositionForCenter(
      nextCenter,
      basis.width,
      basis.height,
      scaleX,
      scaleY,
      basis.rotation,
    ),
    scaleX,
    scaleY,
  };
};

export const scaleTextAround = (basis: TextScaleBasis, origin: Point, scale: number) => {
  const center = elementCenter(basis.x, basis.y, basis.width, basis.height, 1, 1, basis.rotation);
  const nextCenter = scaleAround(center, origin, scale);
  const width = basis.width * scale;
  const height = basis.height * scale;
  const position = elementPositionForCenter(nextCenter, width, height, 1, 1, basis.rotation);
  return {
    x: position.x,
    y: position.y,
    ...(basis.hasWidth ? { width } : {}),
    fontSize: Math.max(5, basis.fontSize * scale),
    strokeWidth: Math.max(0, basis.strokeWidth * scale),
    shadowBlur: basis.shadowBlur * scale,
    shadowOffsetX: basis.shadowOffsetX * scale,
    shadowOffsetY: basis.shadowOffsetY * scale,
  };
};
