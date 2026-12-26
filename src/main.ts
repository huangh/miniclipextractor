import { cameraAlreadyAllowed, CameraError, guideRegion, openCamera } from './camera';
import {
  newCapture,
  toOutputString,
  type Capture,
  type Evidence,
  type FilledSlot,
  type NumbersCapture,
  type TextCapture,
} from './capture';
import { extractConfigs } from './extract/configs';
import { parseNumber, rangeLabel } from './extract/numbers';
import { toSections } from './extract/sections';
import { Tracker } from './extract/tracker';
import type { Reading } from './extract/types';
import { TextReader } from './ocr/reader';
import type { ReadOptions, TextLine } from './ocr/types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const screens = ['start', 'scan', 'result'] as const;
const video = $<HTMLVideoElement>('video');
const guide = $('guide');
const status = $('status');
const typeSelect = $<HTMLSelectElement>('type');
const openButton = $<HTMLButtonElement>('open-camera');
const shutter = $<HTMLButtonElement>('shutter');

/** Fast enough to repeat while the camera is live. */
const LIVE: ReadOptions = { maxSide: 640, maxLines: 12 };
/** Finds small print; used once per text capture. */
const DETAILED: ReadOptions = { maxSide: 1280, maxLines: 80 };
/** A text capture uses the sharpest of this many frames. */
const FRAMES_PER_TEXT_CAPTURE = 6;

const reader = new TextReader();
const tracker = new Tracker();
const frame = document.createElement('canvas');
const frameContext = frame.getContext('2d', { willReadFrequently: true })!;

let capture: Capture = newCapture(extractConfigs[0]);
let stream: MediaStream | null = null;
/** Changes whenever scanning starts or stops, so a stale loop knows to quit. */
let scanId = 0;
/** Set by the capture button, and picked up by the loop between frames. */
let textCaptureRequested = false;
/** The clearest frame so far for each number in view. */
const bestFrames = new Map<string, { confidence: number; evidence: Evidence }>();
let imageUrls: string[] = [];

function show(screen: (typeof screens)[number]) {
  for (const id of screens) $(id).hidden = id !== screen;
  window.scrollTo(0, 0);
}

function showStartError(message: string) {
  $('start-error').textContent = message;
  $('start-error').hidden = !message;
}

const nextSlot = ({ config, slots }: NumbersCapture) => config.slots.find((slot) => !slots[slot.key]);

// --- Scanning ---------------------------------------------------------------

