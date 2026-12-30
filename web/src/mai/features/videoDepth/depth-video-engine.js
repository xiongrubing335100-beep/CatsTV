/**
 * Depth Anything V2 Small worker.
 * onnxruntime-web 1.21.0, 518/14 preprocess, min-max + EMA gray output.
 */

import * as ort from 'onnxruntime-web';
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const SMOOTH_ALPHA = 0.25;
const BASE_SHORT = 518;
const PATCH = 14;
const MIN_SIDE = 56;
const DEPTH_OUTPUT_INVALID = 'DEPTH_OUTPUT_INVALID';

ort.env.wasm.wasmPaths = {
  mjs: new URL('../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs', import.meta.url).href,
  wasm: new URL('../../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm', import.meta.url).href,
};
ort.env.wasm.numThreads = self.crossOriginIsolated ? 4 : 1;
ort.env.logLevel = 'fatal';
const isOrtNoise = (args) =>
  args.some(
    (item) =>
      typeof item === 'string' &&
      /\[W:onnxruntime|\[E:onnxruntime|VerifyEachNodeIsAssignedToAnEP|onnxruntime:,/i.test(item),
  );
for (const method of ['error', 'warn', 'info', 'debug', 'log']) {
  const native = console[method].bind(console);
  console[method] = (...args) => {
    if (isOrtNoise(args)) return;
    native(...args);
  };
}

let sessionPromise = null;
let activeBackend = 'wasm';
let providedModel = null;

async function pickBackends() {
  const gpu = self.navigator?.gpu;
  if (!gpu) return ['wasm'];
  try {
    const adapter = await gpu.requestAdapter();
    return !adapter || !adapter.features?.has?.('shader-f16') ? ['wasm'] : ['webgpu', 'wasm'];
  } catch {
    return ['wasm'];
  }
}

async function createSession(backends) {
  const bytes = providedModel?.bytes;
  if (!bytes?.byteLength) throw Error('深度模型未加载，请重新转换');
  let lastErr = null;
  for (const backend of backends) {
    try {
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: [backend],
        graphOptimizationLevel: 'all',
        logSeverityLevel: 4,
        logVerbosityLevel: 0,
      });
      activeBackend = backend;
      return session;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || Error('深度模型初始化失败');
}

function ensureSession() {
  return (
    sessionPromise ||
    (sessionPromise = pickBackends()
      .then((backends) => createSession(backends))
      .catch((err) => {
        sessionPromise = null;
        throw err;
      }))
  );
}

function fallbackToWasm() {
  if (activeBackend === 'wasm') return null;
  sessionPromise = createSession(['wasm']).catch((err) => {
    sessionPromise = null;
    throw err;
  });
  return sessionPromise;
}

let forceSquare = false;
let procCanvas = null;
let procCtx = null;

function computeModelDims(width, height) {
  if (forceSquare) return { mw: BASE_SHORT, mh: BASE_SHORT };
  const scale = BASE_SHORT / Math.max(width, height);
  return {
    mw: Math.max(MIN_SIDE, Math.round((width * scale) / PATCH) * PATCH),
    mh: Math.max(MIN_SIDE, Math.round((height * scale) / PATCH) * PATCH),
  };
}

let srcCanvas = null;
let srcCtx = null;

function drawSource(source, w, h) {
  if (source && source.data && source.width) {
    if (!srcCanvas || srcCanvas.width !== source.width || srcCanvas.height !== source.height) {
      srcCanvas = new OffscreenCanvas(source.width, source.height);
      srcCtx = srcCanvas.getContext('2d');
    }
    const pixels = source.data instanceof Uint8ClampedArray ? source.data : new Uint8ClampedArray(source.data);
    srcCtx.putImageData(new ImageData(pixels, source.width, source.height), 0, 0);
    procCtx.drawImage(srcCanvas, 0, 0, w, h);
    return;
  }
  procCtx.drawImage(source, 0, 0, w, h);
}

function toInputTensor(bitmap, w, h) {
  if (!procCanvas || procCanvas.width !== w || procCanvas.height !== h) {
    procCanvas = new OffscreenCanvas(w, h);
    procCtx = procCanvas.getContext('2d', { willReadFrequently: true });
  }
  drawSource(bitmap, w, h);
  const { data } = procCtx.getImageData(0, 0, w, h);
  const n = w * h;
  const f32 = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    f32[i] = (data[i * 4] / 255 - MEAN[0]) / STD[0];
    f32[n + i] = (data[i * 4 + 1] / 255 - MEAN[1]) / STD[1];
    f32[2 * n + i] = (data[i * 4 + 2] / 255 - MEAN[2]) / STD[2];
  }
  return new ort.Tensor('float32', f32, [1, 3, h, w]);
}

const jobState = { invert: false, smooth: true, emaLo: null, emaHi: null };

function scanDepthStats(data) {
  let lo = Infinity;
  let hi = -Infinity;
  let nonFinite = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!Number.isFinite(v)) {
      nonFinite++;
      continue;
    }
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { lo, hi, nonFinite };
}

