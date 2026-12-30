/**
 * 项目包 manifest v2 完整性校验与 v1/v2 资产清单解析（FR-TM-06）。
 * 纯函数：字节 map 由调用方注入；不碰磁盘、不写数据库。
 */
import "server-only";

import { sha256HexBytes } from "~/lib/media/content-hash";
import { isSha256Hex } from "~/lib/media/output-layout";
import { asRecord } from "~/lib/is-record";
import { isSafeZipPath } from "./zip";

export const PROJECT_PACKAGE_FORMAT = "comfy-app-project-package";
export const PROJECT_PACKAGE_VERSION = 2;

export type ProjectPackageAssetEntry = {
  path: string;
  sha256: string;
  size: number;
  url: string;
};

export type ProjectPackageFileEntry = {
  path: string;
  sha256: string;
  size: number;
};

export type ProjectPackageManifest = {
  assets: Array<ProjectPackageAssetEntry>;
  exportedAt: string;
  files: Array<ProjectPackageFileEntry>;
  format: typeof PROJECT_PACKAGE_FORMAT;
  missingAssets: Array<string>;
  projectId: string;
  projectName: string;
  version: number;
};

function checkDeclaredFile(
  path: string,
  expectedSha256: string,
  expectedSize: number,
  files: Map<string, Uint8Array>,
  issues: Array<string>,
): void {
  const data = files.get(path);
  if (data === undefined) {
    issues.push(`缺少清单里登记的资产/文件：${path}`);
    return;
  }
  if (data.byteLength !== expectedSize) {
    issues.push(`${path} 大小不符（清单 ${expectedSize}，实际 ${data.byteLength}）`);
  }
  const actual = sha256HexBytes(data);
  if (actual !== expectedSha256) {
    issues.push(`${path} 哈希不符（清单 ${expectedSha256}，实际 ${actual}）`);
  }
}

/** v2 完整性校验：assets + files 全部条目逐项核对，并拒绝未登记文件。 */
export function verifyV2Integrity(
  manifest: ProjectPackageManifest,
  files: Map<string, Uint8Array>,
): Array<string> {
  const issues: Array<string> = [];
  const declared = new Set<string>(["manifest.json"]);
  for (const asset of manifest.assets) {
    declared.add(asset.path);
    checkDeclaredFile(asset.path, asset.sha256, asset.size, files, issues);
  }
  for (const file of manifest.files) {
    declared.add(file.path);
    checkDeclaredFile(file.path, file.sha256, file.size, files, issues);
  }
  for (const path of files.keys()) {
    if (!declared.has(path)) {
      issues.push(`包含未登记文件：${path}`);
    }
  }
  return issues;
}

function isNonNegativeSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseV1Assets(
  rawAssets: unknown,
  files: Map<string, Uint8Array>,
): { assets: Map<string, Uint8Array>; entries: Array<ProjectPackageAssetEntry> } {
  const list = Array.isArray(rawAssets) ? rawAssets : [];
  const assets = new Map<string, Uint8Array>();
  const entries: Array<ProjectPackageAssetEntry> = [];
  for (const raw of list) {
    const rec = asRecord(raw);
    if (
      rec === null ||
      typeof rec["path"] !== "string" ||
      typeof rec["url"] !== "string" ||
      !isSafeZipPath(rec["path"]) ||
      !rec["path"].startsWith("assets/")
    ) {
      throw new Error("项目包 manifest.assets 条目不合法");
    }
    const data = files.get(rec["path"]);
    if (data === undefined) {
      throw new Error(`项目包缺少清单里登记的资产：${rec["path"]}`);
    }
    entries.push({
      path: rec["path"],
      url: rec["url"],
      sha256: sha256HexBytes(data),
      size: data.byteLength,
    });
    assets.set(rec["path"], data);
  }
  return { assets, entries };
}

function parseV2Assets(rawAssets: unknown): Array<ProjectPackageAssetEntry> {
  if (!Array.isArray(rawAssets)) {
    throw new Error("项目包 manifest.assets 条目不合法");
  }
  return rawAssets.map((raw) => {
    const rec = asRecord(raw);
    if (
      rec === null ||
      typeof rec["path"] !== "string" ||
      typeof rec["url"] !== "string" ||
      !isSafeZipPath(rec["path"]) ||
      !rec["path"].startsWith("assets/") ||
      !isSha256Hex(rec["sha256"]) ||
      !isNonNegativeSafeInteger(rec["size"])
    ) {
      throw new Error("项目包 manifest.assets 条目不合法（v2 须含 sha256 / size）");
    }
    return { path: rec["path"], url: rec["url"], sha256: rec["sha256"], size: rec["size"] };
  });
}

function parseV2Files(rawFiles: unknown): Array<ProjectPackageFileEntry> {
  if (!Array.isArray(rawFiles)) {
    throw new Error("项目包 manifest.files 缺失或不合法（v2 须覆盖全部清单文件）");
  }
  const seen = new Set<string>();
  return rawFiles.map((raw) => {
    const rec = asRecord(raw);
    if (
      rec === null ||
      typeof rec["path"] !== "string" ||
      !isSafeZipPath(rec["path"]) ||
      rec["path"] === "manifest.json" ||
      seen.has(rec["path"]) ||
      !isSha256Hex(rec["sha256"]) ||
      !isNonNegativeSafeInteger(rec["size"])
    ) {
      throw new Error("项目包 manifest.files 条目不合法（须含 path / sha256 / size）");
    }
    seen.add(rec["path"]);
    return { path: rec["path"], sha256: rec["sha256"], size: rec["size"] };
  });
}

export function parseManifestAssets(input: {
  files: Map<string, Uint8Array>;
  manifestRaw: Record<string, unknown>;
  version: 1 | 2;
}): {
  assets: Map<string, Uint8Array>;
  entries: Array<ProjectPackageAssetEntry>;
  fileEntries: Array<ProjectPackageFileEntry>;
} {
  if (input.version === 1) {
    const parsed = parseV1Assets(input.manifestRaw["assets"], input.files);
    return { assets: parsed.assets, entries: parsed.entries, fileEntries: [] };
  }
  const entries = parseV2Assets(input.manifestRaw["assets"]);
  const fileEntries = parseV2Files(input.manifestRaw["files"]);
  const manifest: ProjectPackageManifest = {
    format: PROJECT_PACKAGE_FORMAT,
    version: PROJECT_PACKAGE_VERSION,
    projectId: String(input.manifestRaw["projectId"]),
    projectName: String(input.manifestRaw["projectName"]),
    exportedAt:
      typeof input.manifestRaw["exportedAt"] === "string" ? input.manifestRaw["exportedAt"] : "",
    assets: entries,
    files: fileEntries,
    missingAssets: [],
  };
  const issues = verifyV2Integrity(manifest, input.files);
  if (!fileEntries.some((entry) => entry.path === "project.json")) {
    issues.unshift("manifest.files 缺少 project.json");
  }
  if (!fileEntries.some((entry) => entry.path === "production.json")) {
    issues.unshift("manifest.files 缺少 production.json");
  }
  if (issues.length > 0) {
    throw new Error(`项目包校验失败：${issues.join("；")}`);
  }
  const assets = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const data = input.files.get(entry.path);
    if (data !== undefined) {
      assets.set(entry.path, data);
    }
  }
  return { assets, entries, fileEntries };
}