async function startScan() {
  showStartError('');
  openButton.disabled = true;
  capture = newCapture(
    extractConfigs.find((config) => config.id === typeSelect.value) ?? extractConfigs[0],
  );
  tracker.reset();
  bestFrames.clear();
  textCaptureRequested = false;
  guide.classList.remove('found');
  const id = ++scanId;
  show('scan');
  status.textContent = 'Starting camera…';
  renderScanPanel();
  try {
    const opened = await openCamera(video);
    if (id !== scanId) {
      opened.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = opened;
    const [track] = opened.getVideoTracks();
    track.addEventListener('ended', () => {
      if (id === scanId) backToStart('The camera stopped. Start it again to continue.');
    });
    setUpZoom(track);
    renderScanPanel();
    reader.onProgress = (fraction) => {
      if (id === scanId) {
        status.textContent = `Loading the text reader… ${Math.round(fraction * 100)}%`;
      }
    };
    status.textContent = 'Loading the text reader…';
    await reader.load();
    if (id === scanId) await scanLoop(id, capture);
  } catch (error) {
    console.error(error);
    if (id !== scanId) return;
    backToStart(
      error instanceof CameraError
        ? error.message
        : 'The text reader didn’t load or stopped working. Check your connection, then try again.',
    );
  } finally {
    openButton.disabled = false;
  }
}

function stopScan() {
  scanId++;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
}

function backToStart(message = '') {
  stopScan();
  show('start');
  showStartError(message);
}

function setUpZoom(track: MediaStreamTrack) {
  // Zoom isn't in TypeScript's DOM types, and only some cameras support it.
  const zoom = (track.getCapabilities?.() as { zoom?: { min: number; max: number } } | undefined)?.zoom;
  $('zoom-row').hidden = !zoom || zoom.max <= zoom.min;
  if (!zoom) return;
  const input = $<HTMLInputElement>('zoom');
  input.min = String(zoom.min);
  input.max = String(Math.min(zoom.max, zoom.min * 10));
  input.step = '0.1';
  input.value = String((track.getSettings() as { zoom?: number }).zoom ?? zoom.min);
  input.oninput = () => {
    track
      .applyConstraints({ advanced: [{ zoom: Number(input.value) } as MediaTrackConstraintSet] })
      .catch(console.warn);
  };
}

function grabFrame() {
  frame.width = video.videoWidth;
  frame.height = video.videoHeight;
  frameContext.drawImage(video, 0, 0);
}

function frameEvidence(): Promise<Evidence> {
  const takenAt = new Date();
  return new Promise((resolve, reject) => {
    frame.toBlob(
      (image) => (image ? resolve({ image, takenAt }) : reject(new Error('Screenshot failed'))),
      'image/jpeg',
      0.85,
    );
  });
}

/** Reads the text inside the guide, from a new frame. */
function readGuide(): Promise<TextLine[]> {
  grabFrame();
  const { x, y, width, height } = guideRegion(video, guide);
  return reader.read(frameContext.getImageData(x, y, width, height), LIVE);
}

const wholeFrame = () => frameContext.getImageData(0, 0, frame.width, frame.height);

async function scanLoop(id: number, current: Capture) {
  while (id === scanId) {
    if (document.hidden || !video.videoWidth) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    if (current.kind === 'text') await scanText(id, current);
    else await scanNumbers(id, current);
    // Let the page paint and handle taps between frames.
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

async function scanText(id: number, current: TextCapture) {
  if (textCaptureRequested) return captureText(id, current);
  grabFrame();
  const count = toSections(await reader.read(wholeFrame(), LIVE)).length;
  if (id !== scanId || textCaptureRequested) return;
  setStatus(count ? 'Text found. Hold steady and tap Capture.' : 'Point at some text');
}

/** Reads the sharpest of a few frames, and keeps that frame as the screenshot. */
async function captureText(id: number, current: TextCapture) {
  let best: { image: ImageData; sharpness: number } | null = null;
  for (let i = 0; i < FRAMES_PER_TEXT_CAPTURE; i++) {
    grabFrame();
    const image = wholeFrame();
    const score = sharpness(image);
    if (!best || score > best.sharpness) {
      best = { image, sharpness: score };
      current.evidence = await frameEvidence();
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (id !== scanId) return;
  }
  current.sections = toSections(await reader.read(best!.image, DETAILED));
  if (id === scanId) finish();
}

/** Mean brightness change between neighbouring pixels; motion blur lowers it. */
function sharpness({ data, width }: ImageData): number {
  let sum = 0;
  const below = width * 4;
  // Green stands in for brightness, and every third pixel is plenty.
  for (let i = 1; i + below < data.length; i += 12) {
    sum += Math.abs(data[i] - data[i + 4]) + Math.abs(data[i] - data[i + below]);
  }
  return sum / data.length;
}

async function scanNumbers(id: number, current: NumbersCapture) {
  const lines = await readGuide();
  if (id !== scanId) return;
  const readings = lines
    .map((line) => parseNumber(current.config, line.text, line.confidence))
    .filter((reading): reading is Reading => reading !== null);
  await keepBestFrames(readings);
  if (id !== scanId) return;

  const taken = Object.values(current.slots).flatMap((slot) => (slot?.value ? [slot.value] : []));
  const [accepted] = tracker.observe(readings, taken);
  const pending = readings.find((reading) => !taken.includes(reading.value));
  guide.classList.toggle('found', Boolean(pending));
  if (accepted) {
    fillNextSlot(current, {
      value: accepted,
      edited: false,
      evidence: bestFrames.get(accepted)?.evidence ?? null,
    });
  } else {
    showNumberStatus(current, pending?.value);
  }
}

async function keepBestFrames(readings: Reading[]) {
  let evidence: Evidence | null = null;
  for (const { value, confidence } of readings) {
    if (confidence <= (bestFrames.get(value)?.confidence ?? 0)) continue;
    evidence ??= await frameEvidence();
    bestFrames.set(value, { confidence, evidence });
  }
  // Drop frames for numbers that have left the view.
  const current = new Set([...tracker.values(), ...readings.map((r) => r.value)]);
  for (const value of bestFrames.keys()) if (!current.has(value)) bestFrames.delete(value);
}

function setStatus(text: string) {
  // Rewriting the same text would make screen readers repeat it.
  if (status.textContent !== text) status.textContent = text;
}

function showNumberStatus(current: NumbersCapture, reading?: string) {
  const slot = nextSlot(current);
  if (!slot) return;
  setStatus(
    reading
      ? `Reading ${reading}. Hold steady.`
      : `${current.config.hint}: ${slot.label.toLowerCase()}`,
  );
}

function fillNextSlot(current: NumbersCapture, filled: FilledSlot) {
  const slot = nextSlot(current);
  if (!slot) return;
  current.slots[slot.key] = filled;
  navigator.vibrate?.(80);
  renderScanPanel();
  if (nextSlot(current)) showNumberStatus(current);
  else finish();
}

function renderScanPanel() {
  const isText = capture.kind === 'text';
  $('scan').classList.toggle('text', isText);
  $('slots').hidden = isText;
  $('finish').hidden = isText;
  shutter.textContent = isText ? 'Capture' : 'Take photo, type number';
  shutter.classList.toggle('primary', isText);
  shutter.disabled = !stream || textCaptureRequested;
  if (capture.kind === 'numbers') renderSlots(capture);
}

function renderSlots(current: NumbersCapture) {
  const next = nextSlot(current);
  $('slots').replaceChildren(
    ...current.config.slots.map((slot) => {
      const filled = current.slots[slot.key];
      const item = document.createElement('li');
      item.classList.toggle('next', slot === next);
      if (filled) {
        const clear = document.createElement('button');
        clear.textContent = 'Redo';
        clear.setAttribute('aria-label', `Redo ${slot.label.toLowerCase()}`);
        clear.onclick = () => {
          current.slots[slot.key] = null;
          tracker.reset();
          renderSlots(current);
        };
        item.append(clear);
      }
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = slot.label;
      const number = document.createElement('span');
      number.className = 'number';
      number.textContent = filled ? filled.value || 'Photo' : '––––';
      item.append(label, number);
      return item;
    }),
  );
  $<HTMLButtonElement>('finish').disabled = current.config.slots.some(
    (slot) => !slot.optional && !current.slots[slot.key],
  );
}

// --- Result -----------------------------------------------------------------

function finish() {
  stopScan();
  capture.capturedAt = new Date();
  renderResult();
  show('result');
}

function renderResult() {
  imageUrls.forEach((url) => URL.revokeObjectURL(url));
  imageUrls = [];
  const current = capture;
  $('result-title').textContent = current.config.label;
  $('swap').hidden = current.kind === 'text' || current.config.slots.length !== 2;
  $('found').replaceChildren(
    ...(current.kind === 'text'
      ? [renderTextResult(current)]
      : current.config.slots.map(({ key, label }) => renderSlotResult(current, key, label))),
  );
  renderOutput();
}

function screenshot({ image }: Evidence, alt: string): HTMLImageElement {
  const url = URL.createObjectURL(image);
  imageUrls.push(url);
  const element = document.createElement('img');
  element.src = url;
  element.alt = alt;
  return element;
}

function saveButton(evidence: Evidence, name: () => string): HTMLButtonElement {
  const button = document.createElement('button');
  button.textContent = 'Save screenshot';
  button.onclick = () => saveScreenshot(evidence, name());
  return button;
}

function renderTextResult(current: TextCapture): HTMLElement {
  const result = document.createElement('section');
  result.className = 'text-result';
  if (current.evidence) {
    const shot = document.createElement('div');
    shot.className = 'shot-full';
    shot.append(screenshot(current.evidence, 'Screenshot the text was read from'));
    result.append(shot, saveButton(current.evidence, () => 'text'));
  }
  const label = document.createElement('label');
  label.htmlFor = 'sections';
  label.textContent = current.sections.length
    ? 'Text found, one section per line'
    : 'No text found. Type it here, one section per line, or try a new capture.';
  const input = document.createElement('textarea');
  input.id = 'sections';
  input.value = current.sections.join('\n');
  input.rows = Math.min(12, Math.max(3, current.sections.length + 1));
  input.oninput = () => {
    current.sections = input.value.split('\n').map((line) => line.trim()).filter(Boolean);
    renderOutput();
  };
  result.append(label, input);
  return result;
}

function renderSlotResult(current: NumbersCapture, key: string, labelText: string): HTMLElement {
  const row = document.createElement('section');
  row.className = 'car';
  const evidence = current.slots[key]?.evidence;
  const shot = document.createElement('div');
  shot.className = 'shot';
  if (evidence) {
    shot.append(screenshot(evidence, `Screenshot for ${labelText.toLowerCase()}`));
  } else {
    shot.classList.add('none', 'quiet');
    shot.textContent = 'No screenshot';
  }

  const label = document.createElement('label');
  label.textContent = labelText;
  label.htmlFor = `value-${key}`;
  const input = document.createElement('input');
  input.id = label.htmlFor;
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.placeholder = 'None';
  input.value = current.slots[key]?.value ?? '';
  const note = document.createElement('p');
  note.className = 'quiet';
  const renderNote = () => {
    const value = current.slots[key]?.value;
    note.textContent = value
      ? (rangeLabel(current.config, value) ?? 'Not a number this type recognizes. Check it.')
      : '';
  };
  input.oninput = () => {
    current.slots[key] = {
      evidence: current.slots[key]?.evidence ?? null,
      value: input.value.trim(),
      edited: true,
    };
    renderNote();
    renderOutput();
  };
  renderNote();
  row.append(shot, label, input, note);

  if (evidence) {
    row.append(saveButton(evidence, () => `${key}-${current.slots[key]?.value || 'unread'}`));
  }
  return row;
}

function renderOutput() {
  $('output').textContent = toOutputString(capture);
}

async function saveScreenshot({ image, takenAt }: Evidence, name: string) {
  const stamp = takenAt.toISOString().slice(0, 19).replace(/:/g, '');
  const file = new File([image], `${name}-${stamp}.jpg`, { type: 'image/jpeg' });
  // The share sheet is how a phone saves to its photo library.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch((error) => {
      if (error.name !== 'AbortError') console.warn(error);
    });
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

async function copyOutput() {
  const button = $('copy');
  try {
    await navigator.clipboard.writeText($('output').textContent ?? '');
    button.textContent = 'Copied';
  } catch {
    getSelection()?.selectAllChildren($('output'));
    button.textContent = 'Couldn’t copy. The text is selected.';
  }
  setTimeout(() => (button.textContent = 'Copy output'), 2000);
}

// --- Wiring -----------------------------------------------------------------

typeSelect.append(...extractConfigs.map((config) => new Option(config.label, config.id)));
openButton.onclick = startScan;
$('cancel').onclick = () => backToStart();
$('finish').onclick = finish;
shutter.onclick = async () => {
  const current = capture;
  if (current.kind === 'text') {
    textCaptureRequested = true;
    shutter.disabled = true;
    setStatus('Reading the text. Hold steady.');
    return;
  }
  const id = scanId;
  grabFrame();
  const evidence = await frameEvidence();
  if (id === scanId) fillNextSlot(current, { value: '', edited: true, evidence });
};
$('swap').onclick = () => {
  if (capture.kind !== 'numbers') return;
  const { config, slots } = capture;
  const [a, b] = config.slots;
  [slots[a.key], slots[b.key]] = [slots[b.key], slots[a.key]];
  renderResult();
};
$('copy').onclick = copyOutput;
$('again').onclick = startScan;

// Fetch the reader early, so it is often ready by the time the camera is.
reader.load().catch(console.warn);
cameraAlreadyAllowed().then((allowed) => {
  if (allowed) openButton.textContent = 'Scan';
});
