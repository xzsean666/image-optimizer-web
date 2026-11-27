import {
  createOptimizer,
  isBrowserAvifDecodeAvailable,
  toObjectUrl,
  type MetadataPolicy,
  type OptimizationPreset,
  type OptimizeOptions,
  type OptimizeResult,
  type OutputFormatPolicy,
  type ResizeMode,
} from "image-optimizer-web";
import workerUrl from "image-optimizer-web/worker?url";
import wasmUrl from "image-optimizer-web/wasm/imgopt_wasm_bg.wasm?url";
import {
  buildZipArchive,
  collectFilesFromDrop,
  collectFilesFromInput,
  collectFilesFromPaste,
  type TaggedFile,
  type ZipSourceItem,
} from "./files.ts";

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

const badgeEl = requireEl<HTMLDivElement>("engine-badge");
const avifBadgeEl = requireEl<HTMLDivElement>("avif-badge");
const presetEl = requireEl<HTMLSelectElement>("preset");
const presetPills = Array.from(document.querySelectorAll<HTMLButtonElement>(".preset-pill"));
const qualityEl = requireEl<HTMLInputElement>("qualityTarget");
const qualityValEl = requireEl<HTMLElement>("qualityVal");
const effortEl = requireEl<HTMLInputElement>("effort");
const effortValEl = requireEl<HTMLElement>("effortVal");
const formatEl = requireEl<HTMLSelectElement>("outputFormat");

const thumbModeEl = requireEl<HTMLSelectElement>("thumbnailMode");
const thumbModePills = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".thumb-mode-pill")
);
const thumbConfigPanel = requireEl<HTMLElement>("thumbConfigPanel");
const thumbSelectEl = requireEl<HTMLSelectElement>("thumbnailPreset");
const thumbPills = Array.from(document.querySelectorAll<HTMLButtonElement>(".thumb-pill"));
const thumbActiveTag = requireEl<HTMLElement>("thumbActiveTag");
const thumbWEl = requireEl<HTMLInputElement>("thumbWidth");
const thumbHEl = requireEl<HTMLInputElement>("thumbHeight");
const thumbResizeModeEl = requireEl<HTMLSelectElement>("thumbResizeMode");
const thumbFormatEl = requireEl<HTMLSelectElement>("thumbOutputFormat");
const thumbModeHint = requireEl<HTMLElement>("thumbModeHint");
const mainResizeSection = requireEl<HTMLElement>("mainResizeSection");

const resizeWEl = requireEl<HTMLInputElement>("resizeWidth");
const resizeHEl = requireEl<HTMLInputElement>("resizeHeight");
const resizeModeEl = requireEl<HTMLSelectElement>("resizeMode");
const metaEl = requireEl<HTMLSelectElement>("metadataPolicy");
const srgbEl = requireEl<HTMLInputElement>("convertToSrgb");
const dirtyNotice = requireEl<HTMLElement>("dirtyNotice");
const dirtyRerunBtn = requireEl<HTMLButtonElement>("dirtyRerunBtn");

const dropzone = requireEl<HTMLElement>("dropzone");
const fileInput = requireEl<HTMLInputElement>("fileInput");
const dirInput = requireEl<HTMLInputElement>("dirInput");
const pickBtn = requireEl<HTMLButtonElement>("pickBtn");
const pickDirBtn = requireEl<HTMLButtonElement>("pickDirBtn");
const sampleBtn = requireEl<HTMLButtonElement>("sampleBtn");
const rerunBtn = requireEl<HTMLButtonElement>("rerunBtn");
const clearBtn = requireEl<HTMLButtonElement>("clearBtn");

const progressPanel = requireEl<HTMLElement>("progressPanel");
const progressLabel = requireEl<HTMLElement>("progressLabel");
const progressCount = requireEl<HTMLElement>("progressCount");
const progressPct = requireEl<HTMLElement>("progressPct");
const progressTrack = requireEl<HTMLElement>("progressTrack");
const progressFill = requireEl<HTMLElement>("progressFill");
const progressSubtext = requireEl<HTMLElement>("progressSubtext");
const cancelBtn = requireEl<HTMLButtonElement>("cancelBtn");
const summaryBar = requireEl<HTMLElement>("summaryBar");
const resultsEl = requireEl<HTMLElement>("results");

type ThumbnailOutputMode = "none" | "both" | "only";
type ThumbnailPresetKey =
  | "128x128-cover"
  | "256x256-cover"
  | "400x400-cover"
  | "640x640-contain"
  | "320x180-cover"
  | "custom";

const presetDefaults: Record<OptimizationPreset, { q: string; eff: string }> = {
  balanced: { q: "0.92", eff: "4" },
  maximum: { q: "0.97", eff: "6" },
  aggressive: { q: "0.85", eff: "3" },
};

const thumbnailConfigs: Record<
  Exclude<ThumbnailPresetKey, "custom">,
  { width: number; height: number; mode: ResizeMode }
