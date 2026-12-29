/**
 * 项目包（FR-TM-02 / FR-TM-06）：`manifest.json` + `project.json`（画布节点 / 边）+
 * `production.json`（剧本 / 角色 / 镜头 / 进度）+ `assets/`（对象里引用的全部
 * `/api/generated/...` 产物）。v2 为每个资产记录 `sha256` / `size`，并把
 * `project.json` / `production.json` 纳入 `manifest.files` 完整性校验；v1 旧包
 * 导入时现算哈希。纯函数：产物字节由调用方注入；本层不碰磁盘，也不做数据库写入。
 */
import "server-only";

import { sha256HexBytes } from "~/lib/media/content-hash";
import { casArtifactUrl, isSha256Hex } from "~/lib/media/output-layout";
import { asRecord, isRecord } from "~/lib/is-record";
import { lastSegments } from "~/lib/path-display";
import { collectArtifactUrls, imageExtensionOf, safeFilePart } from "./review-doc";
import {
  PROJECT_PACKAGE_FORMAT,
  PROJECT_PACKAGE_VERSION,
  parseManifestAssets,
  verifyV2Integrity,
} from "./project-package-manifest";
import type {
  ProjectPackageAssetEntry,
  ProjectPackageFileEntry,
  ProjectPackageManifest,
} from "./project-package-manifest";
import { createZip, textEntry, isSafeZipPath, type ZipEntry } from "./zip";

export { PROJECT_PACKAGE_FORMAT, PROJECT_PACKAGE_VERSION } from "./project-package-manifest";
export type {
  ProjectPackageAssetEntry,
  ProjectPackageFileEntry,
  ProjectPackageManifest,
} from "./project-package-manifest";

export type ProjectPackageProject = {
  edges: unknown;
  name: string;
  nodes: unknown;
};

export type ProjectPackageProduction = {
  characters?: unknown;
  logline?: string;
  output?: unknown;
  progress?: unknown;
  scenes?: unknown;
  scriptMarkdown?: string;
  scriptReview?: unknown;
  shots?: unknown;
  title?: string;
  tone?: string;
  type?: string;
  workflowDefaults?: unknown;
};

export type ProjectPackageResult = {
  manifest: ProjectPackageManifest;
  missingAssets: Array<string>;
  zip: Uint8Array;
};

export type ParsedProjectPackage = {
  assets: Map<string, Uint8Array>;
  manifest: ProjectPackageManifest;
  production: ProjectPackageProduction;
  project: ProjectPackageProject;
};

export type ProjectPackageImportAsset = {
  newUrl: string;
  oldUrl: string;
  path: string;
  sha256: string;
  size: number;
};

const PRODUCTION_KEYS: ReadonlyArray<keyof ProjectPackageProduction> = [
  "title",
  "tone",
  "type",
  "logline",
  "scriptMarkdown",
  "characters",
  "progress",
  "scenes",
  "scriptReview",
  "shots",
  "workflowDefaults",
  "output",
];

/** production 行 → 可打包快照（只取内容列；run 协调态、userId、updatedAt 不进包）。 */
export function pickProductionSnapshot(raw: unknown): ProjectPackageProduction {
  const rec = asRecord(raw);
  if (!rec) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const key of PRODUCTION_KEYS) {
    if (rec[key] !== undefined) {
      out[key] = rec[key];
    }
  }
  return out;
}

function safeAssetFile(value: string, fallback: string): string {
  const cleaned = value
    .replaceAll(/[^A-Za-z0-9._-]+/g, "-")
    .replaceAll(/\.{2,}/g, ".")
    .replaceAll(/^-+|-+$/g, "");
  return cleaned === "" || cleaned === "." ? fallback : cleaned;
}

