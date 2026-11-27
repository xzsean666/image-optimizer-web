import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(APP_DIR, "dist");
const FIXTURES_DIR = path.resolve(APP_DIR, "../../Image-Optimizer-Cli/test_images");

function parseArgs(argv) {
  const opts = { url: null, chromePath: "/usr/bin/google-chrome" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--url" && argv[i + 1]) {
      opts.url = argv[++i];
    } else if (argv[i] === "--chrome" && argv[i + 1]) {
      opts.chromePath = argv[++i];
    }
  }
  return opts;
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
};

function startDistServer() {
  if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
    throw new Error(`dist/index.html not found at ${DIST_DIR}. Run 'pnpm run build' first.`);
  }
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0] || "/";
      const relPath = reqPath === "/" ? "/index.html" : reqPath;
      const target = path.resolve(DIST_DIR, "." + relPath);
      if (!target.startsWith(DIST_DIR)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "no-cache",
      });
      fs.createReadStream(target).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

function makeAnimatedGifBuffer() {
  return Buffer.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    0x02, 0x00, 0x02, 0x00, 0x80, 0x00, 0x00,
    0xff, 0x00, 0x00, 0x00, 0x00, 0xff,
    0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00,
    0x21, 0xf9, 0x04, 0x04, 0x05, 0x00, 0x00, 0x00,
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00,
    0x02, 0x02, 0x84, 0x51, 0x00,
    0x21, 0xf9, 0x04, 0x04, 0x05, 0x00, 0x00, 0x00,
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00,
    0x02, 0x02, 0x8c, 0x53, 0x00,
    0x3b,
  ]);
}

function createTempFolderFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "imgopt-folder-e2e-"));
  const subDir = path.join(dir, "nested");
  fs.mkdirSync(subDir, { recursive: true });
  fs.copyFileSync(path.join(FIXTURES_DIR, "dog.jpeg"), path.join(dir, "dog.jpeg"));
  fs.copyFileSync(path.join(FIXTURES_DIR, "sample_graphic.png"), path.join(subDir, "sample_graphic.png"));
  fs.writeFileSync(path.join(dir, "notes.txt"), "ignore non-image file");
  return dir;
}

async function waitForBatchDone(page) {
  await page.waitForFunction(
    () => document.querySelector("#summaryBar")?.getAttribute("data-state") === "done",
    null,
    { timeout: 60_000 }
  );
  return page.evaluate(() => {
    const summary = document.querySelector("#summaryBar");
    const progress = document.querySelector("#progressPanel");
    const cards = Array.from(document.querySelectorAll(".result-card"));
    return {
      total: Number(summary?.getAttribute("data-total") || 0),
      succeeded: Number(summary?.getAttribute("data-succeeded") || 0),
      failed: Number(summary?.getAttribute("data-failed") || 0),
      progressState: progress?.getAttribute("data-state"),
      progressPct: document.querySelector("#progressPct")?.textContent?.trim(),
      progressSubtext: document.querySelector("#progressSubtext")?.textContent?.trim(),
      hasZipButton: Boolean(document.querySelector("#downloadZipBtn")),
      cards: cards.map((card) => {
        const origImg = card.querySelector("img.preview-orig");
        const optImg = card.querySelector("img.preview-opt");
        const thumbImg = card.querySelector("img.preview-thumb");
        const downloadLink = card.querySelector("a[download]");
        const thumbLink = card.querySelector("a.download-thumb");
        return {
          ok: card.getAttribute("data-ok") === "true",
          mode: card.getAttribute("data-mode"),
          name: card.getAttribute("data-name"),
          sourceFormat: card.getAttribute("data-source-format"),
          outputFormat: card.getAttribute("data-output-format"),
          originalSize: Number(card.getAttribute("data-original-size") || 0),
          optimizedSize: Number(card.getAttribute("data-optimized-size") || 0),
          width: Number(card.getAttribute("data-width") || 0),
          height: Number(card.getAttribute("data-height") || 0),
          ssim: card.getAttribute("data-ssim") ? Number(card.getAttribute("data-ssim")) : null,
          thumbFormat: card.getAttribute("data-thumb-format"),
          thumbWidth: Number(card.getAttribute("data-thumb-width") || 0),
          thumbHeight: Number(card.getAttribute("data-thumb-height") || 0),
          origComplete: origImg ? origImg.complete && origImg.naturalWidth > 0 : false,
          optComplete: optImg ? optImg.complete && optImg.naturalWidth > 0 : false,
          thumbComplete: thumbImg ? thumbImg.complete && thumbImg.naturalWidth > 0 : false,
          downloadHref: downloadLink ? downloadLink.getAttribute("href") : null,
          thumbHref: thumbLink ? thumbLink.getAttribute("href") : null,
          errorText: card.querySelector(".error")?.textContent || null,
        };
      }),
    };
  });
}