> = {
  "128x128-cover": { width: 128, height: 128, mode: "cover" },
  "256x256-cover": { width: 256, height: 256, mode: "cover" },
  "400x400-cover": { width: 400, height: 400, mode: "cover" },
  "640x640-contain": { width: 640, height: 640, mode: "contain" },
  "320x180-cover": { width: 320, height: 180, mode: "cover" },
};

const activeObjectUrls: string[] = [];
let latestZipItems: ZipSourceItem[] = [];
let lastInputFiles: TaggedFile[] = [];
let lastSkippedNonImages = 0;
let activeAbortController: AbortController | null = null;
let isProcessing = false;

function markDirtyIfHasFiles(): void {
  if (lastInputFiles.length > 0 && !isProcessing) {
    dirtyNotice.classList.remove("hidden");
  }
}

function updateThumbBadge(): void {
  const mode = thumbModeEl.value as ThumbnailOutputMode;
  if (mode === "none") {
    thumbActiveTag.classList.add("hidden");
    return;
  }
  const w = Math.max(16, Number(thumbWEl.value) || 256);
  const h = Math.max(16, Number(thumbHEl.value) || 256);
  thumbActiveTag.textContent = mode === "both" ? `双输出 ${w}×${h}` : `仅缩略图 ${w}×${h}`;
  thumbActiveTag.classList.remove("hidden");
}

function syncThumbModeUI(mode: ThumbnailOutputMode): void {
  thumbModeEl.value = mode;
  for (const pill of thumbModePills) {
    const active = pill.dataset.thumbMode === mode;
    pill.classList.toggle("is-active", active);
    pill.setAttribute("aria-pressed", String(active));
  }

  thumbConfigPanel.classList.toggle("hidden", mode === "none");
  mainResizeSection.classList.toggle("hidden", mode === "only");

  if (mode === "both") {
    thumbModeHint.innerHTML =
      "同时输出主图与缩略图；ZIP 将自动分为 <code>optimized/</code> 与 <code>thumbs/</code> 目录";
  } else if (mode === "only") {
    thumbModeHint.textContent = "仅输出缩略图（主图缩放设置已自动折叠）";
  }
  updateThumbBadge();
}

function syncThumbPresetUI(key: ThumbnailPresetKey, updateInputs: boolean): void {
  thumbSelectEl.value = key;
  for (const pill of thumbPills) {
    const active = pill.dataset.thumb === key;
    pill.classList.toggle("is-active", active);
    pill.setAttribute("aria-pressed", String(active));
  }
  if (key !== "custom" && updateInputs) {
    const cfg = thumbnailConfigs[key];
    thumbWEl.value = String(cfg.width);
    thumbHEl.value = String(cfg.height);
    thumbResizeModeEl.value = cfg.mode;
  }
  updateThumbBadge();
}

function syncPresetUI(preset: OptimizationPreset): void {
  const defaults = presetDefaults[preset];
  if (defaults) {
    qualityEl.value = defaults.q;
    qualityValEl.textContent = defaults.q;
    effortEl.value = defaults.eff;
    effortValEl.textContent = defaults.eff;
  }
  for (const pill of presetPills) {
    const active = pill.dataset.preset === preset;
    pill.classList.toggle("is-active", active);
    pill.setAttribute("aria-pressed", String(active));
  }
}

presetEl.addEventListener("change", () => {
  syncPresetUI(presetEl.value as OptimizationPreset);
  markDirtyIfHasFiles();
});

for (const pill of presetPills) {
  pill.addEventListener("click", () => {
    const preset = pill.dataset.preset as OptimizationPreset | undefined;
    if (!preset) return;
    presetEl.value = preset;
    syncPresetUI(preset);
    markDirtyIfHasFiles();
  });
}

thumbModeEl.addEventListener("change", () => {
  syncThumbModeUI(thumbModeEl.value as ThumbnailOutputMode);
  markDirtyIfHasFiles();
});

for (const pill of thumbModePills) {
  pill.addEventListener("click", () => {
    const mode = pill.dataset.thumbMode as ThumbnailOutputMode | undefined;
    if (!mode) return;
    syncThumbModeUI(mode);
    markDirtyIfHasFiles();
  });
}

thumbSelectEl.addEventListener("change", () => {
  syncThumbPresetUI(thumbSelectEl.value as ThumbnailPresetKey, true);
  markDirtyIfHasFiles();
});

for (const pill of thumbPills) {
  pill.addEventListener("click", () => {
    const key = pill.dataset.thumb as ThumbnailPresetKey | undefined;
    if (!key) return;
    syncThumbPresetUI(key, true);
    markDirtyIfHasFiles();
  });
}

for (const el of [thumbWEl, thumbHEl, thumbResizeModeEl]) {
  el.addEventListener("input", () => {
    syncThumbPresetUI("custom", false);
    markDirtyIfHasFiles();
  });
  el.addEventListener("change", () => {
    syncThumbPresetUI("custom", false);
    markDirtyIfHasFiles();
  });
}

qualityEl.addEventListener("input", () => {
  qualityValEl.textContent = Number(qualityEl.value).toFixed(2);
  markDirtyIfHasFiles();
});

