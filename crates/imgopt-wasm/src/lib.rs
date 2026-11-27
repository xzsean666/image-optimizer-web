#[cfg(target_arch = "wasm32")]
mod c_shim;

use imgopt::codecs::{
    compute_target_dimensions, convert_icc_to_srgb_with_status, resize_pixels, AvifCodec,
    DecodedPixels, EncodeOptions, ImageCodec, PixelFormat, ResizeMode as CodecResizeMode,
};
use imgopt::core::{
    analyze_image_with_decode_limits, compute_byte_savings, detect_format, hash_bytes,
    inspect_bytes, ColorType, Dimensions, ImageFormat, ImageMetadata, ImageProfile,
    MetadataPolicy, OptimizationConfig, OptimizationKey, OptimizationPreset, OptimizationResult,
    OptimizationService, OutputFormatPolicy, RawImage, ResizeMode, ResourceLimits,
};
use imgopt::quality::{compute_psnr, compute_ssim};
use js_sys::Uint8Array;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct WasmConfigInput {
    #[serde(alias = "preset")]
    preset: Option<String>,
    #[serde(alias = "quality_target")]
    quality_target: Option<f64>,
    effort: Option<u8>,
    #[serde(alias = "format", alias = "output_format_policy")]
    output_format: Option<String>,
    #[serde(alias = "metadata_policy")]
    metadata_policy: Option<MetadataPolicyInput>,
    #[serde(alias = "convert_to_srgb")]
    convert_to_srgb: Option<bool>,
    #[serde(alias = "max_width")]
    max_width: Option<u32>,
    #[serde(alias = "max_height")]
    max_height: Option<u32>,
    #[serde(alias = "max_input_bytes")]
    max_input_bytes: Option<u64>,
    #[serde(alias = "max_pixels")]
    max_pixels: Option<u64>,
    #[serde(alias = "resize_width")]
    resize_width: Option<u32>,
    #[serde(alias = "resize_height")]
    resize_height: Option<u32>,
    #[serde(alias = "resize_mode")]
    resize_mode: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
enum MetadataPolicyInput {
    Named(String),
    Custom {
        #[serde(alias = "preserve_exif")]
        preserve_exif: bool,
        #[serde(alias = "preserve_icc")]
        preserve_icc: bool,
        #[serde(alias = "preserve_xmp")]
        preserve_xmp: bool,
    },
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct WasmLimitsInput {
    #[serde(alias = "max_input_bytes")]
    max_input_bytes: Option<u64>,
    #[serde(alias = "max_pixels")]
    max_pixels: Option<u64>,
    #[serde(alias = "max_width")]
    max_width: Option<u32>,
    #[serde(alias = "max_height")]
    max_height: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OptimizeMetaOutput {
    source_sha256: String,
    optimization_key: String,
    profile: ImageProfile,
    format: ImageFormat,
    mime_type: String,
    extension: String,
    byte_size: u64,
    original_size: u64,
    dimensions: Dimensions,
    savings_bytes: i64,
    savings_ratio: f64,
    quality_score: f64,
    psnr_score: Option<f64>,
    preset: OptimizationPreset,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PreparedMetaOutput {
    width: u32,
    height: u32,
    channels: u8,
    pixel_format: ColorType,
    source_sha256: String,
    original_size: u64,
    profile: ImageProfile,
    transform_changed_pixels: bool,
    source_satisfies_metadata_policy: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QualityScoreOutput {
    ssim: f64,
    psnr: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InspectMetaOutput {
    source_sha256: String,
    format: ImageFormat,
    mime_type: String,
    extension: String,
    animated: bool,
    frame_count: usize,
    total_duration_millis: u64,
    dimensions: Dimensions,
    color_type: ColorType,
    byte_size: u64,
    metadata: ImageMetadata,
    characteristics: Option<imgopt::core::ImageCharacteristics>,
}

#[wasm_bindgen]
pub struct WasmOptimizeOutput {
    bytes: Vec<u8>,
    meta_json: String,
}

#[wasm_bindgen]
impl WasmOptimizeOutput {
    #[wasm_bindgen(getter)]
    pub fn bytes(&self) -> Uint8Array {
        Uint8Array::from(self.bytes.as_slice())
    }

    #[wasm_bindgen(getter, js_name = metaJson)]
    pub fn meta_json(&self) -> String {
        self.meta_json.clone()
    }
}

#[wasm_bindgen]
pub struct WasmPreparedPixels {
    pixels: Vec<u8>,
    meta_json: String,
}

#[wasm_bindgen]
impl WasmPreparedPixels {
    #[wasm_bindgen(getter)]
    pub fn pixels(&self) -> Uint8Array {
        Uint8Array::from(self.pixels.as_slice())
    }

    #[wasm_bindgen(getter, js_name = metaJson)]
    pub fn meta_json(&self) -> String {
        self.meta_json.clone()
    }
}

#[wasm_bindgen]
pub struct WasmResizeOutput {
    pixels: Vec<u8>,
    width: u32,
    height: u32,
    channels: u8,
}

#[wasm_bindgen]
impl WasmResizeOutput {
    #[wasm_bindgen(getter)]
    pub fn pixels(&self) -> Uint8Array {
        Uint8Array::from(self.pixels.as_slice())
    }

    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.height
    }

    #[wasm_bindgen(getter)]
    pub fn channels(&self) -> u8 {
        self.channels
    }
}

fn js_err(msg: impl ToString) -> JsValue {
    JsValue::from_str(&msg.to_string())
}

fn parse_format_policy(raw: &str) -> Result<OutputFormatPolicy, JsValue> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "preserve" | "preserve_original" | "original" => Ok(OutputFormatPolicy::PreserveOriginal),
        "webp" | "allow_webp" | "allow-webp" => Ok(OutputFormatPolicy::AllowWebp),
        "avif" | "allow_avif" | "allow-avif" => Ok(OutputFormatPolicy::AllowAvif),
        "auto" => Ok(OutputFormatPolicy::Auto),
        "jpeg" | "jpg" | "force_jpeg" | "force-jpeg" => {
            Ok(OutputFormatPolicy::Force(ImageFormat::Jpeg))
        }
        "png" | "force_png" | "force-png" => Ok(OutputFormatPolicy::Force(ImageFormat::Png)),
        "gif" | "force_gif" | "force-gif" => Ok(OutputFormatPolicy::Force(ImageFormat::Gif)),
        "force_webp" | "force-webp" => Ok(OutputFormatPolicy::Force(ImageFormat::Webp)),
        "force_avif" | "force-avif" => Ok(OutputFormatPolicy::Force(ImageFormat::Avif)),
        other => Err(js_err(format!("unsupported output format policy: {other}"))),
    }
}

fn parse_resize_mode(raw: &str) -> Result<ResizeMode, JsValue> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "scale_down" | "scale-down" | "scaledown" => Ok(ResizeMode::ScaleDown),
        "contain" => Ok(ResizeMode::Contain),
        "cover" => Ok(ResizeMode::Cover),
        "exact" => Ok(ResizeMode::Exact),
        other => Err(js_err(format!("unsupported resize mode: {other}"))),
    }
}

fn parse_metadata_policy(input: MetadataPolicyInput) -> Result<MetadataPolicy, JsValue> {
    match input {
        MetadataPolicyInput::Named(s) => match s.trim().to_ascii_lowercase().as_str() {
            "strip_all" | "strip-all" | "strip" => Ok(MetadataPolicy::StripAll),
            "preserve_icc" | "preserve-icc" | "icc" => Ok(MetadataPolicy::PreserveIcc),
            "preserve_all" | "preserve-all" | "all" => Ok(MetadataPolicy::PreserveAll),
            other => Err(js_err(format!("unsupported metadata policy: {other}"))),
        },
        MetadataPolicyInput::Custom {
            preserve_exif,
            preserve_icc,
            preserve_xmp,
        } => Ok(MetadataPolicy::Custom {
            preserve_exif,
            preserve_icc,
            preserve_xmp,
        }),
    }
}

fn parse_config(config_json: Option<String>) -> Result<OptimizationConfig, JsValue> {
    let input: WasmConfigInput = match config_json {
        Some(ref s) if !s.trim().is_empty() => serde_json::from_str(s).map_err(js_err)?,
        _ => WasmConfigInput::default(),
    };
    let preset = match input.preset {
        Some(ref p) => p.parse::<OptimizationPreset>().map_err(js_err)?,
        None => OptimizationPreset::Balanced,
    };
    let mut cfg = OptimizationConfig::from_preset(preset);
    if let Some(q) = input.quality_target {
        cfg.quality_target = q;
    }
    if let Some(eff) = input.effort {
        cfg.effort = eff;
    }
    if let Some(ref fmt) = input.output_format {
        cfg.output_format_policy = parse_format_policy(fmt)?;
    }
    if let Some(meta) = input.metadata_policy {
        cfg.metadata_policy = parse_metadata_policy(meta)?;
    }
    if let Some(srgb) = input.convert_to_srgb {
        cfg.convert_to_srgb = srgb;
    }
    if input.max_width.is_some() {
        cfg.max_width = input.max_width;
    }
    if input.max_height.is_some() {
        cfg.max_height = input.max_height;
    }
    if let Some(max_bytes) = input.max_input_bytes {
        cfg.max_input_bytes = max_bytes;
    }
    if let Some(max_px) = input.max_pixels {
        cfg.max_pixels = max_px;
    }
    cfg.resize_width = input.resize_width;
    cfg.resize_height = input.resize_height;
    if let Some(ref rm) = input.resize_mode {
        cfg.resize_mode = parse_resize_mode(rm)?;
    }
    cfg.validate().map_err(js_err)?;
    Ok(cfg)
}

fn parse_limits(limits_json: Option<String>) -> Result<Option<ResourceLimits>, JsValue> {
    let Some(raw) = limits_json else {
        return Ok(None);
    };
    if raw.trim().is_empty() {
        return Ok(None);
    }
    let parsed: WasmLimitsInput = serde_json::from_str(&raw).map_err(js_err)?;
    let mut lim = ResourceLimits::default();
    if let Some(b) = parsed.max_input_bytes {
        lim.max_input_bytes = b;
    }
    if let Some(p) = parsed.max_pixels {
        lim.max_pixels = p;
    }
    if parsed.max_width.is_some() {
        lim.max_width = parsed.max_width;
    }
    if parsed.max_height.is_some() {
        lim.max_height = parsed.max_height;
    }
    Ok(Some(lim))
}

fn build_wasm_output(res: OptimizationResult) -> Result<WasmOptimizeOutput, JsValue> {
    let fmt = res.effective_format;
    let meta = OptimizeMetaOutput {
        source_sha256: res.source_sha256.to_hex(),
        optimization_key: res.optimization_key.0,
        profile: res.profile,
        format: fmt,
        mime_type: fmt.mime_type().to_string(),
        extension: fmt.extension().to_string(),
        byte_size: res.validated_output.byte_size,
        original_size: res.validated_output.original_size,
        dimensions: res.validated_output.dimensions,
        savings_bytes: res.validated_output.savings_bytes,
        savings_ratio: res.validated_output.savings_ratio,
        quality_score: res.quality_score,
        psnr_score: res.psnr_score,
        preset: res.preset,
    };
    let meta_json = serde_json::to_string(&meta).map_err(js_err)?;
    Ok(WasmOptimizeOutput {
        bytes: res.validated_output.bytes,
        meta_json,
    })
}

fn pixel_format_from_channels(ch: u8) -> Result<PixelFormat, JsValue> {
    match ch {
        1 => Ok(PixelFormat::Grayscale8),
        2 => Ok(PixelFormat::GrayscaleAlpha8),
        3 => Ok(PixelFormat::Rgb8),
        4 => Ok(PixelFormat::Rgba8),
        _ => Err(js_err(format!("unsupported channel count: {ch}"))),
    }
}

fn project_to_4ch(pixels: &[u8], width: u32, height: u32, channels: u8) -> Result<Vec<u8>, JsValue> {
    let count = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| js_err("dimensions overflow"))?;
    match channels {
        4 => Ok(pixels.to_vec()),
        3 => {
            if pixels.len() != count * 3 {
                return Err(js_err("invalid 3-channel buffer length"));
            }
            let mut out = Vec::with_capacity(count * 4);
            for c in pixels.chunks_exact(3) {
                out.extend_from_slice(&[c[0], c[1], c[2], 255]);
            }
            Ok(out)
        }
        2 => {
            if pixels.len() != count * 2 {
                return Err(js_err("invalid 2-channel buffer length"));
            }
            let mut out = Vec::with_capacity(count * 4);
            for c in pixels.chunks_exact(2) {
                out.extend_from_slice(&[c[0], c[0], c[0], c[1]]);
            }
            Ok(out)
        }
        1 => {
            if pixels.len() != count {
                return Err(js_err("invalid 1-channel buffer length"));
            }
            let mut out = Vec::with_capacity(count * 4);
            for &g in pixels {
                out.extend_from_slice(&[g, g, g, 255]);
            }
            Ok(out)
        }
        _ => Err(js_err(format!("unsupported channel count: {channels}"))),
    }
}