function baseNameOfUrl(url: string): string {
  const pathOnly = url.split(/[?#]/)[0] ?? "";
  const last = lastSegments(pathOnly, 1);
  const decoded = (() => {
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  })();
  const safe = safeAssetFile(decoded, "asset.bin");
  return safe.includes(".") ? safe : `${safe}.${imageExtensionOf(url)}`;
}

/** 组装项目包；引用到但读不到的产物记入 manifest.missingAssets，不阻断导出。 */
export function buildProjectPackage(input: {
  assetBytes: ReadonlyMap<string, Uint8Array>;
  exportedAt: string;
  production: ProjectPackageProduction;
  project: ProjectPackageProject;
  projectId: string;
}): ProjectPackageResult {
  const urls = collectArtifactUrls({
    project: { nodes: input.project.nodes, edges: input.project.edges },
    production: input.production,
  });
  const used = new Set<string>(["manifest.json", "project.json", "production.json"]);
  const entries: Array<ZipEntry> = [];
  const assets: Array<ProjectPackageAssetEntry> = [];
  const missingAssets: Array<string> = [];
  urls.forEach((url, index) => {
    const bytes = input.assetBytes.get(url);
    if (bytes === undefined) {
      missingAssets.push(url);
      return;
    }
    const base = baseNameOfUrl(url);
    let fileName = `${String(index + 1).padStart(3, "0")}-${base}`;
    let candidate = `assets/${fileName}`;
    let suffix = 2;
    while (used.has(candidate)) {
      fileName = `${String(index + 1).padStart(3, "0")}-${String(suffix)}-${base}`;
      candidate = `assets/${fileName}`;
      suffix += 1;
    }
    used.add(candidate);
    entries.push({ path: candidate, data: bytes });
    assets.push({
      url,
      path: candidate,
      sha256: sha256HexBytes(bytes),
      size: bytes.byteLength,
    });
  });
  const projectEntry = textEntry(
    "project.json",
    `${JSON.stringify(
      { name: input.project.name, nodes: input.project.nodes, edges: input.project.edges },
      null,
      2,
    )}\n`,
  );
  const productionEntry = textEntry(
    "production.json",
    `${JSON.stringify(input.production, null, 2)}\n`,
  );
  const manifestFiles: Array<ProjectPackageFileEntry> = [projectEntry, productionEntry].map(
    (entry) => ({
      path: entry.path,
      sha256: sha256HexBytes(entry.data),
      size: entry.data.byteLength,
    }),
  );
  const manifest: ProjectPackageManifest = {
    format: PROJECT_PACKAGE_FORMAT,
    version: PROJECT_PACKAGE_VERSION,
    projectId: input.projectId,
    projectName: input.project.name,
    exportedAt: input.exportedAt,
    assets,
    files: manifestFiles,
    missingAssets,
  };
  const manifestEntry = textEntry("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  entries.push(manifestEntry, projectEntry, productionEntry);
  const selfCheckFiles = new Map(entries.map((entry) => [entry.path, entry.data]));
  const selfCheckIssues = verifyV2Integrity(manifest, selfCheckFiles);
  if (selfCheckIssues.length > 0) {
    throw new Error(`项目包导出前自检失败：${selfCheckIssues.join("；")}`);
  }
  const zip = createZip(entries, new Date(input.exportedAt));
  return { manifest, missingAssets, zip };
}

function parseJsonObject(text: string, label: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`项目包的 ${label} 不是有效 JSON`);
  }
  const rec = asRecord(parsed);
  if (Array.isArray(parsed) || !isRecord(parsed) || rec === null) {
    throw new Error(`项目包的 ${label} 应为对象`);
  }
  return rec;
}

function parseJsonEntry(
  files: Map<string, Uint8Array>,
  decoder: TextDecoder,
  name: string,
): Record<string, unknown> {
  const raw = files.get(name);
  if (raw === undefined) {
    throw new Error(`项目包缺少 ${name}`);
  }
  return parseJsonObject(decoder.decode(raw), name);
}

function requireString(value: unknown, message: string): string {
  if (typeof value !== "string") {
    throw new Error(message);
  }
  return value;
}

function requireNonEmptyString(value: unknown, message: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(message);
  }
  return value;
}

function parseMissingAssets(value: unknown): Array<string> {
  return Array.isArray(value) && value.every((item): item is string => typeof item === "string")
    ? value
    : [];
}

/** 读回项目包并校验结构（v2 哈希 / 大小 / 缺件 / 未登记文件一律明说并拒绝；v1 现算哈希）。 */
export function parseProjectPackage(files: Map<string, Uint8Array>): ParsedProjectPackage {
  const decoder = new TextDecoder();
  const manifestRaw = parseJsonEntry(files, decoder, "manifest.json");
  if (manifestRaw["format"] !== PROJECT_PACKAGE_FORMAT) {
    throw new Error("不是 comfy-app 项目包（manifest.format 不匹配）");
  }
  const version = manifestRaw["version"];
  if (version !== 1 && version !== PROJECT_PACKAGE_VERSION) {
    throw new Error(`项目包版本不受支持：${String(version)}`);
  }
  const projectId = requireString(
    manifestRaw["projectId"],
    "项目包 manifest 缺少 projectId 或 projectName",
  );
  const projectName = requireString(
    manifestRaw["projectName"],
    "项目包 manifest 缺少 projectId 或 projectName",
  );
  const parsedAssets = parseManifestAssets({ files, manifestRaw, version });
  const projectRaw = parseJsonEntry(files, decoder, "project.json");
  const name = requireNonEmptyString(projectRaw["name"], "项目包 project.json 缺少项目名");
  const production = pickProductionSnapshot(parseJsonEntry(files, decoder, "production.json"));
  return {
    manifest: {
      format: PROJECT_PACKAGE_FORMAT,
      version,
      projectId,
      projectName,
      exportedAt: typeof manifestRaw["exportedAt"] === "string" ? manifestRaw["exportedAt"] : "",
      assets: parsedAssets.entries,
      files: parsedAssets.fileEntries,
      missingAssets: parseMissingAssets(manifestRaw["missingAssets"]),
    },
    project: { name, nodes: projectRaw["nodes"], edges: projectRaw["edges"] },
    production,
    assets: parsedAssets.assets,
  };
}

/** 从导入清单算出「旧地址 → CAS 逻辑地址」的改写表（按内容哈希去重，不再复制到项目目录）。 */
export function buildImportAssetPlan(input: {
  assets: ReadonlyArray<ProjectPackageAssetEntry>;
  newProjectId?: string;
}): Array<ProjectPackageImportAsset> {
  return input.assets.map((asset) => {
    const segment = lastSegments(asset.path, 1);
    if (!isSafeZipPath(asset.path) || segment === "" || segment.includes("..")) {
      throw new Error(`项目包资产路径不合法：${asset.path}`);
    }
    if (!isSha256Hex(asset.sha256) || !Number.isSafeInteger(asset.size) || asset.size < 0) {
      throw new Error(`项目包资产缺少合法的 sha256 / size：${asset.path}`);
    }
    return {
      oldUrl: asset.url,
      path: asset.path,
      sha256: asset.sha256,
      size: asset.size,
      newUrl: casArtifactUrl(asset.sha256),
    };
  });
}

export function projectPackageFileName(projectId: string): string {
  return `project-${safeFilePart(projectId, "project")}.zip`;
}

export function reviewPackageFileName(projectId: string): string {
  return `review-${safeFilePart(projectId, "project")}.zip`;
}

/** 确认对象是普通记录（导出给测试 / 调用方复用的窄收口）。 */
export function asProjectRecord(value: unknown): Record<string, unknown> | null {
  return Array.isArray(value) || !isRecord(value) ? null : asRecord(value);
}
