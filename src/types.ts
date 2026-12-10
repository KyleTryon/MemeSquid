export interface TextElement {
  id: string;
  panelId?: string;
  type: 'text';
  groupId?: string;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  fontFamily: string;
  fontWeight: 'normal' | 'bold';
  allCaps: boolean;
  align: string;
  width?: number;
  rotation?: number;
  opacity?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  shadowOpacity?: number;
  zIndex?: number;
}

export type CanvasFill = { type: 'transparent' } | { type: 'solid'; color: string };

export interface ComicLayout {
  panelWidth: number;
  panelHeight: number;
  gutter: number;
  rows: string[][];
}

export interface CanvasState {
  comic?: ComicLayout;
  width: number;
  height: number;
  fill: CanvasFill;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BaseImageElement {
  id: string;
  panelId?: string;
  image: HTMLImageElement | HTMLCanvasElement;
  x: number;
  y: number;
  width: number;
  height: number;
  crop: CropRect;
  scaleX?: number;
  scaleY?: number;
  bgRemoved?: boolean;
  originalSrc?: string;
}

export interface ImageElement extends BaseImageElement {
  type: 'image';
  groupId?: string;
  rotation?: number;
  opacity?: number;
  zIndex?: number;
}

export interface LineElement {
  id: string;
  panelId?: string;
  type: 'line';
  points: number[];
  color: string;
  strokeWidth: number;
  opacity?: number;
  smoothing: number;
  zIndex?: number;
}
