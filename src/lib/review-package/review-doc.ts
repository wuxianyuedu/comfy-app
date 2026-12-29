/**
 * 评审包文档层（FR-TM-02）：镜头 / 角色归一、项目指纹、`shots.csv` 与 `review.yaml` 的
 * 生成与解析。纯函数，不碰 IO / 数据库 / 时钟（时间由调用方传入）。
 */
import { asRecord, isRecord } from "~/lib/is-record";
import { ARTIFACT_ROOT_DIR, ARTIFACT_URL_PREFIX } from "~/lib/media/output-layout";
import { compareText } from "~/lib/ordered-set";
import { shotNumber } from "~/lib/workshop/shot-label";

export const REVIEW_PACKAGE_VERSION = 1;

export type ReviewPackageShot = {
  description: string;
  dialogue: string;
  duration: number | null;
  id: string;
  imageUrl: string | null;
  number: number;
  previewUrl: string | null;
};

export type ReviewPackageCharacter = {
  id: string;
  name: string;
  portraitUrl: string | null;
  threeViewUrl: string | null;
};

export type ReviewPackageDecision = {
  note: string;
  pass: boolean | null;
  rating: number | null;
};

export type ReviewPackageDocument = {
  characters: Array<
    ReviewPackageDecision & {
      id: string;
      name: string;
      portrait: string | null;
      threeView: string | null;
    }
  >;
  fingerprint: string;
  generatedAt: string;
  projectId: string;
  projectTitle: string;
  script: ReviewPackageDecision;
  shots: Array<
    ReviewPackageDecision & {
      frame: string | null;
      id: string;
      number: number;
      sketch: string | null;
    }
  >;
  version: number;
};

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** production.shots JSON → 评审包镜头表（按镜号升序；缺 id / 非对象条目跳过）。 */
export function normalizeReviewShots(raw: unknown): Array<ReviewPackageShot> {
  const list: Array<unknown> = Array.isArray(raw) ? raw : [];
  const shots: Array<ReviewPackageShot> = [];
  for (const item of list) {
    const rec = asRecord(item);
    if (!rec) {
      continue;
    }
    const id = textOrNull(rec["id"]);
    if (id === null) {
      continue;
    }
    const durationRaw = rec["duration"];
    const duration =
      typeof durationRaw === "number" && Number.isFinite(durationRaw) && durationRaw > 0
        ? durationRaw
        : null;
    shots.push({
      id,
      number: shotNumber(typeof rec["index"] === "number" ? rec["index"] : 1),
      description: typeof rec["description"] === "string" ? rec["description"] : "",
      dialogue: typeof rec["dialogue"] === "string" ? rec["dialogue"] : "",
      duration,
      imageUrl: textOrNull(rec["imageUrl"]),
      previewUrl: textOrNull(rec["previewUrl"]),
    });
  }
  return shots.sort((a, b) => a.number - b.number || compareText(a.id, b.id));
}

/** production.characters JSON → 评审包角色表（缺 id 的条目跳过）。 */
export function normalizeReviewCharacters(raw: unknown): Array<ReviewPackageCharacter> {
  const list: Array<unknown> = Array.isArray(raw) ? raw : [];
  const characters: Array<ReviewPackageCharacter> = [];
  for (const item of list) {
    const rec = asRecord(item);
    if (!rec) {
      continue;
    }
    const id = textOrNull(rec["id"]);
    if (id === null) {
      continue;
    }
    characters.push({
      id,
      name: typeof rec["name"] === "string" && rec["name"].trim() !== "" ? rec["name"].trim() : id,
      portraitUrl: textOrNull(rec["portraitUrl"]),
      threeViewUrl: textOrNull(rec["threeViewUrl"]),
    });
  }
  return characters;
}

/** 项目指纹：FNV-1a 64 位（纯 JS，不依赖 node:crypto，浏览器 / 服务端同口径）。 */
export function fnv1a64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let hash = 0xcb_f2_9c_e4_84_22_23_25n;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * 0x01_00_00_00_01_b3n) & 0xff_ff_ff_ff_ff_ff_ff_ffn;
  }
  return `fnv1a64:${hash.toString(16).padStart(16, "0")}`;
}

