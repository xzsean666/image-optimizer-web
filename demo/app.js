import { createOptimizer, toObjectUrl } from "../dist/index.js";

const badgeEl = document.getElementById("engine-badge");
const presetEl = document.getElementById("preset");
const qualityEl = document.getElementById("qualityTarget");
const qualityValEl = document.getElementById("qualityVal");
const effortEl = document.getElementById("effort");
const effortValEl = document.getElementById("effortVal");
const formatEl = document.getElementById("outputFormat");
const resizeWEl = document.getElementById("resizeWidth");
const resizeHEl = document.getElementById("resizeHeight");
const resizeModeEl = document.getElementById("resizeMode");
const metaEl = document.getElementById("metadataPolicy");
const srgbEl = document.getElementById("convertToSrgb");
const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("fileInput");
const pickBtn = document.getElementById("pickBtn");
const summaryBar = document.getElementById("summaryBar");
const resultsEl = document.getElementById("results");

const presetDefaults = {
  balanced: { q: "0.92", eff: "4" },
  maximum: { q: "0.97", eff: "6" },
  aggressive: { q: "0.85", eff: "3" },
};

presetEl.addEventListener("change", () => {
  const d = presetDefaults[presetEl.value];
  if (d) {
    qualityEl.value = d.q;
    qualityValEl.textContent = d.q;
    effortEl.value = d.eff;
    effortValEl.textContent = d.eff;
  }
});

qualityEl.addEventListener("input", () => {
  qualityValEl.textContent = Number(qualityEl.value).toFixed(2);
});

effortEl.addEventListener("input", () => {
  effortValEl.textContent = effortEl.value;
});

const optimizer = createOptimizer({
  workerUrl: new URL("../dist/worker.js", import.meta.url),
  wasmSource: new URL("../wasm/imgopt_wasm_bg.wasm", import.meta.url),
});

badgeEl.textContent = "Worker + WASM Ready";

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getOptions() {
  const rw = resizeWEl.value ? Number(resizeWEl.value) : null;
  const rh = resizeHEl.value ? Number(resizeHEl.value) : null;
  return {
    preset: presetEl.value,
    qualityTarget: Number(qualityEl.value),
    effort: Number(effortEl.value),
    outputFormat: formatEl.value,
    metadataPolicy: metaEl.value,
    convertToSrgb: srgbEl.checked,
    resizeWidth: rw && rw > 0 ? rw : null,
    resizeHeight: rh && rh > 0 ? rh : null,
    resizeMode: resizeModeEl.value,
  };
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  resultsEl.innerHTML = "";
  summaryBar.classList.remove("hidden");
  summaryBar.textContent = `正在处理 ${files.length} 张图片...`;

  const opts = getOptions();
  const batch = await optimizer.optimizeBatch(
    files.map((file, i) => ({ id: String(i), name: file.name, input: file })),
    opts,
    (prog) => {
      summaryBar.textContent = `进度: ${prog.completed}/${prog.total} (成功 ${prog.succeeded}, 失败 ${prog.failed})`;
    }
  );

  const ratioPct =
    batch.totalOriginalBytes > 0
      ? ((batch.totalSavedBytes / batch.totalOriginalBytes) * 100).toFixed(1)
      : "0.0";
  summaryBar.innerHTML = `
    <span>完成: <strong>${batch.succeeded}/${batch.total}</strong></span>
    <span>原始总计: <strong>${formatBytes(batch.totalOriginalBytes)}</strong></span>
    <span>优化总计: <strong>${formatBytes(batch.totalOptimizedBytes)}</strong></span>
    <span class="saved">节省: ${formatBytes(batch.totalSavedBytes)} (${ratioPct}%)</span>
    <span>耗时: <strong>${batch.elapsedMillis} ms</strong></span>
  `;

  for (const item of batch.items) {
    const file = files[item.index];
    const card = document.createElement("div");
    card.className = "result-card";

    if (!item.ok) {
      card.innerHTML = `
        <strong>${item.name || "Unknown"}</strong>
        <div class="error">失败: ${item.error.message}</div>
      `;
      resultsEl.appendChild(card);
      continue;
    }

    const r = item.result;
    const origUrl = URL.createObjectURL(file);
    const outUrl = toObjectUrl(r);
    const savedPct = (r.savingsRatio * 100).toFixed(1);
    const ssimText = r.qualityScore !== null ? r.qualityScore.toFixed(4) : "N/A";
    const stem = (item.name || "image").replace(/\.[^.]+$/, "");

    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <strong>${item.name}</strong>
        <a class="btn" href="${outUrl}" download="${stem}.${r.extension}">下载 .${r.extension}</a>
      </div>
      <div class="preview-pair">
        <div class="preview-box">
          <div class="preview-label">原图 (${r.profile.format.toUpperCase()} · ${formatBytes(r.originalSize)})</div>
          <img src="${origUrl}" alt="original" />
        </div>
        <div class="preview-box">
          <div class="preview-label">优化后 (${r.format.toUpperCase()} · ${formatBytes(r.byteSize)})</div>
          <img src="${outUrl}" alt="optimized" />
        </div>
      </div>
      <div class="meta-list">
        <div>尺寸: <strong>${r.profile.dimensions.width}×${r.profile.dimensions.height} → ${r.dimensions.width}×${r.dimensions.height}</strong></div>
        <div>节省: <span class="saved">${formatBytes(r.savingsBytes)} (${savedPct}%)</span> | SSIM: <strong>${ssimText}</strong></div>
        <div>Key: <code>${r.optimizationKey.slice(0, 32)}…</code></div>
      </div>
    `;
    resultsEl.appendChild(card);
  }
}

pickBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", (e) => handleFiles(e.target.files));

dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  handleFiles(e.dataTransfer?.files);
});