#[wasm_bindgen]
pub fn version() -> String {
    imgopt::VERSION.to_string()
}

#[wasm_bindgen(js_name = computeSha256Hex)]
pub fn compute_sha256_hex(bytes: &[u8]) -> String {
    hash_bytes(bytes).to_hex()
}

#[wasm_bindgen(js_name = detectFormat)]
pub fn detect_format_wasm(bytes: &[u8]) -> Result<String, JsValue> {
    let fmt = detect_format(bytes).map_err(js_err)?;
    Ok(fmt.as_str().to_string())
}

#[wasm_bindgen(js_name = inspectBytes)]
pub fn inspect_bytes_wasm(bytes: &[u8], limits_json: Option<String>) -> Result<String, JsValue> {
    let limits = parse_limits(limits_json)?;
    let report = inspect_bytes(bytes, limits.as_ref()).map_err(js_err)?;
    let out = InspectMetaOutput {
        source_sha256: report.source_sha256.to_hex(),
        format: report.format,
        mime_type: report.format.mime_type().to_string(),
        extension: report.format.extension().to_string(),
        animated: report.animated,
        frame_count: report.frame_count,
        total_duration_millis: report.total_duration_millis,
        dimensions: report.dimensions,
        color_type: report.color_type,
        byte_size: report.byte_size,
        metadata: report.metadata,
        characteristics: report.characteristics,
    };
    serde_json::to_string(&out).map_err(js_err)
}

