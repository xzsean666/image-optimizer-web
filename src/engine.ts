import initWasm, {
  computeSha256Hex,
  detectFormat,
  encodeAvifCandidate,
  finalizeAvifResult,
  initSync,
  inspectBytes,
  inspectPixels,
  optimizeBytes,
  optimizeRawPixels,
  prepareForAvif,
  resizeRgba,
  scoreQuality,
  version,
  type InitInput,
} from "../wasm/imgopt_wasm.js";
import { decodeAvifWithBrowser, isBrowserAvifDecodeAvailable } from "./codec-avif.js";
import type {
  AvifDecoderFn,
  DecodedRgba,
  ImageFormat,
  InspectReport,
  OptimizationPreset,
  OptimizeOptions,
  OptimizeResult,
  PixelBuffer,
  QualityScore,
  ResizeMode,
  ResourceLimits,
} from "./types.js";

let initialized = false;
let initPromise: Promise<void> | null = null;

declare const __dirname: string | undefined;

function isNodeRuntime(): boolean {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return typeof proc?.versions?.node === "string";
}

function defaultWasmFileUrl(): URL | null {
  if (typeof import.meta !== "undefined" && typeof import.meta.url === "string" && import.meta.url) {
    return new URL("../wasm/imgopt_wasm_bg.wasm", import.meta.url);
  }
  return null;
}

async function readLocalWasmFile(target: URL | string): Promise<Uint8Array> {
  const fsMod = "node:" + "fs";
  const urlMod = "node:" + "url";
  const fs = (await import(/* @vite-ignore */ fsMod)) as {
    readFileSync: (p: string) => Uint8Array;
  };
  const { fileURLToPath } = (await import(/* @vite-ignore */ urlMod)) as {
    fileURLToPath: (u: URL | string) => string;
  };
  const filePath =
    target instanceof URL || target.startsWith("file://") ? fileURLToPath(target) : target;
  return fs.readFileSync(filePath);
}

async function resolveDefaultWasmInput(): Promise<InitInput> {
  const defaultUrl = defaultWasmFileUrl();
  if (isNodeRuntime()) {
    if (defaultUrl && defaultUrl.protocol === "file:") {
      return readLocalWasmFile(defaultUrl);
    }
    if (typeof __dirname === "string") {
      const pathMod = "node:" + "path";
      const path = (await import(/* @vite-ignore */ pathMod)) as {
        resolve: (...parts: string[]) => string;
      };
      return readLocalWasmFile(path.resolve(__dirname, "../wasm/imgopt_wasm_bg.wasm"));
    }
  }
  if (defaultUrl) {
    return defaultUrl;
  }
  return "../wasm/imgopt_wasm_bg.wasm";
}

