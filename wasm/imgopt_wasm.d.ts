/* tslint:disable */
/* eslint-disable */

/**
 * Chroma subsampling format
 */
export enum ChromaSampling {
    /**
     * Both vertically and horizontally subsampled.
     */
    Cs420 = 0,
    /**
     * Horizontally subsampled.
     */
    Cs422 = 1,
    /**
     * Not subsampled.
     */
    Cs444 = 2,
    /**
     * Monochrome.
     */
    Cs400 = 3,
}

export class WasmOptimizeOutput {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    readonly bytes: Uint8Array;
    readonly metaJson: string;
}

export class WasmPreparedPixels {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    readonly metaJson: string;
    readonly pixels: Uint8Array;
}

export class WasmResizeOutput {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    readonly channels: number;
    readonly height: number;
    readonly pixels: Uint8Array;
    readonly width: number;
}

export function computeSha256Hex(bytes: Uint8Array | number[]): string;

export function detectFormat(bytes: Uint8Array | number[]): string;

export function encodeAvifCandidate(pixels: Uint8Array | number[], width: number, height: number, channels: number, quality: number, effort: number): Uint8Array;

export function finalizeAvifResult(source_bytes: Uint8Array | number[], avif_bytes: Uint8Array | number[], width: number, height: number, orig_width: number, orig_height: number, orig_color_type: string, source_format: string, has_exif: boolean, has_icc: boolean, has_xmp: boolean, quality_score: number, psnr_score?: number | null, config_json?: string | null): WasmOptimizeOutput;

export function inspectBytes(bytes: Uint8Array | number[], limits_json?: string | null): string;

export function inspectPixels(source_bytes: Uint8Array | number[], width: number, height: number, rgba: Uint8Array | number[]): string;

export function optimizeBytes(bytes: Uint8Array | number[], config_json?: string | null): WasmOptimizeOutput;

export function optimizeRawPixels(source_bytes: Uint8Array | number[], width: number, height: number, rgba: Uint8Array | number[], source_format: string, config_json?: string | null): WasmOptimizeOutput;

export function prepareForAvif(source_bytes: Uint8Array | number[], width?: number | null, height?: number | null, rgba?: Uint8Array | number[] | null, source_format?: string | null, config_json?: string | null): WasmPreparedPixels;

export function resizeRgba(rgba: Uint8Array | number[], src_width: number, src_height: number, target_width?: number | null, target_height?: number | null, mode?: string | null): WasmResizeOutput;

export function scoreQuality(orig_pixels: Uint8Array | number[], cand_pixels: Uint8Array | number[], width: number, height: number, orig_channels: number, cand_channels: number): string;

export function version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_wasmoptimizeoutput_free: (a: number, b: number) => void;
    readonly __wbg_wasmpreparedpixels_free: (a: number, b: number) => void;
    readonly bsearch: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly calloc: (a: number, b: number) => number;
    readonly __wbg_wasmresizeoutput_free: (a: number, b: number) => void;
    readonly computeSha256Hex: (a: number, b: number) => [number, number];
    readonly detectFormat: (a: number, b: number) => [number, number, number, number];
    readonly expf: (a: number) => number;
    readonly encodeAvifCandidate: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number];
    readonly free: (a: number) => void;
    readonly finalizeAvifResult: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number, p: number, q: number, r: number, s: number, t: number) => [number, number, number];
    readonly inspectBytes: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly log: (a: number) => number;
    readonly log10: (a: number) => number;
    readonly logf: (a: number) => number;
    readonly malloc: (a: number) => number;
    readonly inspectPixels: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly optimizeBytes: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly pow: (a: number, b: number) => number;
    readonly optimizeRawPixels: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number, number];
    readonly qsort: (a: number, b: number, c: number, d: number) => void;
    readonly realloc: (a: number, b: number) => number;
    readonly prepareForAvif: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => [number, number, number];
    readonly resizeRgba: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number];
    readonly scoreQuality: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly version: () => [number, number];
    readonly wasmoptimizeoutput_bytes: (a: number) => any;
    readonly wasmoptimizeoutput_metaJson: (a: number) => [number, number];
    readonly wasmpreparedpixels_metaJson: (a: number) => [number, number];
    readonly wasmpreparedpixels_pixels: (a: number) => any;
    readonly wasmresizeoutput_channels: (a: number) => number;
    readonly wasmresizeoutput_height: (a: number) => number;
    readonly wasmresizeoutput_pixels: (a: number) => any;
    readonly wasmresizeoutput_width: (a: number) => number;
    readonly qcms_profile_precache_output_transform: (a: number) => void;
    readonly lut_inverse_interp16: (a: number, b: number, c: number) => number;
    readonly qcms_transform_data_rgb_out_lut: (a: number, b: number, c: number, d: number) => void;
    readonly qcms_transform_data_rgba_out_lut: (a: number, b: number, c: number, d: number) => void;
    readonly qcms_transform_data_bgra_out_lut: (a: number, b: number, c: number, d: number) => void;
    readonly qcms_transform_data_rgb_out_lut_precache: (a: number, b: number, c: number, d: number) => void;
    readonly qcms_transform_data_rgba_out_lut_precache: (a: number, b: number, c: number, d: number) => void;
    readonly qcms_transform_data_bgra_out_lut_precache: (a: number, b: number, c: number, d: number) => void;
    readonly lut_interp_linear16: (a: number, b: number, c: number) => number;
    readonly qcms_enable_iccv4: () => void;
    readonly qcms_profile_is_bogus: (a: number) => number;
    readonly qcms_transform_release: (a: number) => void;
    readonly qcms_white_point_sRGB: (a: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
