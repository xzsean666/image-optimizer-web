import type { AvifDecoderFn, DecodedRgba } from "./types.js";

export function isBrowserAvifDecodeAvailable(): boolean {
  return (
    typeof createImageBitmap === "function" &&
    (typeof OffscreenCanvas !== "undefined" || typeof document !== "undefined")
  );
}

/**
 * Decode AVIF bytes into raw RGBA8 pixels using the browser's hardware/native
 * `createImageBitmap` + `OffscreenCanvas` (or fallback `<canvas>`).
 */
export const decodeAvifWithBrowser: AvifDecoderFn = async (
  avifBytes: Uint8Array
): Promise<DecodedRgba> => {
  if (typeof createImageBitmap !== "function") {
    throw new Error(
      "AVIF decoding in pure browser mode requires createImageBitmap (or a custom avifDecoder)"
    );
  }

  const copy = new Uint8Array(avifBytes.byteLength);
  copy.set(avifBytes);
  const blob = new Blob([copy], { type: "image/avif" });
  const bitmap = await createImageBitmap(blob);

  try {
    const width = bitmap.width;
    const height = bitmap.height;

    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        throw new Error("failed to create 2D OffscreenCanvas context for AVIF decode");
      }
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, width, height);
      return {
        width,
        height,
        rgba: new Uint8Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength
        ),
      };
    }

    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        throw new Error("failed to create 2D Canvas context for AVIF decode");
      }
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, width, height);
      return {
        width,
        height,
        rgba: new Uint8Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength
        ),
      };
    }

    throw new Error("no 2D canvas implementation available to read AVIF pixels");
  } finally {
    bitmap.close();
  }
};
