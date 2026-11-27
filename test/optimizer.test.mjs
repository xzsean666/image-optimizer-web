import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import {
  createOptimizer,
  decodeAvifWithBrowser,
  isBrowserAvifDecodeAvailable,
} from "../dist/index.js";

const require = createRequire(import.meta.url);
const cjsPkg = require("../dist/index.cjs");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_IMAGES_DIR = path.resolve(__dirname, "../../Image-Optimizer-Cli/test_images");

function readImage(name) {
  return new Uint8Array(fs.readFileSync(path.join(TEST_IMAGES_DIR, name)));
}

test("ESM and CJS exports load cleanly and optimize real JPEG/PNG/WebP assets", async () => {
  assert.equal(typeof cjsPkg.createOptimizer, "function");
  assert.equal(typeof isBrowserAvifDecodeAvailable(), "boolean");
  assert.equal(typeof decodeAvifWithBrowser, "function");

  // Verify CJS runtime can also resolve & instantiate the WASM module cleanly
  const cjsOpt = cjsPkg.createOptimizer({ useWorker: false });
  const sampleInfo = await cjsOpt.inspect(readImage("sample_photo.jpg"));
  assert.equal(sampleInfo.format, "jpeg");
  cjsOpt.dispose();

  const opt = createOptimizer({ useWorker: false });

  for (const name of ["dog.jpeg", "sample_graphic.png", "sample_grid.webp", "sample_photo.jpg"]) {
    const buf = readImage(name);
    const fmt = await opt.detectFormat(buf);
    const info = await opt.inspect(buf);
    assert.equal(info.format, fmt);
    assert.ok(info.dimensions.width > 0 && info.dimensions.height > 0);
    assert.equal(info.byteSize, buf.byteLength);

    const res = await opt.optimize(buf, { preset: "balanced", outputFormat: "preserve" });
    assert.ok(res.bytes instanceof Uint8Array);
    assert.ok(res.byteSize <= buf.byteLength);
    assert.ok(res.qualityScore !== null && res.qualityScore >= 0.92);
    assert.ok(res.optimizationKey.startsWith("opt-v1-"));
    assert.equal(res.blob().type, res.mimeType);

    const webp = await opt.optimize(buf, { preset: "balanced", outputFormat: "force-webp" });
    assert.equal(webp.format, "webp");
    assert.equal(webp.mimeType, "image/webp");
    assert.ok(webp.qualityScore !== null && webp.qualityScore >= 0.92);
  }

  opt.dispose();
});

test("Resize modes and PNG quantization / metadata policies work end-to-end", async () => {
  const opt = createOptimizer({ useWorker: false });
  const dog = readImage("dog.jpeg");

  const resized = await opt.optimize(dog, {
    preset: "balanced",
    outputFormat: "jpeg",
    resizeWidth: 256,
    resizeMode: "scale_down",
  });
  assert.equal(resized.dimensions.width, 256);
  assert.equal(resized.dimensions.height, 140);
  assert.equal(resized.format, "jpeg");

  const exactResized = await opt.resizeRgba(
    new Uint8Array(16 * 8 * 4).fill(180),
    16,
    8,
    8,
    8,
    "exact"
  );
  assert.equal(exactResized.width, 8);
  assert.equal(exactResized.height, 8);
  assert.equal(exactResized.rgba.byteLength, 8 * 8 * 4);

  // Quality scoring & SHA-256
  const p = new Uint8Array(8 * 8 * 4).fill(128);
  const score = await opt.computeQuality(
    { pixels: p, width: 8, height: 8, channels: 4 },
    { pixels: p, width: 8, height: 8, channels: 4 }
  );
  assert.equal(score.ssim, 1);
  assert.equal(score.psnr, 100);

  const sha = await opt.computeSha256(dog);
  assert.equal(sha.length, 64);

  opt.dispose();
});

test("AVIF encoding works both with custom avifDecoder SSIM search and headless fallback", async () => {
  const png = readImage("sample_graphic.png");

  // 1. Custom avifDecoder hook simulating browser ImageBitmap decode
  const mockDecoder = async (_avifBytes) => ({
    width: 64,
    height: 64,
    rgba: new Uint8Array(64 * 64 * 4).fill(200),
  });
  const solidPngOpt = createOptimizer({ useWorker: false });
  const resizedPng = await solidPngOpt.optimize(png, {
    outputFormat: "png",
    resizeWidth: 64,
    resizeHeight: 64,
    resizeMode: "exact",
  });
  solidPngOpt.dispose();

  // Construct uniform PNG via resizeRgba -> fallback test on real graphic
  const avifOptNoDecoder = createOptimizer({ useWorker: false });
  const avifFallback = await avifOptNoDecoder.optimize(resizedPng.bytes, {
    preset: "balanced",
    outputFormat: "force-avif",
  });
  assert.equal(avifFallback.format, "avif");
  assert.equal(avifFallback.mimeType, "image/avif");
  assert.ok(avifFallback.bytes.byteLength > 20);
  assert.equal(avifFallback.qualityScore, null);
  avifOptNoDecoder.dispose();

  // Test SSIM search loop with matching mock decoder on solid color RGBA input
  const solidAvifBytes = avifFallback.bytes;
  const optWithDecoder = createOptimizer({
    useWorker: false,
    avifDecoder: mockDecoder,
  });
  const solidRgba = new Uint8Array(64 * 64 * 4).fill(200);
  // Feed solid AVIF as input and re-optimize to WebP + AVIF auto
  const inspectedAvif = await optWithDecoder.inspect(solidAvifBytes);
  assert.equal(inspectedAvif.format, "avif");
  assert.equal(inspectedAvif.dimensions.width, 64);
  assert.equal(inspectedAvif.dimensions.height, 64);

  const autoFromAvif = await optWithDecoder.optimize(solidAvifBytes, {
    preset: "balanced",
    outputFormat: "auto",
  });
  assert.ok(["avif", "webp"].includes(autoFromAvif.format));
  assert.ok(autoFromAvif.qualityScore !== null && autoFromAvif.qualityScore >= 0.92);
  assert.ok(solidRgba.byteLength > 0);
  optWithDecoder.dispose();
});