function depthToGrayRGBA(data, width, height, stats) {
  let lo = stats.lo;
  let hi = stats.hi;
  if (!Number.isFinite(lo)) lo = 0;
  if (!Number.isFinite(hi)) hi = lo;
  if (jobState.smooth && jobState.emaLo !== null) {
    lo = jobState.emaLo + (lo - jobState.emaLo) * SMOOTH_ALPHA;
    hi = jobState.emaHi + (hi - jobState.emaHi) * SMOOTH_ALPHA;
  }
  jobState.emaLo = lo;
  jobState.emaHi = hi;
  const range = Math.max(hi - lo, 1e-6);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    let t = Number.isFinite(data[i]) ? (data[i] - lo) / range : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const g = Math.round((jobState.invert ? 1 - t : t) * 255);
    const p = i * 4;
    rgba[p] = g;
    rgba[p + 1] = g;
    rgba[p + 2] = g;
    rgba[p + 3] = 255;
  }
  return rgba;
}

async function runOnce(session, bitmap, w, h) {
  const tensor = toInputTensor(bitmap, w, h);
  const feeds = { [session.inputNames[0]]: tensor };
  const out = (await session.run(feeds))[session.outputNames[0]];
  const dims = out.dims;
  const oh = dims[dims.length - 2];
  const ow = dims[dims.length - 1];
  const stats = scanDepthStats(out.data);
  const degenerate =
    !Number.isFinite(stats.lo) || !Number.isFinite(stats.hi) || stats.hi - stats.lo < 1e-6;
  if (stats.nonFinite > 0 || degenerate) {
    const detail = `backend=${activeBackend} lo=${stats.lo} hi=${stats.hi} nonFinite=${stats.nonFinite}/${out.data.length}`;
    if (activeBackend === 'webgpu') {
      out.dispose?.();
      const err = Error(`深度推理输出无效（${detail}）`);
      err.code = DEPTH_OUTPUT_INVALID;
      throw err;
    }
    if (stats.nonFinite > 0) {
      out.dispose?.();
      throw Error('深度推理结果无效（输出含非数值），请重试或更换图片');
    }
  }
  const rgba = depthToGrayRGBA(out.data, ow, oh, stats);
  out.dispose?.();
  return { rgba, width: ow, height: oh };
}

function sourceSize(source) {
  return { width: source.width, height: source.height };
}

async function inferFrame(bitmap) {
  const session = await ensureSession();
  const size = sourceSize(bitmap);
  const { mw, mh } = computeModelDims(size.width, size.height);
  try {
    return await runOnce(session, bitmap, mw, mh);
  } catch (err) {
    if (err?.code === DEPTH_OUTPUT_INVALID && (await fallbackToWasm())) {
      forceSquare = false;
      return inferFrame(bitmap);
    }
    if (!forceSquare && (mw !== BASE_SHORT || mh !== BASE_SHORT)) {
      forceSquare = true;
      return inferFrame(bitmap);
    }
    if (await fallbackToWasm()) {
      forceSquare = false;
      return inferFrame(bitmap);
    }
    throw err;
  }
}

self.onmessage = async (e) => {
  const { type, id, bitmap, image, options, modelBytes, preferredBackend } = e.data;
  try {
    if (type === 'begin') {
      jobState.invert = !!options?.invert;
      jobState.smooth = options?.smooth !== false;
      jobState.emaLo = null;
      jobState.emaHi = null;
      if (modelBytes && !sessionPromise) {
        providedModel = {
          bytes: modelBytes instanceof Uint8Array ? modelBytes : new Uint8Array(modelBytes),
        };
      }
      await ensureSession();
      self.postMessage({ type: 'begin_done', id, backend: activeBackend });
      return;
    }
    if (type === 'frame') {
      try {
        const source = image || bitmap;
        const { rgba, width, height } = await inferFrame(source);
        self.postMessage({ type: 'frame_done', id, rgba, width, height }, [rgba.buffer]);
      } finally {
        bitmap?.close?.();
      }
      return;
    }
    if (type === 'end') {
      procCanvas = null;
      procCtx = null;
      srcCanvas = null;
      srcCtx = null;
      self.postMessage({ type: 'end_done', id });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id, message: err?.message ?? String(err) });
  }
};