export async function ensureWasmInitialized(
  wasmSource?: InitInput | Uint8Array | ArrayBuffer | string | URL
): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    let source: InitInput = wasmSource ?? (await resolveDefaultWasmInput());
    if (
      isNodeRuntime() &&
      ((source instanceof URL && source.protocol === "file:") ||
        (typeof source === "string" && source.startsWith("file://")))
    ) {
      source = await readLocalWasmFile(source);
    }

    if (source instanceof Uint8Array || source instanceof ArrayBuffer || source instanceof WebAssembly.Module) {
      initSync({ module: source });
    } else {
      await initWasm({ module_or_path: source });
    }
    initialized = true;
  })();

  try {
    await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export function getEngineVersion(): string {
  return version();
}

export function computeSha256Core(bytes: Uint8Array): string {
  return computeSha256Hex(bytes);
}

export function detectFormatCore(bytes: Uint8Array): ImageFormat {
  return detectFormat(bytes) as ImageFormat;
}

export async function inspectCore(
  bytes: Uint8Array,
  limits?: ResourceLimits,
  avifDecoder?: AvifDecoderFn
): Promise<InspectReport> {
  const fmt = detectFormat(bytes) as ImageFormat;
  if (fmt === "avif") {
    const decoder = avifDecoder ?? (isBrowserAvifDecodeAvailable() ? decodeAvifWithBrowser : null);
    if (!decoder) {
      throw new Error(
        "AVIF inspection requires browser createImageBitmap or a custom avifDecoder"
      );
    }
    const decoded = await decoder(bytes);
    return JSON.parse(
      inspectPixels(bytes, decoded.width, decoded.height, decoded.rgba)
    ) as InspectReport;
  }
  const limitsJson = limits ? JSON.stringify(limits) : undefined;
  return JSON.parse(inspectBytes(bytes, limitsJson)) as InspectReport;
}

export function resizeRgbaCore(
  rgba: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  targetWidth?: number,
  targetHeight?: number,
  mode: ResizeMode = "scale_down"
): DecodedRgba {
  const out = resizeRgba(rgba, srcWidth, srcHeight, targetWidth ?? null, targetHeight ?? null, mode);
  try {
    return {
      width: out.width,
      height: out.height,
      rgba: out.pixels,
    };
  } finally {
    out.free();
  }
}

export function computeQualityCore(orig: PixelBuffer, cand: PixelBuffer): QualityScore {
  if (orig.width !== cand.width || orig.height !== cand.height) {
    throw new Error(
      `dimension mismatch: ${orig.width}x${orig.height} vs ${cand.width}x${cand.height}`
    );
  }
  return JSON.parse(
    scoreQuality(
      orig.pixels,
      cand.pixels,
      orig.width,
      orig.height,
      orig.channels,
      cand.channels
    )
  ) as QualityScore;
}

function defaultQualityTargetForPreset(preset: OptimizationPreset): number {
  switch (preset) {
    case "maximum":
      return 0.97;
    case "aggressive":
      return 0.85;
    case "balanced":
    default:
      return 0.92;
  }
}

function defaultEffortForPreset(preset: OptimizationPreset): number {
  switch (preset) {
    case "maximum":
      return 6;
    case "aggressive":
      return 3;
    case "balanced":
    default:
      return 4;
  }
}

function avifQualityBounds(preset: OptimizationPreset): [number, number] {
  switch (preset) {
    case "maximum":
      return [70, 98];
    case "aggressive":
      return [35, 90];
    case "balanced":
    default:
      return [50, 95];
  }
}

function attachBlobHelper(raw: Omit<OptimizeResult, "blob">): OptimizeResult {
  return {
    ...raw,
    blob() {
      const copy = new Uint8Array(raw.bytes.byteLength);
      copy.set(raw.bytes);
      return new Blob([copy], { type: raw.mimeType });
    },
  };
}

function parseWasmOptimizeOutput(out: ReturnType<typeof optimizeBytes>): OptimizeResult {
  try {
    const bytes = out.bytes;
    const meta = JSON.parse(out.metaJson) as Omit<OptimizeResult, "bytes" | "blob">;
    return attachBlobHelper({ ...meta, bytes });
  } finally {
    out.free();
  }
}

function serializeConfig(options?: OptimizeOptions): string | undefined {
  if (!options) return undefined;
  const { signal: _signal, ...serializable } = options;
  return JSON.stringify(serializable);
}

interface PreparedMeta {
  width: number;
  height: number;
  channels: number;
  pixelFormat: string;
  sourceSha256: string;
  originalSize: number;
  profile: OptimizeResult["profile"];
  transformChangedPixels: boolean;
  sourceSatisfiesMetadataPolicy: boolean;
}

interface AvifCandidateWinner {
  bytes: Uint8Array;
  qualityScore: number | null;
  psnrScore: number | null;
}

async function searchAvifCandidate(
  sourceBytes: Uint8Array,
  prepPixels: Uint8Array,
  prepMeta: PreparedMeta,
  options: OptimizeOptions,
  avifDecoder: AvifDecoderFn | null
): Promise<AvifCandidateWinner> {
  const preset: OptimizationPreset = options.preset ?? "balanced";
  const qualityTarget = options.qualityTarget ?? defaultQualityTargetForPreset(preset);
  const effort = options.effort ?? defaultEffortForPreset(preset);
  const [minQ, maxQ] = avifQualityBounds(preset);

  if (!avifDecoder) {
    // Fallback when running in a headless environment without browser ImageBitmap/custom decoder
    const fallbackQ = Math.min(
      maxQ,
      Math.max(minQ, Math.round(qualityTarget * 100 - 12))
    );
    const bytes = encodeAvifCandidate(
      prepPixels,
      prepMeta.width,
      prepMeta.height,
      prepMeta.channels,
      fallbackQ,
      effort
    );
    return { bytes, qualityScore: null, psnrScore: null };
  }

  let low = minQ;
  let high = maxQ;
  let best: { bytes: Uint8Array; ssim: number; psnr: number } | null = null;

  while (low <= high) {
    if (options.signal?.aborted) {
      throw new Error("Optimization aborted");
    }
    const mid = Math.floor((low + high) / 2);
    const encoded = encodeAvifCandidate(
      prepPixels,
      prepMeta.width,
      prepMeta.height,
      prepMeta.channels,
      mid,
      effort
    );
    const decoded = await avifDecoder(encoded);
    if (decoded.width !== prepMeta.width || decoded.height !== prepMeta.height) {
      low = mid + 1;
      continue;
    }
    const score = JSON.parse(
      scoreQuality(
        prepPixels,
        decoded.rgba,
        prepMeta.width,
        prepMeta.height,
        prepMeta.channels,
        4
      )
    ) as QualityScore;

    if (score.ssim >= qualityTarget) {
      if (
        !best ||
        encoded.byteLength < best.bytes.byteLength ||
        (encoded.byteLength === best.bytes.byteLength && score.ssim > best.ssim)
      ) {
        best = { bytes: encoded, ssim: score.ssim, psnr: score.psnr };
      }
      if (mid === low) break;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  if (!best) {
    throw new Error(
      `[quality_evaluation] quality evaluation error: no AVIF candidate met target SSIM ${qualityTarget.toFixed(4)}`
    );
  }

  // No-bloat fallback when input was already AVIF
  if (
    !prepMeta.transformChangedPixels &&
    prepMeta.profile.format === "avif" &&
    best.bytes.byteLength >= sourceBytes.byteLength &&
    prepMeta.sourceSatisfiesMetadataPolicy
  ) {
    return {
      bytes: sourceBytes,
      qualityScore: 1.0,
      psnrScore: 100.0,
    };
  }

  return {
    bytes: best.bytes,
    qualityScore: best.ssim,
    psnrScore: best.psnr,
  };
}

export async function optimizeCore(
  bytes: Uint8Array,
  options: OptimizeOptions = {},
  avifDecoder?: AvifDecoderFn
): Promise<OptimizeResult> {
  if (options.signal?.aborted) {
    throw new Error("Optimization aborted");
  }

  const fmt = detectFormat(bytes) as ImageFormat;
  const policy = options.outputFormat ?? "preserve";
  const decoder = avifDecoder ?? (isBrowserAvifDecodeAvailable() ? decodeAvifWithBrowser : null);
  const configJson = serializeConfig(options);

  let decodedSourceAvif: DecodedRgba | null = null;
  if (fmt === "avif") {
    if (!decoder) {
      throw new Error(
        "Decoding AVIF input requires browser createImageBitmap or a custom avifDecoder"
      );
    }
    decodedSourceAvif = await decoder(bytes);
  }

  // Check if input is animated (GIF / animated WebP / APNG): handled completely in WASM
  let isAnimated = false;
  if (fmt === "gif" || fmt === "webp" || fmt === "png") {
    try {
      const report = JSON.parse(inspectBytes(bytes)) as InspectReport;
      isAnimated = report.animated;
    } catch {
      isAnimated = false;
    }
  }

  if (isAnimated) {
    return parseWasmOptimizeOutput(optimizeBytes(bytes, configJson));
  }

  const wantsAvif =
    policy === "avif" ||
    policy === "force-avif" ||
    policy === "auto" ||
    (policy === "preserve" && fmt === "avif");
  const allowsNonAvif = policy !== "force-avif" && !(policy === "preserve" && fmt === "avif");

  let nonAvifResult: OptimizeResult | null = null;
  let nonAvifError: unknown = null;

  if (allowsNonAvif) {
    const nonAvifPolicy =
      policy === "avif" ? "preserve" : policy === "auto" ? "webp" : policy;
    const nonAvifCfg = serializeConfig({ ...options, outputFormat: nonAvifPolicy });
    try {
      if (decodedSourceAvif) {
        nonAvifResult = parseWasmOptimizeOutput(
          optimizeRawPixels(
            bytes,
            decodedSourceAvif.width,
            decodedSourceAvif.height,
            decodedSourceAvif.rgba,
            fmt,
            nonAvifCfg
          )
        );
      } else {
        nonAvifResult = parseWasmOptimizeOutput(optimizeBytes(bytes, nonAvifCfg));
      }
    } catch (err) {
      nonAvifError = err;
    }
  }

  if (!wantsAvif) {
    if (nonAvifResult) return nonAvifResult;
    throw nonAvifError ?? new Error("Optimization failed");
  }

  // Prepare resized + sRGB-converted pixels once for AVIF encoding
  let avifResult: OptimizeResult | null = null;
  let avifError: unknown = null;
  try {
    const prep = prepareForAvif(
      bytes,
      decodedSourceAvif?.width ?? null,
      decodedSourceAvif?.height ?? null,
      decodedSourceAvif?.rgba ?? null,
      fmt,
      configJson
    );
    let prepPixels: Uint8Array;
    let prepMeta: PreparedMeta;
    try {
      prepPixels = prep.pixels;
      prepMeta = JSON.parse(prep.metaJson) as PreparedMeta;
    } finally {
      prep.free();
    }

    const winner = await searchAvifCandidate(bytes, prepPixels, prepMeta, options, decoder);
    const finalized = finalizeAvifResult(
      bytes,
      winner.bytes,
      prepMeta.width,
      prepMeta.height,
      prepMeta.profile.dimensions.width,
      prepMeta.profile.dimensions.height,
      prepMeta.profile.color_type,
      prepMeta.profile.format,
      prepMeta.profile.metadata.has_exif,
      prepMeta.profile.metadata.has_icc,
      prepMeta.profile.metadata.has_xmp,
      winner.qualityScore ?? 0,
      winner.psnrScore,
      configJson
    );
    avifResult = parseWasmOptimizeOutput(finalized);
    if (winner.qualityScore === null) {
      avifResult = attachBlobHelper({ ...avifResult, qualityScore: null });
    }
  } catch (err) {
    avifError = err;
  }

  if (nonAvifResult && avifResult) {
    if (
      avifResult.byteSize < nonAvifResult.byteSize ||
      (avifResult.byteSize === nonAvifResult.byteSize &&
        (avifResult.qualityScore ?? 0) > (nonAvifResult.qualityScore ?? 0))
    ) {
      return avifResult;
    }
    return nonAvifResult;
  }

  if (avifResult) return avifResult;
  if (nonAvifResult) return nonAvifResult;
  throw avifError ?? nonAvifError ?? new Error("Optimization failed");
}
