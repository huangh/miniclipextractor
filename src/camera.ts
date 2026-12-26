export class CameraError extends Error {}

export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError('This browser can’t open the camera here. Use a secure (https) address.');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError') {
      throw new CameraError(
        'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.',
      );
    }
    if (name === 'NotFoundError') throw new CameraError('No camera was found on this device.');
    if (name === 'NotReadableError') {
      throw new CameraError('The camera is in use by another app. Close it, then try again.');
    }
    throw new CameraError('The camera didn’t start. Try again.');
  }
  video.srcObject = stream;
  await video.play();
  return stream;
}

export async function cameraAlreadyAllowed(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: 'camera' as PermissionName });
    return status.state === 'granted';
  } catch {
    return false; // Some browsers don't report camera permission.
  }
}

/** The part of the video frame that shows through `guide`, in video pixels. */
export function guideRegion(video: HTMLVideoElement, guide: HTMLElement) {
  const view = video.getBoundingClientRect();
  const box = guide.getBoundingClientRect();
  // The video is shown with object-fit: cover, so it is scaled up and centered.
  const scale = Math.max(view.width / video.videoWidth, view.height / video.videoHeight);
  const left = (video.videoWidth - view.width / scale) / 2;
  const top = (video.videoHeight - view.height / scale) / 2;
  const x = Math.max(0, Math.round(left + (box.left - view.left) / scale));
  const y = Math.max(0, Math.round(top + (box.top - view.top) / scale));
  return {
    x,
    y,
    width: Math.max(1, Math.min(video.videoWidth - x, Math.round(box.width / scale))),
    height: Math.max(1, Math.min(video.videoHeight - y, Math.round(box.height / scale))),
  };
}