effortEl.addEventListener("input", () => {
  effortValEl.textContent = effortEl.value;
  markDirtyIfHasFiles();
});

for (const el of [formatEl, thumbFormatEl, resizeWEl, resizeHEl, resizeModeEl, metaEl, srgbEl]) {
  el.addEventListener("change", markDirtyIfHasFiles);
  el.addEventListener("input", markDirtyIfHasFiles);
}

const optimizer = createOptimizer({
  workerUrl,
  wasmSource: wasmUrl,
});

function revokeActiveUrls(): void {
  while (activeObjectUrls.length > 0) {
    const url = activeObjectUrls.pop();
    if (url) URL.revokeObjectURL(url);
  }
}

function trackUrl(url: string): string {
  activeObjectUrls.push(url);
  return url;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatSavingsText(res: OptimizeResult): string {
  if (res.savingsBytes <= 0) {
    return "已最优 (0% 膨胀保护)";
  }
  const pct = (res.savingsRatio * 100).toFixed(1);
  return `-${formatBytes(res.savingsBytes)} (${pct}%)`;
}

function setBadge(el: HTMLElement, stateClass: string, text: string): void {
  el.className = `telemetry-pill ${stateClass}`;
  const textNode = el.querySelector(".pill-text");
  if (textNode) {
    textNode.textContent = text;
  } else {
    el.textContent = text;
  }
}

function setProcessingUi(active: boolean): void {
  isProcessing = active;
  dropzone.classList.toggle("is-processing", active);
  pickBtn.disabled = active;
  pickDirBtn.disabled = active;
  sampleBtn.disabled = active;
  rerunBtn.disabled = active;
  cancelBtn.classList.toggle("hidden", !active);
}

function showScanningProgress(label: string): void {
  progressPanel.classList.remove("hidden", "is-done");
  progressPanel.classList.add("is-running", "is-indeterminate");
  progressPanel.dataset.state = "scanning";
  progressLabel.textContent = label;
  progressCount.textContent = "…";
  progressPct.textContent = "扫描中";
  progressTrack.setAttribute("aria-valuenow", "0");
  progressFill.style.width = "38%";
  progressSubtext.textContent = "正在读取文件与目录结构，准备分发至 Web Worker 池...";
}

function updateProcessingProgress(
  completed: number,
  total: number,
  succeeded: number,
  failed: number,
  latestName?: string
): void {
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  progressPanel.classList.remove("hidden", "is-done", "is-indeterminate");
  progressPanel.classList.add("is-running");
  progressPanel.dataset.state = "running";
  progressLabel.textContent =
    completed === 0
      ? `正在压缩处理 (${total} 项任务)...`
      : `正在处理中 (${succeeded} 完成${failed > 0 ? ` · ${failed} 失败` : ""})`;
  progressCount.textContent = `${completed}/${total}`;
  progressPct.textContent = `${pct}%`;
  progressTrack.setAttribute("aria-valuenow", String(pct));
  progressFill.style.width = `${Math.max(pct, completed === 0 ? 6 : pct)}%`;
  progressSubtext.textContent = latestName
    ? `最近完成: ${latestName}`
    : "WASM Worker 池并行计算中（SSIM 感知寻优 / 缩放 / 编码）...";
}

function finishProgress(
  total: number,
  succeeded: number,
  failed: number,
  elapsedMillis: number,
  skippedNonImages: number
): void {
  progressPanel.classList.remove("hidden", "is-running", "is-indeterminate");
  progressPanel.classList.add("is-done");
  progressPanel.dataset.state = "done";
  progressLabel.textContent =
    failed > 0
      ? `处理完成：${succeeded} 项成功，${failed} 项失败`
      : `全部处理完成（共 ${succeeded} 项输出）`;
  progressCount.textContent = `${total}/${total}`;
  progressPct.textContent = "100%";
  progressTrack.setAttribute("aria-valuenow", "100");
  progressFill.style.width = "100%";
  progressSubtext.textContent =
    skippedNonImages > 0
      ? `总耗时 ${elapsedMillis} ms · 已自动跳过文件夹内 ${skippedNonImages} 个非图片文件`
      : `总耗时 ${elapsedMillis} ms · 纯本地浏览器计算完成`;
}

function showStatusNotice(title: string, subtext: string, state: string): void {
  progressPanel.classList.remove("hidden", "is-running", "is-indeterminate");
  progressPanel.classList.add("is-done");
  progressPanel.dataset.state = state;
  progressLabel.textContent = title;
  progressCount.textContent = "0/0";
  progressPct.textContent = state === "aborted" ? "已停止" : "0%";
  progressFill.style.width = "0%";
  progressSubtext.textContent = subtext;
}

function getMainOptions(signal?: AbortSignal): OptimizeOptions {
  const rw = resizeWEl.value ? Number(resizeWEl.value) : null;
  const rh = resizeHEl.value ? Number(resizeHEl.value) : null;
  return {
    preset: presetEl.value as OptimizationPreset,
    qualityTarget: Number(qualityEl.value),
    effort: Number(effortEl.value),
    outputFormat: formatEl.value as OutputFormatPolicy,
    metadataPolicy: metaEl.value as MetadataPolicy,
    convertToSrgb: srgbEl.checked,
    resizeWidth: rw && rw > 0 ? rw : null,
    resizeHeight: rh && rh > 0 ? rh : null,
    resizeMode: resizeModeEl.value as ResizeMode,
    signal,
  };
}

function getThumbOptions(signal?: AbortSignal): OptimizeOptions {
  const tw = Math.max(16, Number(thumbWEl.value) || 256);
  const th = Math.max(16, Number(thumbHEl.value) || 256);
  const thumbFmt =
    thumbFormatEl.value === "follow"
      ? (formatEl.value as OutputFormatPolicy)
      : (thumbFormatEl.value as OutputFormatPolicy);
  return {
    preset: presetEl.value as OptimizationPreset,
    qualityTarget: Number(qualityEl.value),
    effort: Number(effortEl.value),
    outputFormat: thumbFmt,
    metadataPolicy: metaEl.value as MetadataPolicy,
    convertToSrgb: srgbEl.checked,
    resizeWidth: tw,
    resizeHeight: th,
    resizeMode: thumbResizeModeEl.value as ResizeMode,
    signal,
  };
}

async function initEngineCheck(): Promise<void> {
  const avifSupported = isBrowserAvifDecodeAvailable();
  setBadge(
    avifBadgeEl,
    avifSupported ? "pill-ready" : "pill-muted",
    avifSupported ? "AVIF 解码: 浏览器就绪" : "AVIF 解码: 不可用"
  );

  try {
    const probeSha = await optimizer.computeSha256(new Uint8Array([105, 109, 103, 111, 112, 116]));
    if (probeSha.length !== 64) {
      throw new Error("Unexpected SHA-256 length from WASM worker");
    }
    setBadge(badgeEl, "pill-ready", "Worker + WASM Ready");
    badgeEl.dataset.status = "ready";
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    setBadge(badgeEl, "pill-error", `Init Failed: ${msg}`);
    badgeEl.dataset.status = "error";
  }
}

function triggerZipDownload(): void {
  if (latestZipItems.length === 0) return;
  const zipBtn = document.getElementById("downloadZipBtn") as HTMLButtonElement | null;
  if (zipBtn) {
    zipBtn.disabled = true;
    zipBtn.textContent = "正在打包 ZIP...";
  }

  try {
    const zipBlob = buildZipArchive(latestZipItems);
    const zipUrl = trackUrl(URL.createObjectURL(zipBlob));
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const link = document.createElement("a");
    link.href = zipUrl;
    link.download = `optimized-images-${stamp}.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    if (zipBtn) {
      zipBtn.disabled = false;
      zipBtn.textContent = `已打包下载 (${latestZipItems.length} 个文件 · ${formatBytes(zipBlob.size)})`;
    }
  } catch (err) {
    if (zipBtn) {
      zipBtn.disabled = false;
      zipBtn.textContent = `打包失败: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

function attachLoupeListeners(card: HTMLElement): void {
  const viewport = card.querySelector<HTMLElement>(".viewport-frame");
  const slider = card.querySelector<HTMLInputElement>(".loupe-slider");
  const modeBtn = card.querySelector<HTMLButtonElement>(".mode-switch");

  slider?.addEventListener("input", () => {
    viewport?.style.setProperty("--split", `${slider.value}%`);
  });

  modeBtn?.addEventListener("click", () => {
    if (!viewport || !modeBtn) return;
    const isSplit = viewport.classList.contains("is-split");
    viewport.classList.toggle("is-split", !isSplit);
    viewport.classList.toggle("is-side", isSplit);
    modeBtn.dataset.mode = isSplit ? "side" : "split";
    modeBtn.textContent = isSplit ? "滑块对比" : "并排对比";
  });
}

async function processTaggedFiles(
  taggedFiles: TaggedFile[],
  skippedNonImages = 0
): Promise<void> {
  if (taggedFiles.length === 0) {
    if (skippedNonImages > 0) {
      showStatusNotice(
        `文件夹内未找到支持的图片（已跳过 ${skippedNonImages} 个非图片文件）`,
        "支持 JPG / PNG / WebP / AVIF / GIF 图片或包含这些图片的文件夹",
        "empty"
      );
    }
    return;
  }

  lastInputFiles = taggedFiles;
  lastSkippedNonImages = skippedNonImages;
  dirtyNotice.classList.add("hidden");
  rerunBtn.classList.remove("hidden");
  clearBtn.classList.remove("hidden");

  revokeActiveUrls();
  latestZipItems = [];
  resultsEl.innerHTML = "";
  summaryBar.classList.add("hidden");

  const abortController = new AbortController();
  activeAbortController = abortController;
  setProcessingUi(true);

  const thumbMode = thumbModeEl.value as ThumbnailOutputMode;
  const mainOpts = getMainOptions(abortController.signal);
  const thumbOpts = getThumbOptions(abortController.signal);

  const batchInputs =
    thumbMode === "both"
      ? taggedFiles.flatMap((item, i) => [
          { id: `${i}:main`, name: `主图 · ${item.relativePath}`, input: item.file, options: mainOpts },
          { id: `${i}:thumb`, name: `缩略图 · ${item.relativePath}`, input: item.file, options: thumbOpts },
        ])
      : taggedFiles.map((item, i) => ({
          id: `${i}:single`,
          name: item.relativePath,
          input: item.file,
          options: thumbMode === "only" ? thumbOpts : mainOpts,
        }));

  updateProcessingProgress(0, batchInputs.length, 0, 0);
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));

  try {
    const batch = await optimizer.optimizeBatch(batchInputs, {}, (prog) => {
      updateProcessingProgress(
        prog.completed,
        prog.total,
        prog.succeeded,
        prog.failed,
        prog.latest.name
      );
    });

    if (thumbMode === "both") {
      let sourceOkCount = 0;
      let sourceFailCount = 0;
      let totalOrigBytes = 0;
      let totalMainBytes = 0;
      let totalThumbBytes = 0;

      taggedFiles.forEach((source, idx) => {
        const mainItem = batch.items[idx * 2];
        const thumbItem = batch.items[idx * 2 + 1];
        const card = document.createElement("article");
        card.className = "result-card";
        card.style.animationDelay = `${Math.min(idx * 45, 280)}ms`;

        if (!mainItem?.ok || !thumbItem?.ok) {
          sourceFailCount++;
          const errMsg = !mainItem?.ok
            ? mainItem?.error.message || "Main optimization failed"
            : !thumbItem?.ok
              ? thumbItem?.error.message || "Thumbnail optimization failed"
              : "Optimization failed";
          card.dataset.ok = "false";
          card.dataset.name = source.relativePath;
          card.innerHTML = `
            <div class="result-top">
              <div class="result-title-wrap">
                <strong class="result-name">${escapeHtml(source.relativePath)}</strong>
              </div>
            </div>
            <div class="error">失败: ${escapeHtml(errMsg)}</div>
          `;
          resultsEl.appendChild(card);
          return;
        }

        sourceOkCount++;
        const mainRes = mainItem.result;
        const thumbRes = thumbItem.result;
        totalOrigBytes += mainRes.originalSize;
        totalMainBytes += mainRes.byteSize;
        totalThumbBytes += thumbRes.byteSize;

        latestZipItems.push(
          {
            relativePath: source.relativePath,
            extension: mainRes.extension,
            bytes: mainRes.bytes,
            folderPrefix: "optimized",
          },
          {
            relativePath: source.relativePath,
            extension: thumbRes.extension,
            bytes: thumbRes.bytes,
            folderPrefix: "thumbs",
            suffix: "_thumb",
          }
        );

        const origUrl = trackUrl(URL.createObjectURL(source.file));
        const mainUrl = trackUrl(toObjectUrl(mainRes));
        const thumbUrl = trackUrl(toObjectUrl(thumbRes));
        const mainSsim = mainRes.qualityScore !== null ? mainRes.qualityScore.toFixed(4) : "N/A";
        const thumbSsim = thumbRes.qualityScore !== null ? thumbRes.qualityScore.toFixed(4) : "N/A";
        const baseName = source.relativePath.split("/").pop() || source.relativePath;
        const stem = baseName.replace(/\.[^.]+$/, "");

        card.dataset.ok = "true";
        card.dataset.mode = "both";
        card.dataset.name = source.relativePath;
        card.dataset.sourceFormat = mainRes.profile.format;
        card.dataset.outputFormat = mainRes.format;
        card.dataset.originalSize = String(mainRes.originalSize);
        card.dataset.optimizedSize = String(mainRes.byteSize);
        card.dataset.width = String(mainRes.dimensions.width);
        card.dataset.height = String(mainRes.dimensions.height);
        card.dataset.ssim = mainRes.qualityScore !== null ? String(mainRes.qualityScore) : "";
        card.dataset.thumbFormat = thumbRes.format;
        card.dataset.thumbWidth = String(thumbRes.dimensions.width);
        card.dataset.thumbHeight = String(thumbRes.dimensions.height);
        card.dataset.thumbSize = String(thumbRes.byteSize);

        card.innerHTML = `
          <div class="result-top">
            <div class="result-title-wrap">
              <strong class="result-name" title="${escapeHtml(source.relativePath)}">${escapeHtml(source.relativePath)}</strong>
              <div class="result-route">
                <span>${escapeHtml(mainRes.profile.format.toUpperCase())}</span>
                <span>→</span>
                <span class="fmt-tag">${escapeHtml(mainRes.format.toUpperCase())}</span>
                <span class="dual-tag">双输出</span>
              </div>
            </div>
            <div class="result-actions">
              <button type="button" class="mode-switch" data-mode="split" aria-label="切换对比视图">并排对比</button>
              <a class="btn btn-primary btn-sm download-main" href="${mainUrl}" download="${escapeHtml(stem)}.${escapeHtml(mainRes.extension)}">下载主图 .${escapeHtml(mainRes.extension)}</a>
            </div>
          </div>

          <div class="viewport-frame is-split">
            <div class="preview-pane preview-pane-orig">
              <span class="pane-tag">原图 · ${formatBytes(mainRes.originalSize)}</span>
              <img class="preview-orig" src="${origUrl}" alt="Original ${escapeHtml(source.relativePath)}" />
            </div>
            <div class="preview-pane preview-pane-opt">
              <span class="pane-tag">主图 · ${formatBytes(mainRes.byteSize)}</span>
              <img class="preview-opt" src="${mainUrl}" alt="Optimized ${escapeHtml(source.relativePath)}" />
            </div>
            <div class="loupe-divider" aria-hidden="true">
              <span class="loupe-knob">⇄</span>
            </div>
            <input class="loupe-slider" type="range" min="0" max="100" value="50" aria-label="拖动对比原图与压缩主图" />
          </div>

          <div class="spec-matrix">
            <div class="spec-item">
              <span class="spec-label">主图尺寸</span>
              <span class="spec-val">${mainRes.profile.dimensions.width}×${mainRes.profile.dimensions.height} → ${mainRes.dimensions.width}×${mainRes.dimensions.height}</span>
            </div>
            <div class="spec-item">
              <span class="spec-label">主图体积</span>
              <span class="spec-val is-mint">${formatSavingsText(mainRes)}</span>
            </div>
            <div class="spec-item">
              <span class="spec-label">主图 SSIM</span>
              <span class="spec-val">${mainSsim}</span>
            </div>
          </div>

          <div class="thumb-companion">
            <div class="thumb-preview-box">
              <img class="preview-thumb" src="${thumbUrl}" alt="Thumbnail ${escapeHtml(source.relativePath)}" />
            </div>
            <div class="thumb-companion-info">
              <span class="thumb-companion-title">同步缩略图 · ${escapeHtml(thumbRes.format.toUpperCase())}</span>
              <span class="thumb-companion-meta">${thumbRes.dimensions.width}×${thumbRes.dimensions.height} · ${formatBytes(thumbRes.byteSize)} · SSIM ${thumbSsim}</span>
            </div>
            <a class="btn btn-mint btn-sm download-thumb" href="${thumbUrl}" download="${escapeHtml(stem)}_thumb.${escapeHtml(thumbRes.extension)}">下载缩略图 .${escapeHtml(thumbRes.extension)}</a>
          </div>
        `;

        attachLoupeListeners(card);
        resultsEl.appendChild(card);
      });

      finishProgress(
        batch.total,
        batch.succeeded,
        batch.failed,
        batch.elapsedMillis,
        skippedNonImages
      );

      const mainSavings = totalOrigBytes - totalMainBytes;
      const ratioPct =
        totalOrigBytes > 0 ? ((mainSavings / totalOrigBytes) * 100).toFixed(1) : "0.0";

      summaryBar.classList.remove("hidden");
      summaryBar.dataset.state = "done";
      summaryBar.dataset.total = String(taggedFiles.length);
      summaryBar.dataset.succeeded = String(sourceOkCount);
      summaryBar.dataset.failed = String(sourceFailCount);
      summaryBar.innerHTML = `
        <div class="telemetry-cell">
          <span class="telemetry-cell-label">原图完成</span>
          <span class="telemetry-cell-val">${sourceOkCount}/${taggedFiles.length} 张</span>
        </div>
        <div class="telemetry-cell">
          <span class="telemetry-cell-label">原始总计</span>
          <span class="telemetry-cell-val">${formatBytes(totalOrigBytes)}</span>
        </div>
        <div class="telemetry-cell">
          <span class="telemetry-cell-label">主图输出</span>
          <span class="telemetry-cell-val is-mint">${formatBytes(totalMainBytes)} (-${ratioPct}%)</span>
        </div>
        <div class="telemetry-cell">
          <span class="telemetry-cell-label">缩略图总计</span>
          <span class="telemetry-cell-val">${formatBytes(totalThumbBytes)}</span>
        </div>
        <div class="telemetry-cell">
          <span class="telemetry-cell-label">总耗时</span>
          <span class="telemetry-cell-val">${batch.elapsedMillis} ms</span>
        </div>
        ${
          latestZipItems.length > 0
            ? `<div class="telemetry-action-cell">
                <button id="downloadZipBtn" type="button" class="btn btn-mint btn-sm">
                  打包下载 ZIP (${latestZipItems.length} 个文件)
                </button>
              </div>`
            : ""
        }
      `;

      document.getElementById("downloadZipBtn")?.addEventListener("click", triggerZipDownload);
      return;
    }

    // Single output mode ("none" or "only")
    finishProgress(
      batch.total,
      batch.succeeded,
      batch.failed,
      batch.elapsedMillis,
      skippedNonImages
    );

    const ratioPct =
      batch.totalOriginalBytes > 0
        ? ((batch.totalSavedBytes / batch.totalOriginalBytes) * 100).toFixed(1)
        : "0.0";

    summaryBar.classList.remove("hidden");
    summaryBar.dataset.state = "done";
    summaryBar.dataset.total = String(batch.total);
    summaryBar.dataset.succeeded = String(batch.succeeded);
    summaryBar.dataset.failed = String(batch.failed);
    summaryBar.innerHTML = `
      <div class="telemetry-cell">
        <span class="telemetry-cell-label">已完成</span>
        <span class="telemetry-cell-val">${batch.succeeded}/${batch.total} 张</span>
      </div>
      <div class="telemetry-cell">
        <span class="telemetry-cell-label">原始总计</span>
        <span class="telemetry-cell-val">${formatBytes(batch.totalOriginalBytes)}</span>
      </div>
      <div class="telemetry-cell">
        <span class="telemetry-cell-label">输出总计</span>
        <span class="telemetry-cell-val">${formatBytes(batch.totalOptimizedBytes)}</span>
      </div>
      <div class="telemetry-cell">
        <span class="telemetry-cell-label">净节省体积</span>
        <span class="telemetry-cell-val is-mint">-${formatBytes(batch.totalSavedBytes)} (${ratioPct}%)</span>
      </div>
      <div class="telemetry-cell">
        <span class="telemetry-cell-label">总耗时</span>
        <span class="telemetry-cell-val">${batch.elapsedMillis} ms</span>
      </div>
      ${
        batch.succeeded > 0
          ? `<div class="telemetry-action-cell">
              <button id="downloadZipBtn" type="button" class="btn btn-mint btn-sm">
                打包下载 ZIP (${batch.succeeded} 张)
              </button>
            </div>`
          : ""
      }
    `;

    document.getElementById("downloadZipBtn")?.addEventListener("click", triggerZipDownload);

    batch.items.forEach((item, idx) => {
      const source = taggedFiles[item.index];
      const card = document.createElement("article");
      card.className = "result-card";
      card.style.animationDelay = `${Math.min(idx * 45, 280)}ms`;

      if (!item.ok || !source) {
        card.dataset.ok = "false";
        card.innerHTML = `
          <div class="result-top">
            <div class="result-title-wrap">
              <strong class="result-name">${escapeHtml(item.name || "Unknown")}</strong>
            </div>
          </div>
          <div class="error">失败: ${escapeHtml(item.ok ? "Missing source file" : item.error.message)}</div>
        `;
        resultsEl.appendChild(card);
        return;
      }

      const r = item.result;
      latestZipItems.push({
        relativePath: source.relativePath,
        extension: r.extension,
        bytes: r.bytes,
      });

      const origUrl = trackUrl(URL.createObjectURL(source.file));
      const outUrl = trackUrl(toObjectUrl(r));
      const ssimText = r.qualityScore !== null ? r.qualityScore.toFixed(4) : "N/A";
      const baseName = source.relativePath.split("/").pop() || source.relativePath;
      const stem = baseName.replace(/\.[^.]+$/, "");

      card.dataset.ok = "true";
      card.dataset.mode = thumbMode;
      card.dataset.name = source.relativePath;
      card.dataset.sourceFormat = r.profile.format;
      card.dataset.outputFormat = r.format;
      card.dataset.originalSize = String(r.originalSize);
      card.dataset.optimizedSize = String(r.byteSize);
      card.dataset.width = String(r.dimensions.width);
      card.dataset.height = String(r.dimensions.height);
      card.dataset.ssim = r.qualityScore !== null ? String(r.qualityScore) : "";

      card.innerHTML = `
        <div class="result-top">
          <div class="result-title-wrap">
            <strong class="result-name" title="${escapeHtml(source.relativePath)}">${escapeHtml(source.relativePath)}</strong>
            <div class="result-route">
              <span>${escapeHtml(r.profile.format.toUpperCase())}</span>
              <span>→</span>
              <span class="fmt-tag">${escapeHtml(r.format.toUpperCase())}</span>
              ${thumbMode === "only" ? `<span class="dual-tag">缩略图</span>` : ""}
            </div>
          </div>
          <div class="result-actions">
            <button type="button" class="mode-switch" data-mode="split" aria-label="切换对比视图">并排对比</button>
            <a class="btn btn-primary btn-sm" href="${outUrl}" download="${escapeHtml(stem)}.${escapeHtml(r.extension)}">下载 .${escapeHtml(r.extension)}</a>
          </div>
        </div>

        <div class="viewport-frame is-split">
          <div class="preview-pane preview-pane-orig">
            <span class="pane-tag">原图 · ${formatBytes(r.originalSize)}</span>
            <img class="preview-orig" src="${origUrl}" alt="Original ${escapeHtml(source.relativePath)}" />
          </div>
          <div class="preview-pane preview-pane-opt">
            <span class="pane-tag">${thumbMode === "only" ? "缩略图" : "优化后"} · ${formatBytes(r.byteSize)}</span>
            <img class="preview-opt" src="${outUrl}" alt="Optimized ${escapeHtml(source.relativePath)}" />
          </div>
          <div class="loupe-divider" aria-hidden="true">
            <span class="loupe-knob">⇄</span>
          </div>
          <input class="loupe-slider" type="range" min="0" max="100" value="50" aria-label="拖动对比原图与压缩图" />
        </div>

        <div class="spec-matrix">
          <div class="spec-item">
            <span class="spec-label">尺寸变化</span>
            <span class="spec-val">${r.profile.dimensions.width}×${r.profile.dimensions.height} → ${r.dimensions.width}×${r.dimensions.height}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">体积节省</span>
            <span class="spec-val is-mint">${formatSavingsText(r)}</span>
          </div>
          <div class="spec-item">
            <span class="spec-label">画质 SSIM</span>
            <span class="spec-val">${ssimText}</span>
          </div>
        </div>
      `;

      attachLoupeListeners(card);
      resultsEl.appendChild(card);
    });
  } catch (err) {
    if (abortController.signal.aborted) {
      showStatusNotice(
        "已停止当前批处理",
        "可随时点击「重新处理当前批次」或重新拖入图片继续",
        "aborted"
      );
    } else {
      showStatusNotice(
        `处理中断: ${err instanceof Error ? err.message : String(err)}`,
        "请检查输入文件或参数设置后重试",
        "error"
      );
    }
  } finally {
    if (activeAbortController === abortController) {
      activeAbortController = null;
    }
    setProcessingUi(false);
  }
}

async function createSampleFiles(): Promise<TaggedFile[]> {
  const renderCanvasFile = async (
    filename: string,
    mime: string,
    quality?: number
  ): Promise<TaggedFile> => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 320;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");

    const grad = ctx.createLinearGradient(0, 0, 480, 320);
    grad.addColorStop(0, "#111317");
    grad.addColorStop(0.5, "#ff4d1c");
    grad.addColorStop(1, "#10e89a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 480, 320);

    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 === 0 ? "rgba(245,242,235,0.22)" : "rgba(13,14,16,0.28)";
      ctx.beginPath();
      ctx.arc(40 + i * 28, 160 + Math.sin(i) * 70, 26, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#f5f2eb";
    ctx.font = "bold 26px sans-serif";
    ctx.fillText("IMAGE OPTIMIZER LAB", 88, 168);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob failed"))),
        mime,
        quality
      );
    });
    const file = new File([blob], filename, { type: mime });
    return { file, relativePath: `samples/${filename}` };
  };

  return Promise.all([
    renderCanvasFile("sample-photo.jpg", "image/jpeg", 0.96),
    renderCanvasFile("sample-graphic.png", "image/png"),
  ]);
}