#[wasm_bindgen(js_name = inspectPixels)]
pub fn inspect_pixels_wasm(
    source_bytes: &[u8],
    width: u32,
    height: u32,
    rgba: &[u8],
) -> Result<String, JsValue> {
    let format = detect_format(source_bytes).map_err(js_err)?;
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|p| p.checked_mul(4))
        .ok_or_else(|| js_err("dimensions overflow"))?;
    if rgba.len() != expected {
        return Err(js_err("RGBA buffer length does not match dimensions"));
    }

    let mut has_transparency = false;
    let mut is_grayscale = true;
    let mut counts = [0u64; 256];
    for px in rgba.chunks_exact(4) {
        if px[3] < 255 {
            has_transparency = true;
        }
        if px[0] != px[1] || px[1] != px[2] {
            is_grayscale = false;
        }
        for &b in px {
            counts[b as usize] += 1;
        }
    }
    let total = rgba.len() as f64;
    let mut entropy_hint = 0.0f64;
    if total > 0.0 {
        for &count in &counts {
            if count > 0 {
                let p = count as f64 / total;
                entropy_hint -= p * p.log2();
            }
        }
    }
    let metadata = ImageMetadata {
        has_exif: source_bytes.windows(4).any(|w| w == b"Exif"),
        has_icc: source_bytes.windows(4).any(|w| w == b"prof" || w == b"rICC"),
        has_xmp: source_bytes
            .windows(17)
            .any(|w| w == b"application/rdf+x"),
    };

    let out = InspectMetaOutput {
        source_sha256: hash_bytes(source_bytes).to_hex(),
        format,
        mime_type: format.mime_type().to_string(),
        extension: format.extension().to_string(),
        animated: false,
        frame_count: 1,
        total_duration_millis: 0,
        dimensions: Dimensions::new(width, height),
        color_type: ColorType::Rgba8,
        byte_size: source_bytes.len() as u64,
        metadata,
        characteristics: Some(imgopt::core::ImageCharacteristics {
            has_transparency,
            is_grayscale,
            entropy_hint,
        }),
    };
    serde_json::to_string(&out).map_err(js_err)
}