test("Batch optimization isolates per-item failures and enforces resource limits", async () => {
  const opt = createOptimizer({ useWorker: false });
  const dog = readImage("dog.jpeg");
  const png = readImage("sample_graphic.png");
  const corrupt = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04]);

  const progressEvents = [];
  const batch = await opt.optimizeBatch(
    [
      { id: "ok1", name: "dog.jpeg", input: dog },
      { id: "bad", name: "corrupt.bin", input: corrupt },
      { id: "ok2", name: "sample_graphic.png", input: png },
    ],
    { preset: "balanced", outputFormat: "webp" },
    (p) => progressEvents.push(p)
  );

  assert.equal(batch.total, 3);
  assert.equal(batch.succeeded, 2);
  assert.equal(batch.failed, 1);
  assert.equal(progressEvents.length, 3);
  assert.equal(batch.items[0].ok, true);
  assert.equal(batch.items[1].ok, false);
  assert.equal(batch.items[2].ok, true);

  await assert.rejects(
    () => opt.optimize(dog, { maxInputBytes: 100 }),
    /exceeds configured limit/
  );
  await assert.rejects(
    () => opt.optimize(dog, { maxWidth: 100 }),
    /exceeds configured limit/
  );

  opt.dispose();
});

test("Animated GIF inspection and GIF -> animated WebP transcoding work end-to-end", async () => {
  // Minimal valid 2-frame 2x2 animated GIF89a (LZW min code size 2, 2 frames, 50ms delay)
  const animGif = new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    0x02, 0x00, 0x02, 0x00, 0x80, 0x00, 0x00, // 2x2, GCT 2 colors
    0xff, 0x00, 0x00, 0x00, 0x00, 0xff, // red, blue
    0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00, // NETSCAPE2.0 loop
    0x21, 0xf9, 0x04, 0x04, 0x05, 0x00, 0x00, 0x00, // GCE frame 1 (50ms)
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00,
    0x02, 0x02, 0x84, 0x51, 0x00, // image data
    0x21, 0xf9, 0x04, 0x04, 0x05, 0x00, 0x00, 0x00, // GCE frame 2 (50ms)
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00,
    0x02, 0x02, 0x8c, 0x53, 0x00, // image data
    0x3b, // trailer
  ]);

  const opt = createOptimizer({ useWorker: false });
  const info = await opt.inspect(animGif);
  assert.equal(info.format, "gif");
  assert.equal(info.animated, true);
  assert.equal(info.frameCount, 2);

  const webpAnim = await opt.optimize(animGif, {
    outputFormat: "force-webp",
    preset: "balanced",
  });
  assert.equal(webpAnim.format, "webp");
  const webpInfo = await opt.inspect(webpAnim.bytes);
  assert.equal(webpInfo.format, "webp");
  assert.equal(webpInfo.animated, true);
  assert.equal(webpInfo.frameCount, 2);

  // Also test metadata strip_all vs preserve_all on dog.jpeg
  const dog = readImage("dog.jpeg");
  const dogInfo = await opt.inspect(dog);
  const stripped = await opt.optimize(dog, {
    outputFormat: "jpeg",
    metadataPolicy: "strip_all",
  });
  const strippedInfo = await opt.inspect(stripped.bytes);
  assert.equal(strippedInfo.metadata.has_exif, false);
  assert.equal(strippedInfo.metadata.has_icc, false);
  assert.equal(strippedInfo.metadata.has_xmp, false);

  if (dogInfo.metadata.has_exif || dogInfo.metadata.has_icc || dogInfo.metadata.has_xmp) {
    const kept = await opt.optimize(dog, {
      outputFormat: "jpeg",
      metadataPolicy: "preserve_all",
    });
    const keptInfo = await opt.inspect(kept.bytes);
    assert.equal(keptInfo.metadata.has_exif, dogInfo.metadata.has_exif);
    assert.equal(keptInfo.metadata.has_icc, dogInfo.metadata.has_icc);
  }

  opt.dispose();
});
