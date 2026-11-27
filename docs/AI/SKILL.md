# image-optimizer-web AI Skill & Integration Guide

> 本文档专供 AI 编程助手与开发者查阅，包含核心 API 签名、最佳实践与避坑指南。

## 1. 模块定位与核心能力
- **定位**：纯浏览器端 WebAssembly + Web Worker 图像压缩与格式转换 SDK，零后端依赖，适用于静态网页、Vite / Next.js / React / Vue 应用。
- **源码路径**：`/ssd0/git/image-optimizer-web`
- **底层引擎**：`Image-Optimizer-Cli` (`imgopt` Rust core via `wasm32-unknown-unknown`)
- **依赖声明**：`git+https://github.com/xzsean666/image-optimizer-web.git#<commit-hash>`

## 2. 导出清单与核心 API (API Reference)

### 工厂函数与便捷函数
- `export function createOptimizer(options?: OptimizerOptions): ImageOptimizer`
- `export function optimizeImage(input: ImageInput, options?: OptimizeOptions): Promise<OptimizeResult>`
- `export function inspectImage(input: ImageInput): Promise<InspectReport>`
- `export function toObjectUrl(result: OptimizeResult): string`

### `ImageOptimizer` 实例方法
- `optimize(input: ImageInput, options?: OptimizeOptions): Promise<OptimizeResult>`
- `optimizeBatch(items: BatchItemInput[], sharedOptions?: OptimizeOptions, onProgress?: (progress: BatchProgress) => void): Promise<BatchOptimizeResult>`
- `inspect(input: ImageInput, limits?: ResourceLimits): Promise<InspectReport>`
- `detectFormat(input: ImageInput): Promise<ImageFormat>`
- `resizeRgba(rgba: Uint8Array, srcWidth: number, srcHeight: number, targetWidth?: number, targetHeight?: number, mode?: ResizeMode): Promise<DecodedRgba>`
- `computeQuality(orig: PixelBuffer, cand: PixelBuffer): Promise<QualityScore>`
- `computeSha256(input: ImageInput): Promise<string>`
- `dispose(): void`

### 主要配置项 (`OptimizeOptions`)
- `preset`: `"balanced" | "maximum" | "aggressive"`（默认 `"balanced"`，对应 SSIM 0.92 / 0.97 / 0.85）
- `qualityTarget`: `number` (`0.0..=1.0`)
- `effort`: `number` (`1..=6`)
- `outputFormat`: `"preserve" | "webp" | "avif" | "auto" | "jpeg" | "png" | "gif" | "force-webp" | "force-avif"`
- `metadataPolicy`: `"strip_all" | "preserve_icc" | "preserve_all" | { preserveExif, preserveIcc, preserveXmp }`
- `convertToSrgb`: `boolean`（默认 `true`）
- `resizeWidth` / `resizeHeight`: `number | null`
- `resizeMode`: `"scale_down" | "contain" | "cover" | "exact"`
- `maxInputBytes` / `maxPixels` / `maxWidth` / `maxHeight`: 资源安全上限

## 3. 快速上手完整用例 (Quickstart)

```typescript
import { createOptimizer, toObjectUrl } from "image-optimizer-web";

const optimizer = createOptimizer({ concurrency: 2 });

const res = await optimizer.optimize(file, {
  preset: "balanced",
  outputFormat: "auto",
  resizeWidth: 1280,
  resizeMode: "scale_down",
});

const url = toObjectUrl(res);
```

## 4. 常见陷阱与最佳实践 (Pitfalls & Best Practices)
1. **静态部署 MIME 类型**：部署纯静态网页时，服务器需为 `.wasm` 返回 `application/wasm`（GitHub Pages / Cloudflare Pages / Vercel / Vite 默认支持）。无需开启 `SharedArrayBuffer` / COOP / COEP。
2. **自定义部署路径**：若打包器将 `.wasm` 与 `worker.js` 放在自定义静态资源路径，可通过 `createOptimizer({ wasmSource: "/assets/imgopt_wasm_bg.wasm", workerUrl: "/assets/worker.js" })` 显式指定。
3. **Node.js 测试环境**：在无 `Worker` / `createImageBitmap` 的 Node 环境下，传入 `{ useWorker: false }`（若需在 Node 下测 AVIF 质量搜索需传入自定义 `avifDecoder`）。
4. **生命周期清理**：组件卸载或批量任务结束后调用 `optimizer.dispose()` 释放 Web Worker 线程与 WASM 内存。