#[wasm_bindgen(js_name = optimizeBytes)]
pub fn optimize_bytes_wasm(
    bytes: &[u8],
    config_json: Option<String>,
) -> Result<WasmOptimizeOutput, JsValue> {
    let config = parse_config(config_json)?;
    let service = OptimizationService::new(imgopt::VERSION).with_codec_threads(Some(1));
    let res = service.optimize_bytes(bytes, &config).map_err(js_err)?;
    build_wasm_output(res)
}

#[wasm_bindgen(js_name = optimizeRawPixels)]
pub fn optimize_raw_pixels_wasm(
    source_bytes: &[u8],
    width: u32,
    height: u32,
    rgba: &[u8],
    source_format: &str,
    config_json: Option<String>,
) -> Result<WasmOptimizeOutput, JsValue> {
    let config = parse_config(config_json)?;
    let fmt = source_format.parse::<ImageFormat>().map_err(js_err)?;
    let raw = RawImage::new(Dimensions::new(width, height), ColorType::Rgba8, rgba.to_vec());
    let service = OptimizationService::new(imgopt::VERSION).with_codec_threads(Some(1));
    let res = service
        .optimize_raw_pixels(source_bytes, raw, fmt, &config)
        .map_err(js_err)?;
    build_wasm_output(res)
}

