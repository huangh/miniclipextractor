import { cameraAlreadyAllowed, CameraError, guideRegion, openCamera } from './camera';
import { newCapture, toOutputString, type Capture, type Evidence, type FilledSlot } from './capture';
import { extractTypes } from './extract';
import { Tracker } from './extract/tracker';
import type { Reading } from './extract/types';
import { TextReader } from './ocr/reader';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const screens = ['start', 'scan', 'result'] as const;
const video = $<HTMLVideoElement>('video');
const guide = $('guide');
const status = $('status');
const typeSelect = $<HTMLSelectElement>('type');
const openButton = $<HTMLButtonElement>('open-camera');
const shutter = $<HTMLButtonElement>('shutter');

const reader = new TextReader();
const tracker = new Tracker();
const frame = document.createElement('canvas');
const frameContext = frame.getContext('2d', { willReadFrequently: true })!;

let capture: Capture = newCapture(extractTypes[0]);
let stream: MediaStream | null = null;
/** Changes whenever scanning starts or stops, so a stale loop knows to quit. */
let scanId = 0;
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

const nextSlot = () => capture.type.slots.find((slot) => !capture.slots[slot.key]);
const takenValues = () =>
  Object.values(capture.slots).flatMap((slot) => (slot?.value ? [slot.value] : []));

// --- Scanning ---------------------------------------------------------------

async function startScan() {
  showStartError('');
  openButton.disabled = true;
  capture = newCapture(extractTypes.find((t) => t.id === typeSelect.value) ?? extractTypes[0]);
  tracker.reset();
  bestFrames.clear();
  const id = ++scanId;
  show('scan');
  status.textContent = 'Starting camera…';
  renderSlots();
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
    renderSlots();
    reader.onProgress = (fraction) => {
      if (id === scanId) {
        status.textContent = `Loading the number reader… ${Math.round(fraction * 100)}%`;
      }
    };
    status.textContent = 'Loading the number reader…';
    await reader.load();
    if (id === scanId) await scanLoop(id);
  } catch (error) {
    console.error(error);
    if (id !== scanId) return;
    backToStart(
      error instanceof CameraError
        ? error.message
        : 'The number reader didn’t load or stopped working. Check your connection, then try again.',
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

async function scanLoop(id: number) {
  while (id === scanId) {
    if (document.hidden || !video.videoWidth) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    grabFrame();
    const { x, y, width, height } = guideRegion(video, guide);
    const lines = await reader.read(frameContext.getImageData(x, y, width, height));
    if (id !== scanId) return;

    const readings = lines
      .map((line) => capture.type.parse(line.text, line.confidence))
      .filter((reading): reading is Reading => reading !== null);
    await keepBestFrames(readings);
    if (id !== scanId) return;

    const taken = takenValues();
    const [accepted] = tracker.observe(readings, taken);
    const pending = readings.find((reading) => !taken.includes(reading.value));
    guide.classList.toggle('found', Boolean(pending));
    if (accepted) {
      fillNextSlot({
        value: accepted,
        edited: false,
        evidence: bestFrames.get(accepted)?.evidence ?? null,
      });
    } else {
      showScanStatus(pending?.value);
    }
    // Let the page paint and handle taps between frames.
    await new Promise((resolve) => requestAnimationFrame(resolve));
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

function showScanStatus(reading?: string) {
  const slot = nextSlot();
  if (!slot) return;
  const text = reading
    ? `Reading ${reading}. Hold steady.`
    : `${capture.type.hint}: ${slot.label.toLowerCase()}`;
  // Rewriting the same text would make screen readers repeat it.
  if (status.textContent !== text) status.textContent = text;
}

function fillNextSlot(filled: FilledSlot) {
  const slot = nextSlot();
  if (!slot) return;
  capture.slots[slot.key] = filled;
  navigator.vibrate?.(80);
  renderSlots();
  if (nextSlot()) showScanStatus();
  else finish();
}

function renderSlots() {
  const next = nextSlot();
  $('slots').replaceChildren(
    ...capture.type.slots.map((slot) => {
      const filled = capture.slots[slot.key];
      const item = document.createElement('li');
      item.classList.toggle('next', slot === next);
      if (filled) {
        const clear = document.createElement('button');
        clear.textContent = 'Redo';
        clear.setAttribute('aria-label', `Redo ${slot.label.toLowerCase()}`);
        clear.onclick = () => {
          capture.slots[slot.key] = null;
          tracker.reset();
          renderSlots();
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
  shutter.disabled = !stream;
  $<HTMLButtonElement>('finish').disabled = capture.type.slots.some(
    (slot) => !slot.optional && !capture.slots[slot.key],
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
  $('result-title').textContent = capture.type.label;
  $('swap').hidden = capture.type.slots.length !== 2;
  $('cars').replaceChildren(...capture.type.slots.map(({ key, label }) => renderSlotResult(key, label)));
  renderOutput();
}

function renderSlotResult(key: string, labelText: string): HTMLElement {
  const row = document.createElement('section');
  row.className = 'car';
  const evidence = capture.slots[key]?.evidence;
  const shot = document.createElement('div');
  shot.className = 'shot';
  if (evidence) {
    const url = URL.createObjectURL(evidence.image);
    imageUrls.push(url);
    const image = document.createElement('img');
    image.src = url;
    image.alt = `Screenshot for ${labelText.toLowerCase()}`;
    shot.append(image);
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
  input.value = capture.slots[key]?.value ?? '';
  const note = document.createElement('p');
  note.className = 'quiet';
  const renderNote = () => {
    const value = capture.slots[key]?.value;
    note.textContent = value
      ? (capture.type.describe(value) ?? 'Not a number this type recognizes. Check it.')
      : '';
  };
  input.oninput = () => {
    capture.slots[key] = {
      evidence: capture.slots[key]?.evidence ?? null,
      value: input.value.trim(),
      edited: true,
    };
    renderNote();
    renderOutput();
  };
  renderNote();
  row.append(shot, label, input, note);

  if (evidence) {
    const save = document.createElement('button');
    save.textContent = 'Save screenshot';
    save.onclick = () => saveScreenshot(evidence, `${key}-${capture.slots[key]?.value || 'unread'}`);
    row.append(save);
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

typeSelect.append(...extractTypes.map((type) => new Option(type.label, type.id)));
openButton.onclick = startScan;
$('cancel').onclick = () => backToStart();
$('finish').onclick = finish;
shutter.onclick = async () => {
  const id = scanId;
  grabFrame();
  const evidence = await frameEvidence();
  if (id === scanId) fillNextSlot({ value: '', edited: true, evidence });
};
$('swap').onclick = () => {
  const [a, b] = capture.type.slots;
  [capture.slots[a.key], capture.slots[b.key]] = [capture.slots[b.key], capture.slots[a.key]];
  renderResult();
};
$('copy').onclick = copyOutput;
$('again').onclick = startScan;

// Fetch the reader early, so it is often ready by the time the camera is.
reader.load().catch(console.warn);
cameraAlreadyAllowed().then((allowed) => {
  if (allowed) openButton.textContent = 'Scan';
});