/** 项目指纹取剧本、镜头表、角色表三块内容（任何一块变了 → 旧意见标为「对应旧版」）。 */
export function reviewProjectFingerprint(input: {
  characters: ReadonlyArray<ReviewPackageCharacter>;
  projectId: string;
  scriptMarkdown: string;
  shots: ReadonlyArray<ReviewPackageShot>;
}): string {
  return fnv1a64(
    JSON.stringify({
      projectId: input.projectId,
      scriptMarkdown: input.scriptMarkdown,
      shots: input.shots.map((shot) => ({
        id: shot.id,
        number: shot.number,
        description: shot.description,
        dialogue: shot.dialogue,
        duration: shot.duration,
        imageUrl: shot.imageUrl,
        previewUrl: shot.previewUrl,
      })),
      characters: input.characters.map((character) => ({
        id: character.id,
        name: character.name,
        portraitUrl: character.portraitUrl,
        threeViewUrl: character.threeViewUrl,
      })),
    }),
  );
}

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "svg"]);

/** URL 扩展名（只收安全短字母数字；没有就按 png）。 */
export function imageExtensionOf(url: string): string {
  const pathOnly = url.split(/[?#]/)[0] ?? "";
  const matched = /\.(?<ext>[A-Za-z0-9]{1,5})$/.exec(pathOnly);
  const ext = matched?.groups?.["ext"]?.toLowerCase() ?? "";
  return IMAGE_EXTENSIONS.has(ext) ? ext : "png";
}

/** 包内文件名安全段（非 `[A-Za-z0-9_-]` 折成 `-`，空串回落 fallback）。 */
export function safeFilePart(value: string, fallback: string): string {
  const cleaned = value.replaceAll(/[^A-Za-z0-9_-]+/g, "-").replaceAll(/^-+|-+$/g, "");
  return cleaned === "" ? fallback : cleaned;
}

function csvField(value: string): string {
  if (value.includes(",") || value.includes('"') || value.includes("\r") || value.includes("\n")) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

/** `shots.csv`：镜号 / 描述 / 台词 / 时长（秒）。 */
export function buildShotsCsv(shots: ReadonlyArray<ReviewPackageShot>): string {
  const lines = ["number,description,dialogue,duration"];
  for (const shot of shots) {
    lines.push(
      [
        String(shot.number),
        csvField(shot.description),
        csvField(shot.dialogue),
        shot.duration === null ? "" : String(shot.duration),
      ].join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}

/** 递归扫描对象 / 数组里的产物地址（前缀取自 output-layout 唯一出处；去重、保序）。 */
export function collectArtifactUrls(value: unknown, limit = 500): Array<string> {
  const found: Array<string> = [];
  const seen = new Set<string>();
  const prefixes = [`${ARTIFACT_URL_PREFIX}/`, `/${ARTIFACT_ROOT_DIR}/`];
  const visit = (node: unknown, depth: number) => {
    if (found.length >= limit || depth > 40) {
      return;
    }
    if (typeof node === "string") {
      const looksLikeArtifact = prefixes.some((prefix) => node.startsWith(prefix));
      if (looksLikeArtifact && !/\s|["']/.test(node) && !seen.has(node)) {
        seen.add(node);
        found.push(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item, depth + 1);
      }
      return;
    }
    if (isRecord(node)) {
      for (const item of Object.values(node)) {
        visit(item, depth + 1);
      }
    }
  };
  visit(value, 0);
  return found;
}

/** 将对象 / 数组里出现的旧产物地址逐字替换为新地址（导入项目包后的落点改写）。 */
export function rewriteArtifactUrls(value: string, mapping: ReadonlyMap<string, string>): string;
export function rewriteArtifactUrls(value: unknown, mapping: ReadonlyMap<string, string>): unknown;
export function rewriteArtifactUrls(value: unknown, mapping: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string") {
    return mapping.get(value) ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => rewriteArtifactUrls(item, mapping));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = rewriteArtifactUrls(item, mapping);
    }
    return out;
  }
  return value;
}
