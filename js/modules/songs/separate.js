/* =====================================================================
   separate.js — the app's side of stem separation
   ---------------------------------------------------------------------
   Starts the worker (separate.worker.js), passes progress on, and hands
   back the four stems. cancel() stops it at once (the worker is simply
   shut down; nothing is saved).
   ===================================================================== */

// Where the Demucs model is downloaded from the first time (Hugging Face).
// If that copy ever disappears, this is the one line to change.
export const MODEL_URL = 'https://huggingface.co/timcsy/demucs-web-onnx/resolve/main/htdemucs_embedded.onnx';
export const MODEL_MB = 181;

export const STEMS = ['drums', 'bass', 'vocals', 'other'];
export const STEM_NAMES = { drums: 'Drums', bass: 'Bass', vocals: 'Vocals', other: 'Guitars & other', song: 'Full song' };

/** Is the model already downloaded? */
export async function modelReady(url = MODEL_URL) {
  try { return !!(await (await caches.open('toolkit-models')).match(url)); } catch { return false; }
}

export async function hasWebGPU() {
  try { return !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch { return false; }
}

/**
 * channels: [Float32Array L, R] at 44.1 kHz.
 * onProgress({ phase, done, total, backend }) — phase: download | model-cached | loading | separate
 * Returns { promise, cancel }. The promise resolves to { stems, backend, seconds }.
 */
export function separate(channels, { onProgress, gpu = true, modelUrl = MODEL_URL } = {}) {
  const worker = new Worker(new URL('./separate.worker.js', import.meta.url), { type: 'module' });
  let reject;
  const promise = new Promise((ok, fail) => {
    reject = fail;
    worker.onmessage = e => {
      const m = e.data;
      if (m.type === 'progress') onProgress?.(m);
      else if (m.type === 'result') { worker.terminate(); ok(m); }
      else if (m.type === 'error') { worker.terminate(); fail(new Error(m.message)); }
    };
    worker.onerror = e => { worker.terminate(); fail(new Error(e.message || 'The separation stopped unexpectedly.')); };
  });
  // Copies, so the song stays playable here while the worker works.
  const left = new Float32Array(channels[0]), right = new Float32Array(channels[1]);
  worker.postMessage({ cmd: 'separate', left, right, modelUrl, gpu }, [left.buffer, right.buffer]);
  return {
    promise,
    cancel() { worker.terminate(); reject(new Error('cancelled')); }
  };
}
