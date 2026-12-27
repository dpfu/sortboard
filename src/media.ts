import { normalizeImageAspectRatio } from './cardLayout';
import { detectMediaKind } from './utils';
import type { CardData } from './types';

export interface VideoBlobMetadata {
  aspectRatio?: number;
  durationSec?: number;
  posterBlob?: Blob;
}

const IMAGE_METADATA_TIMEOUT_MS = 2000;
const POSTER_MAX_DIMENSION = 720;

export function normalizeDurationSec(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value * 100) / 100;
}

export function formatDurationLabel(durationSec: number | undefined) {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec < 0) return '';
  const rounded = Math.max(0, Math.round(durationSec));
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export async function readImageAspectRatioFromBlob(blob: Blob): Promise<number | undefined> {
  if (typeof createImageBitmap === 'function') {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ratio = await Promise.race([
        createImageBitmap(blob).then(bitmap => {
          try { return normalizeImageAspectRatio(bitmap.width / bitmap.height); }
          finally { bitmap.close?.(); }
        }),
        new Promise<undefined>(resolve => {
          timer = setTimeout(() => resolve(undefined), IMAGE_METADATA_TIMEOUT_MS);
        }),
      ]);
      if (ratio !== undefined) return ratio;
    } catch { /* Try the HTML image decoder below. */ }
    finally { clearTimeout(timer); }
  }

  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return undefined;
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await decodeImage(url);
    return img && normalizeImageAspectRatio(img.naturalWidth / img.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decodeImage(src: string) {
  const img = new Image();
  img.src = src;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      img.decode().then(() => img),
      new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), IMAGE_METADATA_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

function createPosterBlobFromVideo(video: HTMLVideoElement) {
  if (typeof document === 'undefined') return Promise.resolve<Blob | undefined>(undefined);
  if (!video.videoWidth || !video.videoHeight) return Promise.resolve<Blob | undefined>(undefined);

  const scale = Math.min(1, POSTER_MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return Promise.resolve<Blob | undefined>(undefined);

  try {
    context.drawImage(video, 0, 0, width, height);
  } catch {
    return Promise.resolve<Blob | undefined>(undefined);
  }

  return new Promise<Blob | undefined>((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(undefined);
      return;
    }
    canvas.toBlob((blob) => resolve(blob || undefined), 'image/jpeg', 0.86);
  });
}

export async function readVideoMetadataFromBlob(blob: Blob): Promise<VideoBlobMetadata> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return {};
  }

  const url = URL.createObjectURL(blob);
  try {
    return await readVideoFrame(url, true);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function readVideoFrame(src: string, capturePoster: boolean): Promise<VideoBlobMetadata> {
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;

  return new Promise(resolve => {
    let frame: VideoBlobMetadata = {};
    const finish = (result: VideoBlobMetadata) => {
      clearTimeout(timer);
      video.onerror = video.onloadeddata = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      resolve(result);
    };
    // A timeout during optional poster generation must not discard a decoded frame.
    const timer = setTimeout(() => finish(frame), 5000);
    video.onerror = () => finish({});
    video.onloadeddata = async () => {
      frame = {
        aspectRatio: normalizeImageAspectRatio(video.videoWidth / video.videoHeight),
        durationSec: normalizeDurationSec(video.duration),
      };
      if (capturePoster && frame.aspectRatio) {
        frame.posterBlob = await createPosterBlobFromVideo(video).catch(() => undefined);
      }
      if (video.onloadeddata) finish(frame);
    };
    video.src = src;
  });
}

type MediaInspection =
  | { file: File; kind: null; error: string }
  | ({ file: File; kind: 'image' | 'video' } & VideoBlobMetadata);

export async function inspectMediaFile(file: File): Promise<MediaInspection> {
  const kind = detectMediaKind(file);
  if (!kind) return { file, kind: null, error: 'Only images and videos can be added here.' };
  if (!file.size) return { file, kind: null, error: 'This file is empty. Choose a saved copy.' };
  const metadata: VideoBlobMetadata = kind === 'video'
    ? await readVideoMetadataFromBlob(file).catch(() => ({}))
    : { aspectRatio: await readImageAspectRatioFromBlob(file).catch(() => undefined) };
  if (!metadata.aspectRatio) {
    const error = kind === 'image'
      ? 'This browser could not open the image. Try a PNG or JPEG copy.'
      : 'This browser could not play the video. Try a copy in another format.';
    return { file, kind: null, error };
  }
  return { file, kind, ...metadata };
}

export async function unreadableMedia(cards: CardData[]) {
  const failed: string[] = [];
  // Limit simultaneous decoders for large image studies and video collections.
  for (let i = 0; i < cards.length; i += 6) {
    const batch = cards.slice(i, i + 6);
    const readable = await Promise.all(batch.map(async card => {
      if (card.kind === 'text') return true;
      if (!card.src) return false;
      if (card.kind === 'image') return !!(await decodeImage(card.src));
      return readVideoFrame(card.src, false).then(frame => !!frame.aspectRatio, () => false);
    }));
    batch.forEach((card, index) => {
      if (!readable[index]) failed.push(card.meta.originalFileName || card.meta.name);
    });
  }
  return failed;
}