#[wasm_bindgen(js_name = prepareForAvif)]
pub fn prepare_for_avif_wasm(
    source_bytes: &[u8],
    width: Option<u32>,
    height: Option<u32>,
    rgba: Option<Vec<u8>>,
    source_format: Option<String>,
    config_json: Option<String>,
) -> Result<WasmPreparedPixels, JsValue> {
    let config = parse_config(config_json)?;
    if (source_bytes.len() as u64) > config.max_input_bytes {
        return Err(js_err(format!(
            "input size {} bytes exceeds configured limit of {} bytes",
            source_bytes.len(),
            config.max_input_bytes
        )));
    }

    let limits = ResourceLimits {
        max_input_bytes: config.max_input_bytes,
        max_pixels: config.max_pixels,
        max_width: config.max_width,
        max_height: config.max_height,
    };

    let (profile, mut decoded) = match (width, height, rgba) {
        (Some(w), Some(h), Some(buf)) => {
            let fmt = match source_format {
                Some(ref s) => s.parse::<ImageFormat>().map_err(js_err)?,
                None => detect_format(source_bytes).map_err(js_err)?,
            };
            let dims = Dimensions::new(w, h);
            let raw = RawImage::new(dims, ColorType::Rgba8, buf);
            if !raw.is_valid() {
                return Err(js_err("invalid raw RGBA buffer dimensions"));
            }
            if dims.pixel_count() > limits.max_pixels {
                return Err(js_err(format!(
                    "pixel count {} exceeds configured limit {}",
                    dims.pixel_count(),
                    limits.max_pixels
                )));
            }
            let metadata = ImageMetadata {
                has_exif: source_bytes.windows(4).any(|w| w == b"Exif"),
                has_icc: source_bytes.windows(4).any(|w| w == b"prof" || w == b"rICC"),
                has_xmp: source_bytes
                    .windows(17)
                    .any(|w| w == b"application/rdf+x"),
            };
            let prof = ImageProfile {
                format: fmt,
                dimensions: dims,
                color_type: ColorType::Rgba8,
                byte_size: source_bytes.len() as u64,
                metadata,
            };
            (prof, DecodedPixels::from(raw))
        }
        _ => {
            let analysis = analyze_image_with_decode_limits(source_bytes, Some(&limits), Some(1))
                .map_err(js_err)?;
            (analysis.profile, DecodedPixels::from(analysis.raw_image))
        }
    };

    let mut transform_changed_pixels = false;
    let (target_w, target_h) = compute_target_dimensions(
        decoded.width,
        decoded.height,
        config.resize_width,
        config.resize_height,
        config.resize_mode.into(),
    );
    if (target_w, target_h) != (decoded.width, decoded.height) {
        decoded = resize_pixels(&decoded, target_w, target_h, config.resize_mode.into())
            .map_err(js_err)?;
        transform_changed_pixels = true;
    }

    if !config.metadata_policy.preserves_icc()
        && config.convert_to_srgb
        && decoded.metadata.icc_profile.is_some()
    {
        let (converted, changed) = convert_icc_to_srgb_with_status(&decoded);
        if changed {
            decoded = converted;
            transform_changed_pixels = true;
        }
    }

    let pixel_format: ColorType = decoded.pixel_format.into();
    let meta = PreparedMetaOutput {
        width: decoded.width,
        height: decoded.height,
        channels: pixel_format.channels(),
        pixel_format,
        source_sha256: hash_bytes(source_bytes).to_hex(),
        original_size: source_bytes.len() as u64,
        profile: profile.clone(),
        transform_changed_pixels,
        source_satisfies_metadata_policy: {
            let allow_exif = config.metadata_policy.preserves_exif() || !profile.metadata.has_exif;
            let allow_icc = config.metadata_policy.preserves_icc() || !profile.metadata.has_icc;
            let allow_xmp = config.metadata_policy.preserves_xmp() || !profile.metadata.has_xmp;
            allow_exif && allow_icc && allow_xmp
        },
    };
    let meta_json = serde_json::to_string(&meta).map_err(js_err)?;
    Ok(WasmPreparedPixels {
        pixels: decoded.data,
        meta_json,
    })
}