async function waitImagesLoaded(page) {
  await page.waitForFunction(
    () => {
      const imgs = Array.from(document.querySelectorAll(".result-card img"));
      return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    },
    null,
    { timeout: 15_000 }
  );
}

async function run() {
  const args = parseArgs(process.argv.slice(2));
  let serverHandle = null;
  const targetUrl = args.url || (serverHandle = await startDistServer()).url;
  const tempDir = createTempFolderFixture();

  console.log(`>>> Running Cloudflare Pages E2E suite against: ${targetUrl}`);

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  const browser = await chromium.launch({
    executablePath: args.chromePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().endsWith("/favicon.ico")) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

    // 1. Wait for Worker + WASM initialization
    await page.waitForFunction(
      () => {
        const badge = document.querySelector("#engine-badge");
        const status = badge?.getAttribute("data-status");
        return status === "ready" || status === "error";
      },
      null,
      { timeout: 30_000 }
    );
    const engineStatus = await page.getAttribute("#engine-badge", "data-status");
    const engineText = await page.textContent("#engine-badge");
    assert.equal(engineStatus, "ready", `Engine failed to initialize: ${engineText}`);
    console.log("  [PASS] Worker + WASM initialized:", engineText?.trim());

    // 2. Preset pills, Thumbnail-only mode, Progress panel, Loupe & Mobile responsiveness
    await page.click('.preset-pill[data-preset="maximum"]');
    assert.equal(await page.$eval("#preset", (el) => el.value), "maximum");
    assert.equal(await page.textContent("#qualityVal"), "0.97");
    await page.click('.preset-pill[data-preset="balanced"]');
    assert.equal(await page.$eval("#preset", (el) => el.value), "balanced");
    assert.equal(await page.textContent("#qualityVal"), "0.92");

    await page.click('.thumb-mode-pill[data-thumb-mode="only"]');
    assert.equal(
      await page.$eval("#mainResizeSection", (el) => el.classList.contains("hidden")),
      true
    );
    await page.click('.thumb-pill[data-thumb="256x256-cover"]');
    assert.equal(await page.$eval("#thumbWidth", (el) => el.value), "256");
    assert.equal(await page.$eval("#thumbHeight", (el) => el.value), "256");

    await page.click("#sampleBtn");
    let res = await waitForBatchDone(page);
    await waitImagesLoaded(page);
    res = await waitForBatchDone(page);
    assert.equal(res.total, 2);
    assert.equal(res.succeeded, 2);
    assert.equal(res.failed, 0);
    assert.equal(res.progressState, "done");
    assert.equal(res.progressPct, "100%");
    assert.equal(res.hasZipButton, true);
    for (const card of res.cards) {
      assert.equal(card.ok, true);
      assert.equal(card.width, 256);
      assert.equal(card.height, 256);
      assert.ok(card.optComplete);
      assert.ok(card.downloadHref?.startsWith("blob:"));
    }

    await page.click(".result-card .mode-switch");
    assert.equal(
      await page.$eval(".result-card .viewport-frame", (el) => el.classList.contains("is-side")),
      true
    );
    await page.click(".result-card .mode-switch");
    assert.equal(
      await page.$eval(".result-card .viewport-frame", (el) => el.classList.contains("is-split")),
      true
    );

    await page.setViewportSize({ width: 390, height: 844 });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    assert.equal(hasOverflow, false, "Unexpected horizontal overflow on mobile viewport");
    await page.setViewportSize({ width: 1280, height: 900 });
    console.log("  [PASS] Thumbnail-only mode (256x256), animated progress, loupe & mobile layout");

    // 3. Dual-Output Mode ("both": Optimized Main + Thumbnail) + Parameter dirty re-run + ZIP inspection
    await page.click('.thumb-mode-pill[data-thumb-mode="both"]');
    assert.equal(
      await page.$eval("#mainResizeSection", (el) => el.classList.contains("hidden")),
      false
    );
    await page.fill("#resizeWidth", "320");
    await page.click('.thumb-pill[data-thumb="128x128-cover"]');
    await page.selectOption("#thumbOutputFormat", "force-webp");
    // Dirty notice should appear; click it to re-run without re-uploading!
    assert.equal(
      await page.$eval("#dirtyNotice", (el) => !el.classList.contains("hidden")),
      true
    );
    await page.click("#dirtyRerunBtn");
    await waitForBatchDone(page);
    await waitImagesLoaded(page);
    res = await waitForBatchDone(page);
    assert.equal(res.total, 2);
    assert.equal(res.succeeded, 2);
    assert.equal(res.failed, 0);
    for (const card of res.cards) {
      assert.equal(card.ok, true);
      assert.equal(card.mode, "both");
      assert.equal(card.width, 320);
      assert.equal(card.thumbFormat, "webp");
      assert.equal(card.thumbWidth, 128);
      assert.equal(card.thumbHeight, 128);
      assert.ok(card.optComplete);
      assert.ok(card.thumbComplete);
      assert.ok(card.thumbHref?.startsWith("blob:"));
    }

    const [dualDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#downloadZipBtn"),
    ]);
    const dualZipPath = await dualDownload.path();
    assert.ok(dualZipPath, "Dual ZIP download path was null");
    const dualUnzipped = unzipSync(new Uint8Array(fs.readFileSync(dualZipPath)));
    const dualEntries = Object.keys(dualUnzipped).sort();
    assert.equal(dualEntries.length, 4, `Expected 4 files in dual ZIP, got: ${dualEntries}`);
    assert.deepEqual(dualEntries, [
      "optimized/samples/sample-graphic.png",
      "optimized/samples/sample-photo.jpg",
      "thumbs/samples/sample-graphic_thumb.webp",
      "thumbs/samples/sample-photo_thumb.webp",
    ]);
    console.log("  [PASS] Dual-output (optimized + thumbnail) & dirty rerun & 4-file ZIP verified");

    // Reset to single-output mode for folder & codec checks
    await page.selectOption("#thumbOutputFormat", "follow");
    await page.click('.thumb-mode-pill[data-thumb-mode="none"]');
    await page.fill("#resizeWidth", "");

    // 4. Folder upload + non-image skip + single ZIP archive verification
    await page.selectOption("#outputFormat", "force-webp");
    await page.setInputFiles("#dirInput", tempDir);
    await waitForBatchDone(page);
    await waitImagesLoaded(page);
    res = await waitForBatchDone(page);
    assert.equal(res.total, 2);
    assert.equal(res.succeeded, 2);
    assert.equal(res.failed, 0);
    assert.ok(
      res.progressSubtext?.includes("1 个非图片文件"),
      `Expected skipped non-image notice, got: ${res.progressSubtext}`
    );

    const [folderDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#downloadZipBtn"),
    ]);
    const folderZipPath = await folderDownload.path();
    const folderUnzipped = unzipSync(new Uint8Array(fs.readFileSync(folderZipPath)));
    const folderEntries = Object.keys(folderUnzipped).sort();
    assert.equal(folderEntries.length, 2);
    assert.ok(folderEntries.every((name) => name.endsWith(".webp")));
    for (const entryName of folderEntries) {
      const payload = folderUnzipped[entryName];
      assert.equal(String.fromCharCode(payload[0], payload[1], payload[2], payload[3]), "RIFF");
      assert.equal(String.fromCharCode(payload[8], payload[9], payload[10], payload[11]), "WEBP");
    }
    console.log("  [PASS] Folder upload (recursive + skip non-images) & WebP ZIP verified");

    // 5. Real fixture images: Preserve Original + Balanced
    const fixtureFiles = [
      path.join(FIXTURES_DIR, "dog.jpeg"),
      path.join(FIXTURES_DIR, "sample_graphic.png"),
      path.join(FIXTURES_DIR, "sample_grid.webp"),
      path.join(FIXTURES_DIR, "sample_photo.jpg"),
    ];
    await page.selectOption("#preset", "balanced");
    await page.selectOption("#outputFormat", "preserve");
    await page.setInputFiles("#fileInput", fixtureFiles);
    await waitForBatchDone(page);
    await waitImagesLoaded(page);
    res = await waitForBatchDone(page);
    assert.equal(res.succeeded, 4);
    assert.equal(res.failed, 0);
    for (const card of res.cards) {
      assert.equal(card.ok, true);
      assert.ok(card.optimizedSize <= card.originalSize, `${card.name} bloated`);
      assert.ok(card.ssim !== null && card.ssim >= 0.92, `${card.name} SSIM too low: ${card.ssim}`);
      assert.ok(card.optComplete);
    }
    console.log("  [PASS] Batch preserve-format optimization across JPEG/PNG/WebP");

    // 6. Real browser AVIF encoding with SSIM search + re-importing AVIF
    await page.fill("#resizeWidth", "128");
    await page.selectOption("#outputFormat", "force-avif");
    await page.setInputFiles("#fileInput", [path.join(FIXTURES_DIR, "sample_photo.jpg")]);
    await waitForBatchDone(page);
    await waitImagesLoaded(page);
    res = await waitForBatchDone(page);
    assert.equal(res.succeeded, 1);
    assert.equal(res.cards[0].outputFormat, "avif");
    assert.equal(res.cards[0].width, 128);
    assert.ok(
      res.cards[0].ssim !== null && res.cards[0].ssim >= 0.92,
      `Expected browser AVIF SSIM >= 0.92, got ${res.cards[0].ssim}`
    );

    const avifBase64 = await page.evaluate(async (href) => {
      const r = await fetch(href);
      const buf = new Uint8Array(await r.arrayBuffer());
      let bin = "";
      for (const b of buf) bin += String.fromCharCode(b);
      return btoa(bin);
    }, res.cards[0].downloadHref);

    await page.fill("#resizeWidth", "");
    await page.selectOption("#outputFormat", "auto");
    await page.setInputFiles("#fileInput", [
      {
        name: "generated.avif",
        mimeType: "image/avif",
        buffer: Buffer.from(avifBase64, "base64"),
      },
    ]);
    await waitForBatchDone(page);
    await waitImagesLoaded(page);
    res = await waitForBatchDone(page);
    assert.equal(res.succeeded, 1);
    assert.equal(res.cards[0].sourceFormat, "avif");
    assert.ok(["avif", "webp"].includes(res.cards[0].outputFormat));
    console.log("  [PASS] Real browser AVIF encode (SSIM search) + AVIF decode roundtrip");

    // 7. Animated GIF -> Animated WebP + Corrupt file error isolation
    await page.selectOption("#outputFormat", "force-webp");
    await page.setInputFiles("#fileInput", [
      {
        name: "anim.gif",
        mimeType: "image/gif",
        buffer: makeAnimatedGifBuffer(),
      },
      {
        name: "corrupt.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.from([0x00, 0x01, 0x02, 0x03]),
      },
    ]);
    await waitForBatchDone(page);
    res = await waitForBatchDone(page);
    assert.equal(res.total, 2);
    assert.equal(res.succeeded, 1);
    assert.equal(res.failed, 1);
    assert.equal(res.cards[0].ok, true);
    assert.equal(res.cards[0].sourceFormat, "gif");
    assert.equal(res.cards[0].outputFormat, "webp");
    assert.equal(res.cards[1].ok, false);
    assert.ok(res.cards[1].errorText && res.cards[1].errorText.includes("失败"));
    console.log("  [PASS] Animated GIF -> WebP + per-item batch error isolation");

    // 8. Clear button resets UI
    await page.click("#clearBtn");
    const isHidden = await page.evaluate(
      () =>
        document.querySelector("#summaryBar")?.classList.contains("hidden") &&
        document.querySelector("#progressPanel")?.classList.contains("hidden") &&
        document.querySelector("#rerunBtn")?.classList.contains("hidden")
    );
    assert.equal(isHidden, true);
    console.log("  [PASS] Clear results resets UI, progress & rerun controls");

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
    assert.deepEqual(httpErrors, [], `Unexpected HTTP errors: ${httpErrors.join("; ")}`);
    console.log(">>> ALL E2E TESTS PASSED with 0 console/page/HTTP errors!");
  } finally {
    await browser.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (serverHandle) {
      serverHandle.server.close();
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
