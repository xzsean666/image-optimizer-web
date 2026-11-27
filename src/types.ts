export type ImageFormat = "jpeg" | "png" | "webp" | "avif" | "gif";

export type OptimizationPreset = "balanced" | "maximum" | "aggressive";

export type ResizeMode = "scale_down" | "contain" | "cover" | "exact";

export type OutputFormatPolicy =
  | "preserve"
  | "webp"
  | "avif"
  | "auto"
  | "jpeg"
  | "png"
  | "gif"
  | "force-webp"
  | "force-avif";

export type MetadataPolicy =
  | "strip_all"
  | "preserve_icc"
  | "preserve_all"
  | {
      preserveExif: boolean;
      preserveIcc: boolean;
      preserveXmp: boolean;
    };

export type ImageInput = Uint8Array | ArrayBuffer | Blob;

export interface ResourceLimits {
  maxInputBytes?: number;
  maxPixels?: number;
  maxWidth?: number | null;
  maxHeight?: number | null;
}

export interface OptimizeOptions {
  preset?: OptimizationPreset;
  qualityTarget?: number;
  effort?: number;
  outputFormat?: OutputFormatPolicy;
  metadataPolicy?: MetadataPolicy;
  convertToSrgb?: boolean;
  resizeWidth?: number | null;
  resizeHeight?: number | null;
  resizeMode?: ResizeMode;
  maxWidth?: number | null;
  maxHeight?: number | null;
  maxInputBytes?: number;
  maxPixels?: number;
  signal?: AbortSignal;
}

export interface Dimensions {
  width: number;
  height: number;
}

export interface ImageMetadata {
  has_exif: boolean;
  has_icc: boolean;
  has_xmp: boolean;
}

export interface ImageProfile {
  format: ImageFormat;
  dimensions: Dimensions;
  color_type: string;
  byte_size: number;
  metadata: ImageMetadata;
}

export interface ImageCharacteristics {
  has_transparency: boolean;
  is_grayscale: boolean;
  entropy_hint: number;
}

export interface InspectReport {
  sourceSha256: string;
  format: ImageFormat;
  mimeType: string;
  extension: string;
  animated: boolean;
  frameCount: number;
  totalDurationMillis: number;
  dimensions: Dimensions;
  colorType: string;
  byteSize: number;
  metadata: ImageMetadata;
  characteristics: ImageCharacteristics | null;
}

export interface OptimizeResult {
  bytes: Uint8Array;
  sourceSha256: string;
  optimizationKey: string;
  profile: ImageProfile;
  format: ImageFormat;
  mimeType: string;
  extension: string;
  byteSize: number;
  originalSize: number;
  dimensions: Dimensions;
  savingsBytes: number;
  savingsRatio: number;
  qualityScore: number | null;
  psnrScore: number | null;
  preset: OptimizationPreset;
  blob: () => Blob;
}

export interface QualityScore {
  ssim: number;
  psnr: number;
}

export interface PixelBuffer {
  pixels: Uint8Array;
  width: number;
  height: number;
  channels: 1 | 2 | 3 | 4;
}

export interface DecodedRgba {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export type AvifDecoderFn = (avifBytes: Uint8Array) => Promise<DecodedRgba>;

export interface OptimizerOptions {
  /** Custom URL or preloaded bytes/module for `imgopt_wasm_bg.wasm` */
  wasmSource?: string | URL | Uint8Array | ArrayBuffer | WebAssembly.Module;
  /** Custom URL for the Web Worker module (`dist/worker.js`) */
  workerUrl?: string | URL;
  /** Whether to run tasks in a Web Worker pool when `Worker` is available (default: true) */
  useWorker?: boolean;
  /** Max concurrent Web Workers (default: min(hardwareConcurrency || 2, 4)) */
  concurrency?: number;
  /** Optional custom AVIF decoder (defaults to browser `createImageBitmap` + `OffscreenCanvas`) */
  avifDecoder?: AvifDecoderFn;
}

export interface BatchItemInput {
  id?: string;
  name?: string;
  input: ImageInput;
  options?: OptimizeOptions;
}

export type BatchItemResult =
  | {
      index: number;
      id?: string;
      name?: string;
      ok: true;
      result: OptimizeResult;
    }
  | {
      index: number;
      id?: string;
      name?: string;
      ok: false;
      error: Error;
    };

export interface BatchProgress {
  completed: number;
  total: number;
  succeeded: number;
  failed: number;
  latest: BatchItemResult;
}

export interface BatchOptimizeResult {
  items: BatchItemResult[];
  total: number;
  succeeded: number;
  failed: number;
  totalOriginalBytes: number;
  totalOptimizedBytes: number;
  totalSavedBytes: number;
  elapsedMillis: number;
}
