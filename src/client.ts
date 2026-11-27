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
  BatchItemInput,
  BatchItemResult,
  BatchOptimizeResult,
  BatchProgress,
  DecodedRgba,
  ImageFormat,
  ImageInput,
  InspectReport,
  OptimizeOptions,
  OptimizeResult,
  OptimizerOptions,
  PixelBuffer,
  QualityScore,
  ResizeMode,
  ResourceLimits,
} from "./types.js";

async function normalizeInput(input: ImageInput): Promise<Uint8Array> {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (typeof Blob !== "undefined" && input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  throw new TypeError("Unsupported image input: expected Uint8Array, ArrayBuffer, Blob, or File");
}

function attachBlob(raw: Omit<OptimizeResult, "blob">): OptimizeResult {
  return {
    ...raw,
    blob() {
      const copy = new Uint8Array(raw.bytes.byteLength);
      copy.set(raw.bytes);
      return new Blob([copy], { type: raw.mimeType });
    },
  };
}

interface PendingTask {
  id: number;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

class WorkerSlot {
  readonly worker: Worker;
  busy = false;
  readonly pending = new Map<number, PendingTask>();

  constructor(worker: Worker) {
    this.worker = worker;
    worker.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const { id, ok, result, error } = ev.data;
      const task = this.pending.get(id);
      if (!task) return;
      this.pending.delete(id);
      if (ok) {
        task.resolve(result);
      } else {
        task.reject(new Error(error || "Worker task failed"));
      }
    };
    worker.onerror = (ev) => {
      const err = new Error(ev.message || "Web Worker runtime error");
      for (const task of this.pending.values()) {
        task.reject(err);
      }
      this.pending.clear();
    };
  }
}

export interface ImageOptimizer {
  optimize(input: ImageInput, options?: OptimizeOptions): Promise<OptimizeResult>;
  optimizeBatch(
    items: BatchItemInput[],
    sharedOptions?: OptimizeOptions,
    onProgress?: (progress: BatchProgress) => void
  ): Promise<BatchOptimizeResult>;
  inspect(input: ImageInput, limits?: ResourceLimits): Promise<InspectReport>;
  detectFormat(input: ImageInput): Promise<ImageFormat>;
  resizeRgba(
    rgba: Uint8Array,
    srcWidth: number,
    srcHeight: number,
    targetWidth?: number,
    targetHeight?: number,
    mode?: ResizeMode
  ): Promise<DecodedRgba>;
  computeQuality(orig: PixelBuffer, cand: PixelBuffer): Promise<QualityScore>;
  computeSha256(input: ImageInput): Promise<string>;
  dispose(): void;
}

export function createOptimizer(options: OptimizerOptions = {}): ImageOptimizer {
  const canUseWorkers =
    options.useWorker !== false &&
    typeof Worker === "function" &&
    !options.avifDecoder;

  const defaultConcurrency =
    typeof navigator !== "undefined" && typeof navigator.hardwareConcurrency === "number"
      ? Math.min(Math.max(1, navigator.hardwareConcurrency), 4)
      : 2;
  const maxWorkers = Math.max(1, options.concurrency ?? defaultConcurrency);

  let nextTaskId = 1;
  let disposed = false;
  const pool: WorkerSlot[] = [];
  const waitQueue: Array<(slot: WorkerSlot) => void> = [];
  let cachedWasmBytesPromise: Promise<Uint8Array | ArrayBuffer | string | undefined> | null = null;

  async function resolveWorkerWasmSource(): Promise<string | Uint8Array | ArrayBuffer | undefined> {
    if (options.wasmSource instanceof Uint8Array || options.wasmSource instanceof ArrayBuffer) {
      return options.wasmSource;
    }
    if (typeof options.wasmSource === "string") {
      return options.wasmSource;
    }
    if (options.wasmSource instanceof URL) {
      return options.wasmSource.href;
    }
    if (typeof import.meta !== "undefined" && typeof import.meta.url === "string" && import.meta.url) {
      return new URL("../wasm/imgopt_wasm_bg.wasm", import.meta.url).href;
    }
    return "../wasm/imgopt_wasm_bg.wasm";
  }

  async function spawnSlot(): Promise<WorkerSlot> {
    const workerUrl = options.workerUrl ?? new URL("./worker.js", import.meta.url);
    const worker = new Worker(workerUrl, { type: "module" });
    const slot = new WorkerSlot(worker);
    if (!cachedWasmBytesPromise) {
      cachedWasmBytesPromise = resolveWorkerWasmSource().then((src) => src);
    }
    const wasmSource = await cachedWasmBytesPromise;
    await sendOnSlot(slot, { type: "init", wasmSource });
    return slot;
  }

  function sendOnSlot<T>(
    slot: WorkerSlot,
    payload: Record<string, unknown>,
    transfer?: Transferable[]
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = nextTaskId++;
      slot.pending.set(id, {
        id,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      if (transfer && transfer.length > 0) {
        slot.worker.postMessage({ ...payload, id }, transfer);
      } else {
        slot.worker.postMessage({ ...payload, id });
      }
    });
  }

  async function acquireSlot(): Promise<WorkerSlot> {
    if (disposed) {
      throw new Error("ImageOptimizer has been disposed");
    }
    const idle = pool.find((s) => !s.busy);
    if (idle) {
      idle.busy = true;
      return idle;
    }
    if (pool.length < maxWorkers) {
      const placeholder: { slot?: WorkerSlot } = {};
      const slot = await spawnSlot();
      placeholder.slot = slot;
      slot.busy = true;
      pool.push(slot);
      return slot;
    }
    return new Promise<WorkerSlot>((resolve) => {
      waitQueue.push((slot) => {
        slot.busy = true;
        resolve(slot);
      });
    });
  }

  function releaseSlot(slot: WorkerSlot): void {
    const next = waitQueue.shift();
    if (next) {
      next(slot);
    } else {
      slot.busy = false;
    }
  }

  async function runInWorker<T>(
    payload: Record<string, unknown>,
    transfer?: Transferable[]
  ): Promise<T> {
    const slot = await acquireSlot();
    try {
      return await sendOnSlot<T>(slot, payload, transfer);
    } finally {
      releaseSlot(slot);
    }
  }

  async function initMainThread(): Promise<void> {
    if (disposed) {
      throw new Error("ImageOptimizer has been disposed");
    }
    await ensureWasmInitialized(options.wasmSource);
  }

  return {
    async optimize(input: ImageInput, optOptions: OptimizeOptions = {}): Promise<OptimizeResult> {
      if (optOptions.signal?.aborted) {
        throw new Error("Optimization aborted");
      }
      const bytes = await normalizeInput(input);
      if (canUseWorkers) {
        // Send an isolated copy so transferring the buffer never detaches caller's array
        const copy = bytes.slice();
        const { signal: _signal, ...cleanOpts } = optOptions;
        const raw = await runInWorker<Omit<OptimizeResult, "blob">>(
          { type: "optimize", bytes: copy, options: cleanOpts },
          [copy.buffer]
        );
        return attachBlob(raw);
      }
      await initMainThread();
      return optimizeCore(bytes, optOptions, options.avifDecoder);
    },

    async optimizeBatch(
      items: BatchItemInput[],
      sharedOptions: OptimizeOptions = {},
      onProgress?: (progress: BatchProgress) => void
    ): Promise<BatchOptimizeResult> {
      const start = performance.now();
      const total = items.length;
      if (total === 0) {
        return {
          items: [],
          total: 0,
          succeeded: 0,
          failed: 0,
          totalOriginalBytes: 0,
          totalOptimizedBytes: 0,
          totalSavedBytes: 0,
          elapsedMillis: 0,
        };
      }

      const results: BatchItemResult[] = new Array(total);
      let cursor = 0;
      let completed = 0;
      let succeeded = 0;
      let failed = 0;
      let totalOriginalBytes = 0;
      let totalOptimizedBytes = 0;
      const concurrency = canUseWorkers ? maxWorkers : 1;

      const workerLoop = async () => {
        while (cursor < total) {
          if (sharedOptions.signal?.aborted) {
            throw new Error("Batch optimization aborted");
          }
          const idx = cursor++;
          const item = items[idx]!;
          const mergedOptions: OptimizeOptions = {
            ...sharedOptions,
            ...item.options,
          };
          let itemResult: BatchItemResult;
          try {
            const res = await this.optimize(item.input, mergedOptions);
            succeeded++;
            totalOriginalBytes += res.originalSize;
            totalOptimizedBytes += res.byteSize;
            itemResult = {
              index: idx,
              id: item.id,
              name: item.name,
              ok: true,
              result: res,
            };
          } catch (err) {
            failed++;
            itemResult = {
              index: idx,
              id: item.id,
              name: item.name,
              ok: false,
              error: err instanceof Error ? err : new Error(String(err)),
            };
          }
          results[idx] = itemResult;
          completed++;
          onProgress?.({
            completed,
            total,
            succeeded,
            failed,
            latest: itemResult,
          });
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(concurrency, total) }, () => workerLoop())
      );

      return {
        items: results,
        total,
        succeeded,
        failed,
        totalOriginalBytes,
        totalOptimizedBytes,
        totalSavedBytes: totalOriginalBytes - totalOptimizedBytes,
        elapsedMillis: Math.round(performance.now() - start),
      };
    },

    async inspect(input: ImageInput, limits?: ResourceLimits): Promise<InspectReport> {
      const bytes = await normalizeInput(input);
      if (canUseWorkers) {
        const copy = bytes.slice();
        return runInWorker<InspectReport>({ type: "inspect", bytes: copy, limits }, [
          copy.buffer,
        ]);
      }
      await initMainThread();
      return inspectCore(bytes, limits, options.avifDecoder);
    },

    async detectFormat(input: ImageInput): Promise<ImageFormat> {
      const bytes = await normalizeInput(input);
      if (canUseWorkers) {
        const copy = bytes.slice();
        return runInWorker<ImageFormat>({ type: "detectFormat", bytes: copy }, [copy.buffer]);
      }
      await initMainThread();
      return detectFormatCore(bytes);
    },

    async resizeRgba(
      rgba: Uint8Array,
      srcWidth: number,
      srcHeight: number,
      targetWidth?: number,
      targetHeight?: number,
      mode: ResizeMode = "scale_down"
    ): Promise<DecodedRgba> {
      if (canUseWorkers) {
        const copy = rgba.slice();
        return runInWorker<DecodedRgba>(
          { type: "resizeRgba", rgba: copy, srcWidth, srcHeight, targetWidth, targetHeight, mode },
          [copy.buffer]
        );
      }
      await initMainThread();
      return resizeRgbaCore(rgba, srcWidth, srcHeight, targetWidth, targetHeight, mode);
    },

    async computeQuality(orig: PixelBuffer, cand: PixelBuffer): Promise<QualityScore> {
      if (canUseWorkers) {
        return runInWorker<QualityScore>({ type: "computeQuality", orig, cand });
      }
      await initMainThread();
      return computeQualityCore(orig, cand);
    },

    async computeSha256(input: ImageInput): Promise<string> {
      const bytes = await normalizeInput(input);
      if (canUseWorkers) {
        const copy = bytes.slice();
        return runInWorker<string>({ type: "computeSha256", bytes: copy }, [copy.buffer]);
      }
      await initMainThread();
      return computeSha256Core(bytes);
    },

    dispose(): void {
      disposed = true;
      for (const slot of pool) {
        for (const task of slot.pending.values()) {
          task.reject(new Error("ImageOptimizer disposed"));
        }
        slot.pending.clear();
        slot.worker.terminate();
      }
      pool.length = 0;
      waitQueue.length = 0;
    },
  };
}