#[wasm_bindgen(js_name = encodeAvifCandidate)]
pub fn encode_avif_candidate_wasm(
    pixels: &[u8],
    width: u32,
    height: u32,
    channels: u8,
    quality: u8,
    effort: u8,
) -> Result<Uint8Array, JsValue> {
    let px_fmt = pixel_format_from_channels(channels)?;
    let decoded = DecodedPixels::new(width, height, px_fmt, pixels.to_vec());
    let opts = EncodeOptions {
        quality,
        effort,
        lossless: false,
        preserve_metadata: false,
        metadata_preservation: Default::default(),
        max_threads: Some(1),
    };
    let encoded = AvifCodec.encode(&decoded, &opts).map_err(js_err)?;
    Ok(Uint8Array::from(encoded.bytes.as_slice()))
}

#[wasm_bindgen(js_name = scoreQuality)]
pub fn score_quality_wasm(
    orig_pixels: &[u8],
    cand_pixels: &[u8],
    width: u32,
    height: u32,
    orig_channels: u8,
    cand_channels: u8,
) -> Result<String, JsValue> {
    let w = width as usize;
    let h = height as usize;
    let (ref_buf, cand_buf, ch) = if orig_channels == cand_channels {
        (
            orig_pixels.to_vec(),
            cand_pixels.to_vec(),
            cand_channels as usize,
        )
    } else if cand_channels == 4 {
        (
            project_to_4ch(orig_pixels, width, height, orig_channels)?,
            cand_pixels.to_vec(),
            4usize,
        )
    } else if orig_channels == 4 {
        (
            orig_pixels.to_vec(),
            project_to_4ch(cand_pixels, width, height, cand_channels)?,
            4usize,
        )
    } else {
        (
            project_to_4ch(orig_pixels, width, height, orig_channels)?,
            project_to_4ch(cand_pixels, width, height, cand_channels)?,
            4usize,
        )
    };
    let ssim = compute_ssim(&ref_buf, &cand_buf, w, h, ch).map_err(js_err)?;
    let psnr = compute_psnr(&ref_buf, &cand_buf, w, h, ch).map_err(js_err)?;
    serde_json::to_string(&QualityScoreOutput { ssim, psnr }).map_err(js_err)
}

