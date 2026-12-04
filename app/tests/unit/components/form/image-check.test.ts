import { describe, expect, it } from "vitest";
import { checkImageFile } from "@/components/form/image-check";

const file = (bytes: number[], name: string, size = bytes.length) => {
  const data = new Uint8Array(Math.max(size, bytes.length));
  data.set(bytes);
  return new File([data], name);
};
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
const GIF = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];

describe("checkImageFile", () => {
  it("accepts JPEG, PNG and WebP by content, ignoring the extension", async () => {
    expect(await checkImageFile(file(JPEG, "a.png"))).toBeNull();
    expect(await checkImageFile(file(PNG, "a.jpg"))).toBeNull();
    expect(await checkImageFile(file(WEBP, "a.webp"))).toBeNull();
  });
  it("rejects other content", async () => {
    expect(await checkImageFile(file(GIF, "a.jpg"))).toBe("Dozwolone formaty: JPEG, PNG, WebP");
    expect(await checkImageFile(file([], "empty.png"))).toBe("Dozwolone formaty: JPEG, PNG, WebP");
  });
  it("rejects files over 10 MB, accepts exactly 10 MB", async () => {
    expect(await checkImageFile(file(JPEG, "big.jpg", 10 * 1024 * 1024 + 1))).toBe("Plik przekracza limit 10 MB");
    expect(await checkImageFile(file(JPEG, "ok.jpg", 10 * 1024 * 1024))).toBeNull();
  });
});
