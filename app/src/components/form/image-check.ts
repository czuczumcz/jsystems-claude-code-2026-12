import { FORM_MESSAGES } from "@/shared";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function readHeader(file: File, length: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file.slice(0, length));
  });
}

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  signature.every((b, i) => bytes[offset + i] === b);

export function isSupportedImage(bytes: Uint8Array): boolean {
  return (
    startsWith(bytes, [0xff, 0xd8, 0xff]) || // JPEG
    startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]) || // PNG
    (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) // WebP: RIFF....WEBP
  );
}

/** Client pre-check (AC-10): size first, then magic bytes. Returns a Polish error or null. The server check is authoritative. */
export async function checkImageFile(file: File): Promise<string | null> {
  if (file.size > MAX_IMAGE_BYTES) return FORM_MESSAGES.imageTooLarge;
  const header = await readHeader(file, 12);
  return isSupportedImage(header) ? null : FORM_MESSAGES.imageFormat;
}
