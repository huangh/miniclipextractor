// The OCR models come from a pinned npm package, so no binaries live in git.
import { copyFile, mkdir } from 'node:fs/promises';

const from = new URL('../node_modules/paddle-ocr-onnx-models/models/', import.meta.url);
const to = new URL('../public/models/', import.meta.url);

await mkdir(to, { recursive: true });
await copyFile(new URL('en_PP-OCRv3_det_infer.onnx', from), new URL('det.onnx', to));
await copyFile(new URL('en_PP-OCRv4_rec.onnx', from), new URL('rec.onnx', to));
