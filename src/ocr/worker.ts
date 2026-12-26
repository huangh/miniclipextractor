import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { readText, type RunModel } from './pipeline';
import type { WorkerRequest, WorkerResponse } from './types';

// Threads need cross-origin isolation headers, which GitHub Pages can't send.
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };

const reply = (message: WorkerResponse) => self.postMessage(message);
const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

let models: { det: RunModel; rec: RunModel } | null = null;

async function download(url: string, onBytes: (n: number, total: number) => void) {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed (${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onBytes(received, total);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function load(detUrl: string, recUrl: string): Promise<void> {
  const parts = [0, 0];
  const track = (index: number) => (n: number, total: number) => {
    parts[index] = total ? Math.min(1, n / total) : 0;
    // The recognizer is about three times the size of the detector.
    reply({ kind: 'progress', fraction: parts[0] * 0.25 + parts[1] * 0.75 });
  };
  const files = await Promise.all([download(detUrl, track(0)), download(recUrl, track(1))]);
  const runners: RunModel[] = [];
  for (const file of files) {
    const session = await ort.InferenceSession.create(file, { executionProviders: ['wasm'] });
    runners.push(async (data, dims) => {
      const input = new ort.Tensor('float32', data, dims);
      const output = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]];
      return { data: output.data as Float32Array, dims: output.dims };
    });
  }
  models = { det: runners[0], rec: runners[1] };
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  if (data.kind === 'load') {
    try {
      await load(data.detUrl, data.recUrl);
      reply({ kind: 'ready' });
    } catch (error) {
      reply({ kind: 'load-failed', message: describe(error) });
    }
    return;
  }
  try {
    if (!models) throw new Error('The text reader is not loaded');
    const lines = await readText(data.image, models.det, models.rec, data.options);
    reply({ kind: 'lines', id: data.id, lines });
  } catch (error) {
    reply({ kind: 'read-failed', id: data.id, message: describe(error) });
  }
};
