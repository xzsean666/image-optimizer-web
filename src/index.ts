export { createOptimizer, type ImageOptimizer } from "./client.js";
export { decodeAvifWithBrowser, isBrowserAvifDecodeAvailable } from "./codec-avif.js";
export {
  computeQualityCore,
  computeSha256Core,
  detectFormatCore,
  ensureWasmInitialized,
  getEngineVersion,
  inspectCore,
  optimizeCore,
  resizeRgbaCore,
} from "./engine.js";
export type {
  AvifDecoderFn,
  BatchItemInput,
  BatchItemResult,
  BatchOptimizeResult,
  BatchProgress,
  DecodedRgba,
  Dimensions,
  ImageCharacteristics,
  ImageFormat,
  ImageInput,
  ImageMetadata,
  ImageProfile,
  InspectReport,
  MetadataPolicy,
  OptimizationPreset,
  OptimizeOptions,
  OptimizeResult,
  OptimizerOptions,
  OutputFormatPolicy,
  PixelBuffer,
  QualityScore,
  ResizeMode,
  ResourceLimits,
} from "./types.js";

import { createOptimizer, type ImageOptimizer } from "./client.js";
import type { ImageInput, InspectReport, OptimizeOptions, OptimizeResult } from "./types.js";

let defaultSingleton: ImageOptimizer | null = null;

function getDefaultOptimizer(): ImageOptimizer {
  if (!defaultSingleton) {
    defaultSingleton = createOptimizer();
  }
  return defaultSingleton;
}

/**
 * Convenience one-shot optimization using a lazily shared worker-backed optimizer instance.
 */
export async function optimizeImage(
  input: ImageInput,
  options?: OptimizeOptions
): Promise<OptimizeResult> {
  return getDefaultOptimizer().optimize(input, options);
}

/**
 * Convenience one-shot inspection using the shared optimizer instance.
 */
export async function inspectImage(input: ImageInput): Promise<InspectReport> {
  return getDefaultOptimizer().inspect(input);
}

/**
 * Convert an OptimizeResult into an object URL for `<img>` preview or `<a download>`.
 */
export function toObjectUrl(result: OptimizeResult): string {
  return URL.createObjectURL(result.blob());
}
