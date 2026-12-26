export interface Point {
  x: number;
  y: number;
}

/** A line of text, with its corners in the pixels of the image that was read. */
export interface TextLine {
  text: string;
  confidence: number;
  box: [Point, Point, Point, Point];
}

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type WorkerRequest =
  | { kind: 'load'; detUrl: string; recUrl: string }
  | { kind: 'read'; id: number; image: Pixels };

export type WorkerResponse =
  | { kind: 'progress'; fraction: number }
  | { kind: 'ready' }
  | { kind: 'load-failed'; message: string }
  | { kind: 'lines'; id: number; lines: TextLine[] }
  | { kind: 'read-failed'; id: number; message: string };
