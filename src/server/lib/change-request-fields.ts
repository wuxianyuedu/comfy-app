/** 变更单内容字段工具（纯函数，不引 server-only）：核心与适配器共用。 */
import { isRecord } from "~/lib/is-record";
import type { production } from "~/server/db/schema";

export type ChangeRequestStatus = "pending" | "approved" | "rejected";

export type ContentPatch = {
  characters?: unknown;
  scenes?: unknown;
  scriptMarkdown?: string | undefined;
  scriptReview?: unknown;
  shots?: unknown;
};

const CONTENT_KEYS = ["scriptMarkdown", "scriptReview", "characters", "scenes", "shots"] as const;

export function pickPatch(patch: ContentPatch): ContentPatch {
  const picked: ContentPatch = {};
  if (patch.scriptMarkdown !== undefined) {
    picked.scriptMarkdown = patch.scriptMarkdown;
  }
  if (patch.scriptReview !== undefined) {
    picked.scriptReview = patch.scriptReview;
  }
  if (patch.characters !== undefined) {
    picked.characters = patch.characters;
  }
  if (patch.scenes !== undefined) {
    picked.scenes = patch.scenes;
  }
  if (patch.shots !== undefined) {
    picked.shots = patch.shots;
  }
  return picked;
}

export function contentFieldsOf(row: typeof production.$inferSelect | undefined): ContentPatch {
  if (!row) {
    return {};
  }
  return {
    scriptMarkdown: row.scriptMarkdown,
    scriptReview: row.scriptReview,
    characters: row.characters,
    scenes: row.scenes,
    shots: row.shots,
  };
}

export function changedOnly(before: ContentPatch, after: ContentPatch): ContentPatch {
  const outBefore: ContentPatch = {};
  for (const key of CONTENT_KEYS) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      /* 已按字段判等：对象/数组同一引用之外不会误判；这里只写发生变化的列。 */
      (outBefore as Record<string, unknown>)[key] = before[key];
    }
  }
  return outBefore;
}

export function statusOf(value: string): ChangeRequestStatus {
  return value === "approved" || value === "rejected" ? value : "pending";
}

export function parsePatchText(text: string): ContentPatch {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) {
    return {};
  }
  const patch: ContentPatch = {};
  if (typeof parsed["scriptMarkdown"] === "string") {
    patch.scriptMarkdown = parsed["scriptMarkdown"];
  }
  if ("scriptReview" in parsed) {
    patch.scriptReview = parsed["scriptReview"];
  }
  if ("characters" in parsed) {
    patch.characters = parsed["characters"];
  }
  if ("scenes" in parsed) {
    patch.scenes = parsed["scenes"];
  }
  if ("shots" in parsed) {
    patch.shots = parsed["shots"];
  }
  return patch;
}