#[allow(clippy::too_many_arguments)]
#[wasm_bindgen(js_name = finalizeAvifResult)]
pub fn finalize_avif_result_wasm(
    source_bytes: &[u8],
    avif_bytes: &[u8],
    width: u32,
    height: u32,
    orig_width: u32,
    orig_height: u32,
    orig_color_type: &str,
    source_format: &str,
    has_exif: bool,
    has_icc: bool,
    has_xmp: bool,
    quality_score: f64,
    psnr_score: Option<f64>,
    config_json: Option<String>,
) -> Result<WasmOptimizeOutput, JsValue> {
    let config = parse_config(config_json)?;
    let src_fmt = source_format.parse::<ImageFormat>().map_err(js_err)?;
    let color_type: ColorType =
        serde_json::from_str(&format!("\"{orig_color_type}\"")).map_err(js_err)?;
    let source_sha256 = hash_bytes(source_bytes);
    let orig_len = source_bytes.len() as u64;
    let out_len = avif_bytes.len() as u64;
    let (savings_bytes, savings_ratio) = compute_byte_savings(orig_len, out_len);
    let optimization_key =
        OptimizationKey::compute(&source_sha256, imgopt::VERSION, ImageFormat::Avif, &config);

    let meta = OptimizeMetaOutput {
        source_sha256: source_sha256.to_hex(),
        optimization_key: optimization_key.0,
        profile: ImageProfile {
            format: src_fmt,
            dimensions: Dimensions::new(orig_width, orig_height),
            color_type,
            byte_size: orig_len,
            metadata: ImageMetadata {
                has_exif,
                has_icc,
                has_xmp,
            },
        },
        format: ImageFormat::Avif,
        mime_type: ImageFormat::Avif.mime_type().to_string(),
        extension: ImageFormat::Avif.extension().to_string(),
        byte_size: out_len,
        original_size: orig_len,
        dimensions: Dimensions::new(width, height),
        savings_bytes,
        savings_ratio,
        quality_score,
        psnr_score,
        preset: config.preset,
    };
    let meta_json = serde_json::to_string(&meta).map_err(js_err)?;
    Ok(WasmOptimizeOutput {
        bytes: avif_bytes.to_vec(),
        meta_json,
    })
}

#[wasm_bindgen(js_name = resizeRgba)]
pub fn resize_rgba_wasm(
    rgba: &[u8],
    src_width: u32,
    src_height: u32,
    target_width: Option<u32>,
    target_height: Option<u32>,
    mode: Option<String>,
) -> Result<WasmResizeOutput, JsValue> {
    let resize_mode: CodecResizeMode = match mode {
        Some(ref m) => parse_resize_mode(m)?.into(),
        None => CodecResizeMode::ScaleDown,
    };
    let (tw, th) = compute_target_dimensions(
        src_width,
        src_height,
        target_width,
        target_height,
        resize_mode,
    );
    let pixels = DecodedPixels::new(src_width, src_height, PixelFormat::Rgba8, rgba.to_vec());
    let resized = resize_pixels(&pixels, tw, th, resize_mode).map_err(js_err)?;
    Ok(WasmResizeOutput {
        pixels: resized.data,
        width: resized.width,
        height: resized.height,
        channels: 4,
    })
}
