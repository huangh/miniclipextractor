import type { ReadOptions, TextLine, WorkerRequest, WorkerResponse } from './types';

/** Reads text on the device, in a worker so the camera preview stays smooth. */
export class TextReader {
  private worker: Worker | null = null;
  private loading: Promise<void> | null = null;
  private nextId = 0;
  private pending = new Map<
    number,
    { resolve: (lines: TextLine[]) => void; reject: (error: Error) => void }
  >();

  onProgress: (fraction: number) => void = () => {};

  /** Safe to call again: a finished load is reused and a failed one is retried. */
  load(): Promise<void> {
    this.loading ??= this.start().catch((error) => {
      this.worker?.terminate();
      this.worker = null;
      this.loading = null;
      throw error;
    });
    return this.loading;
  }

  private start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onerror = (event) => {
        const error = new Error(event.message || 'The text reader stopped');
        reject(error);
        for (const request of this.pending.values()) request.reject(error);
        this.pending.clear();
      };
      worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
        switch (data.kind) {
          case 'progress':
            this.onProgress(data.fraction);
            break;
          case 'ready':
            resolve();
            break;
          case 'load-failed':
            reject(new Error(data.message));
            break;
          case 'lines':
            this.pending.get(data.id)?.resolve(data.lines);
            this.pending.delete(data.id);
            break;
          case 'read-failed':
            this.pending.get(data.id)?.reject(new Error(data.message));
            this.pending.delete(data.id);
            break;
        }
      };
      const model = (name: string) => new URL(`models/${name}`, document.baseURI).href;
      this.send({ kind: 'load', detUrl: model('det.onnx'), recUrl: model('rec.onnx') });
    });
  }

  read(image: ImageData, options: ReadOptions): Promise<TextLine[]> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const { data, width, height } = image;
      this.send({ kind: 'read', id, image: { data, width, height }, options }, [data.buffer]);
    });
  }

  private send(message: WorkerRequest, transfer: Transferable[] = []) {
    this.worker?.postMessage(message, transfer);
  }
}
