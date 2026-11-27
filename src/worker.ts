import {
  computeQualityCore,
  computeSha256Core,
  detectFormatCore,
  ensureWasmInitialized,
  inspectCore,
  optimizeCore,
  resizeRgbaCore,
} from "./engine.js";
import type {
  OptimizeOptions,
  PixelBuffer,
  ResizeMode,
  ResourceLimits,
} from "./types.js";

type WorkerRequest =
  | { id: number; type: "init"; wasmSource?: string | Uint8Array | ArrayBuffer }
  | { id: number; type: "detectFormat"; bytes: Uint8Array }
  | { id: number; type: "computeSha256"; bytes: Uint8Array }
  | { id: number; type: "inspect"; bytes: Uint8Array; limits?: ResourceLimits }
  | { id: number; type: "optimize"; bytes: Uint8Array; options?: OptimizeOptions }
  | {
      id: number;
      type: "resizeRgba";
      rgba: Uint8Array;
      srcWidth: number;
      srcHeight: number;
      targetWidth?: number;
      targetHeight?: number;
      mode?: ResizeMode;
    }
  | { id: number; type: "computeQuality"; orig: PixelBuffer; cand: PixelBuffer };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "init") {
      await ensureWasmInitialized(msg.wasmSource);
      ctx.postMessage({ id: msg.id, ok: true, result: null });
      return;
    }

    await ensureWasmInitialized();

    switch (msg.type) {
      case "detectFormat": {
        const result = detectFormatCore(msg.bytes);
        ctx.postMessage({ id: msg.id, ok: true, result });
        break;
      }
      case "computeSha256": {
        const result = computeSha256Core(msg.bytes);
        ctx.postMessage({ id: msg.id, ok: true, result });
        break;
      }
      case "inspect": {
        const result = await inspectCore(msg.bytes, msg.limits);
        ctx.postMessage({ id: msg.id, ok: true, result });
        break;
      }
      case "optimize": {
        const res = await optimizeCore(msg.bytes, msg.options);
        const { blob: _blob, ...serializable } = res;
        ctx.postMessage(
          { id: msg.id, ok: true, result: serializable },
          [serializable.bytes.buffer]
        );
        break;
      }
      case "resizeRgba": {
        const res = resizeRgbaCore(
          msg.rgba,
          msg.srcWidth,
          msg.srcHeight,
          msg.targetWidth,
          msg.targetHeight,
          msg.mode
        );
        ctx.postMessage({ id: msg.id, ok: true, result: res }, [res.rgba.buffer]);
        break;
      }
      case "computeQuality": {
        const result = computeQualityCore(msg.orig, msg.cand);
        ctx.postMessage({ id: msg.id, ok: true, result });
        break;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.postMessage({ id: msg.id, ok: false, error: message });
  }
};
