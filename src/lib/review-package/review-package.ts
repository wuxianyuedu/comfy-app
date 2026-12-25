/**
 * 评审包组装（FR-TM-02）：把剧本、分镜表、关键帧（定稿 / 草图）、角色定妆照 / 三视图和
 * 空的 `review.yaml` 打成 zip。纯函数：产物字节由调用方按 URL 预先读成 Map 注入，本层不碰磁盘。
 */
import {
  REVIEW_PACKAGE_VERSION,
  buildShotsCsv,
  imageExtensionOf,
  normalizeReviewCharacters,
  normalizeReviewShots,
  reviewProjectFingerprint,
  safeFilePart,
  type ReviewPackageCharacter,
  type ReviewPackageDocument,
  type ReviewPackageShot,
} from "./review-doc";
import { serializeReviewYaml } from "./review-yaml";
import { createZip, textEntry, type ZipEntry } from "./zip";

export type ReviewPackageInput = {
  /** 产物地址 → 字节（读不到的地址不放 Map；对应引用落 null 并记入 missingAssets）。 */
  assetBytes: ReadonlyMap<string, Uint8Array>;
  characters: ReadonlyArray<ReviewPackageCharacter>;
  generatedAt: string;
  projectId: string;
  projectTitle: string;
  scriptMarkdown: string;
  shots: ReadonlyArray<ReviewPackageShot>;
};

export type ReviewPackageResult = {
  document: ReviewPackageDocument;
  missingAssets: Array<string>;
  zip: Uint8Array;
};

function withSuffix(filePath: string, suffix: number): string {
  const dot = filePath.lastIndexOf(".");
  if (dot <= filePath.lastIndexOf("/")) {
    return `${filePath}-${String(suffix)}`;
  }
  return `${filePath.slice(0, dot)}-${String(suffix)}${filePath.slice(dot)}`;
}

function uniquePath(filePath: string, used: Set<string>): string {
  if (!used.has(filePath)) {
    used.add(filePath);
    return filePath;
  }
  let suffix = 2;
  while (used.has(withSuffix(filePath, suffix))) {
    suffix += 1;
  }
  const next = withSuffix(filePath, suffix);
  used.add(next);
  return next;
}

/** 从 production 行原始 JSON 归一后组装评审包。 */
export function buildReviewPackageFromRaw(input: {
  assetBytes: ReadonlyMap<string, Uint8Array>;
  charactersRaw: unknown;
  generatedAt: string;
  projectId: string;
  projectTitle: string;
  scriptMarkdown: string;
  shotsRaw: unknown;
}): ReviewPackageResult {
  return buildReviewPackage({
    assetBytes: input.assetBytes,
    generatedAt: input.generatedAt,
    projectId: input.projectId,
    projectTitle: input.projectTitle,
    scriptMarkdown: input.scriptMarkdown,
    shots: normalizeReviewShots(input.shotsRaw),
    characters: normalizeReviewCharacters(input.charactersRaw),
  });
}

export function buildReviewPackage(input: ReviewPackageInput): ReviewPackageResult {
  const usedPaths = new Set<string>(["script.md", "shots.csv", "review.yaml"]);
  const entries: Array<ZipEntry> = [];
  const missingAssets: Array<string> = [];
  const addAsset = (url: string, plannedPath: string): string | null => {
    const bytes = input.assetBytes.get(url);
    if (bytes === undefined) {
      if (!missingAssets.includes(url)) {
        missingAssets.push(url);
      }
      return null;
    }
    const path = uniquePath(plannedPath, usedPaths);
    entries.push({ path, data: bytes });
    return path;
  };
  const shots = input.shots.map((shot) => {
    const number = String(shot.number).padStart(2, "0");
    const frame =
      shot.imageUrl === null
        ? null
        : addAsset(shot.imageUrl, `frames/shot-${number}-final.${imageExtensionOf(shot.imageUrl)}`);
    const sketch =
      shot.previewUrl === null
        ? null
        : addAsset(
            shot.previewUrl,
            `frames/shot-${number}-sketch.${imageExtensionOf(shot.previewUrl)}`,
          );
    return {
      id: shot.id,
      number: shot.number,
      frame,
      sketch,
      pass: null,
      note: "",
      rating: null,
    };
  });
  const characters = input.characters.map((character, index) => {
    const safeId = safeFilePart(character.id, `char-${String(index + 1)}`);
    const portrait =
      character.portraitUrl === null
        ? null
        : addAsset(
            character.portraitUrl,
            `characters/${safeId}-portrait.${imageExtensionOf(character.portraitUrl)}`,
          );
    const threeView =
      character.threeViewUrl === null
        ? null
        : addAsset(
            character.threeViewUrl,
            `characters/${safeId}-threeview.${imageExtensionOf(character.threeViewUrl)}`,
          );
    return {
      id: character.id,
      name: character.name,
      portrait,
      threeView,
      pass: null,
      note: "",
      rating: null,
    };
  });
  const document: ReviewPackageDocument = {
    version: REVIEW_PACKAGE_VERSION,
    projectId: input.projectId,
    projectTitle: input.projectTitle,
    fingerprint: reviewProjectFingerprint(input),
    generatedAt: input.generatedAt,
    script: { pass: null, note: "", rating: null },
    shots,
    characters,
  };
  entries.push(
    textEntry("script.md", input.scriptMarkdown),
    textEntry("shots.csv", buildShotsCsv(input.shots)),
    textEntry("review.yaml", serializeReviewYaml(document)),
  );
  const zip = createZip(entries, new Date(input.generatedAt));
  return { document, missingAssets, zip };
}