pickBtn.addEventListener("click", () => fileInput.click());
pickDirBtn.addEventListener("click", () => dirInput.click());

fileInput.addEventListener("change", (e) => {
  const target = e.target as HTMLInputElement;
  const collected = collectFilesFromInput(target.files, false);
  target.value = "";
  void processTaggedFiles(collected.files, collected.skippedCount);
});

dirInput.addEventListener("change", (e) => {
  const target = e.target as HTMLInputElement;
  showScanningProgress("正在扫描所选文件夹...");
  const collected = collectFilesFromInput(target.files, true);
  target.value = "";
  void processTaggedFiles(collected.files, collected.skippedCount);
});

sampleBtn.addEventListener("click", async () => {
  showScanningProgress("正在生成内置示例图像...");
  const samples = await createSampleFiles();
  await processTaggedFiles(samples, 0);
});

function rerunCurrentBatch(): void {
  if (lastInputFiles.length === 0 || isProcessing) return;
  void processTaggedFiles(lastInputFiles, lastSkippedNonImages);
}

rerunBtn.addEventListener("click", rerunCurrentBatch);
dirtyRerunBtn.addEventListener("click", rerunCurrentBatch);

cancelBtn.addEventListener("click", () => {
  activeAbortController?.abort();
});

clearBtn.addEventListener("click", () => {
  revokeActiveUrls();
  latestZipItems = [];
  lastInputFiles = [];
  lastSkippedNonImages = 0;
  resultsEl.innerHTML = "";
  summaryBar.classList.add("hidden");
  progressPanel.classList.add("hidden");
  rerunBtn.classList.add("hidden");
  clearBtn.classList.add("hidden");
  dirtyNotice.classList.add("hidden");
  fileInput.value = "";
  dirInput.value = "";
});

dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
dropzone.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  showScanningProgress("正在读取拖入的文件 / 文件夹...");
  const collected = await collectFilesFromDrop(e.dataTransfer);
  await processTaggedFiles(collected.files, collected.skippedCount);
});

window.addEventListener("paste", (e) => {
  if (isProcessing) return;
  const activeTag = document.activeElement?.tagName;
  if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
  const pasted = collectFilesFromPaste(e.clipboardData);
  if (pasted.length > 0) {
    e.preventDefault();
    void processTaggedFiles(pasted, 0);
  }
});

window.addEventListener("beforeunload", () => {
  revokeActiveUrls();
  optimizer.dispose();
});

syncPresetUI(presetEl.value as OptimizationPreset);
syncThumbModeUI(thumbModeEl.value as ThumbnailOutputMode);
syncThumbPresetUI(thumbSelectEl.value as ThumbnailPresetKey, true);
void initEngineCheck();
