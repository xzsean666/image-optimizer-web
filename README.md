# image-optimizer-web

纯前端（零后端、纯浏览器 WebAssembly + Web Worker）图像压缩与转码 SDK，基于 [`imgopt`](https://github.com/xzsean666/Image-Optimizer-Cli) 核心引擎编译构建。

## 核心能力

- **纯静态网页运行**：无需任何后端服务，也不依赖 `SharedArrayBuffer`（无需配置 COOP/COEP 响应头，可直接部署到 GitHub Pages / Cloudflare Pages / Vercel / CDN）。
- **五格式全面支持**：
  - **JPEG**：最优霍夫曼表、渐进式扫描、自适应 4:4:4 / 4:2:0 色度抽样。
  - **PNG**：支持 OxiPNG 深度无损优化 + ExoQuant 有损调色板量化（PNG8）。
  - **WebP**：完整集成 `libwebp`（有损 / 无损 / Alpha / 元数据 VP8X 复用）。
  - **AVIF**：内置 Rust `ravif` 编码器，浏览器 Worker 中结合原生 `createImageBitmap` 解码与 Rust SSIM 寻优。
  - **GIF 与动图**：支持静态 GIF 与动态 GIF / 动态 WebP / APNG 帧序列缩放与互转。
- **高画质缩放与广色域色彩管理**：集成 `fast_image_resize` Lanczos3 缩放（`scale_down` / `contain` / `cover` / `exact`）与 `qcms` ICC -> sRGB 自动转换。
- **SSIM / PSNR 感知寻优 & 防膨胀回退**：自动在目标 SSIM 下搜索最小体积候选；若未变小则自动保留原图字节。
- **Web Worker 并发池 & 资源保护**：默认在后台 Worker 池中零拷贝传输处理，不阻塞 UI 主线程，并支持 `maxInputBytes` / `maxPixels` / `maxWidth` / `maxHeight` 限制与批量错误隔离。

## 安装

```bash
pnpm add git+https://github.com/xzsean666/image-optimizer-web.git
# 或 npm install
npm install git+https://github.com/xzsean666/image-optimizer-web.git
```

## 快速上手

```ts
import { createOptimizer, toObjectUrl } from "image-optimizer-web";

const optimizer = createOptimizer();

// 单张压缩（自动使用后台 Web Worker）
const result = await optimizer.optimize(file, {
  preset: "balanced",        // "balanced" | "maximum" | "aggressive"
  outputFormat: "auto",      // "preserve" | "auto" | "webp" | "avif" | "jpeg" | "png" | "gif" | "force-webp" | "force-avif"
  resizeWidth: 1200,
  resizeMode: "scale_down",
  metadataPolicy: "strip_all",
});

console.log({
  format: result.format,
  originalSize: result.originalSize,
  optimizedSize: result.byteSize,
  savedPct: (result.savingsRatio * 100).toFixed(1) + "%",
  ssim: result.qualityScore,
});

const previewUrl = toObjectUrl(result);
```

### 批量处理与进度回调

```ts
const batch = await optimizer.optimizeBatch(
  files.map((f) => ({ name: f.name, input: f })),
  { preset: "balanced", outputFormat: "webp" },
  (progress) => {
    console.log(`${progress.completed}/${progress.total}`);
  }
);
```

### 销毁 Worker 池

```ts
optimizer.dispose();
```

## 本地构建与演示

```bash
# 安装 JS 工具链并构建 TS/ESM/CJS 产物
pnpm install
pnpm run build

# 运行测试
pnpm test

# 启动纯静态网页演示 Demo (http://127.0.0.1:4173/)
pnpm run demo

# 如上游 Image-Optimizer-Cli 升级后需要重编 WASM：
cargo update -p imgopt -p imgopt-core -p imgopt-codecs -p imgopt-quality
pnpm run build:wasm
pnpm run build
```

## License

MIT OR Apache-2.0
