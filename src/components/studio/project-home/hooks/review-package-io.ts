import { downloadBlob } from "~/lib/browser-io";
import { readFileAsDataUrl } from "~/lib/file-io";
import { base64PayloadOf } from "~/lib/media/data-url";

export function zipBlobFromBase64(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: "application/zip" });
}

export function downloadZip(base64: string, fileName: string): boolean {
  return downloadBlob(zipBlobFromBase64(base64), fileName);
}

export async function readZipBase64(file: File): Promise<string> {
  const dataUrl = await readFileAsDataUrl(file);
  const base64 = base64PayloadOf(dataUrl);
  if (base64 === null) {
    throw new Error("读取 zip 文件失败");
  }
  return base64;
}
