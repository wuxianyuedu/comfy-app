/* sequential-await: 逐镜读图受产物根 IO 与解码内存约束，刻意顺序等待不并发读爆内存 */
/**
 * 硬一致性读数的**服务端生产者**：把会话 / 项目的真实角色卡、视觉圣经与镜头图
 * 归一成圣经资产 + 镜头读数列，交给 `consistency-gate` 纯判据评分，并接上
 * `promptLintIssues` 做提示词合规检查。只读，不写库、不起生成。
 *
 * 「未实现」与「没量到」在这里严格分开：没有人脸 / 道具 / 画风评测器就显式声明
 * 未实现；有评测器（色板直方图）但图未生成 / 解码失败则记没量到并附原因。
 */
import "server-only";

import { decodePng } from "~/lib/character/quality-check";
import { logger } from "~/lib/core/logger";
import { errorMessage } from "~/lib/error-message";
import { asRecord } from "~/lib/is-record";
import {
  promptLintIssues,
  promptLintRulesOf,
  type PromptLintIssue,
} from "~/lib/production/prompt-lint";
import {
  normalizeBibleAsset,
  type BibleAnchor,
  type BibleAsset,
  type BibleRef,
} from "~/lib/workshop/consistency-bible";
import {
  consistencyQueue,
  resolveThresholds,
  type ConsistencyCode,
  type ConsistencyRow,
  type ConsistencyThresholds,
} from "~/lib/workshop/consistency-gate";
import {
  colorSwatchesOf,
  CONSISTENCY_UNIMPLEMENTED_CAPABILITIES,
  consistencyReadingOf,
  firstHexOf,
  UNIMPLEMENTED_BIBLE_ANCHORS,
} from "~/lib/workshop/consistency-measure";
import { resolveMediaBytes } from "~/lib/workshop/media-source.server";
import type { QcQueue } from "~/lib/workshop/qc-report";

import * as orchestrator from "./orchestrator";
import { readProductionContent } from "./production-bridge";

export type MediaBytesOutcome = { bytes: Uint8Array; ok: true } | { ok: false; reason: string };

export type ConsistencySource = {
  characters: ReadonlyArray<unknown>;
  negativeExtra?: string | null | undefined;
  shots: ReadonlyArray<unknown>;
  visualBible?: string | null | undefined;
};

export type ConsistencyCheckRow = ConsistencyRow & {
  /** 读不到镜头图 / 解码失败时的可读原因（正常为空）。 */
  note?: string;
};

export type ConsistencyCheckResult = {
  projectId: string;
  promptLint: Array<PromptLintIssue>;
  queue: QcQueue<ConsistencyCode>;
  rows: Array<ConsistencyCheckRow>;
  thresholds: ConsistencyThresholds;
};

/** 从角色卡的定妆照 / 三视图 / 服装 / 色号构造圣经资产，全部经 normalizeBibleAsset 归一。 */
export function bibleAssetsOf(
  characters: ReadonlyArray<unknown>,
  visualBible = "",
): Array<BibleAsset> {
  const assets: Array<BibleAsset> = [];
  for (const item of characters) {
    const card = asRecord(item);
    if (card === null) {
      continue;
    }
    const id = typeof card["id"] === "string" ? card["id"].trim() : "";
    const name = typeof card["name"] === "string" ? card["name"].trim() : "";
    const version =
      typeof card["rev"] === "number" && Number.isFinite(card["rev"]) ? card["rev"] : 1;
    const anchors: Array<BibleAnchor> = [];
    const push = (kind: BibleAnchor["kind"], raw: unknown) => {
      if (typeof raw === "string" && raw.trim() !== "") {
        anchors.push({ id: kind, kind, ref: raw.trim() });
      }
    };
    push("threeView", card["threeViewUrl"]);
    push("costumeVariant", card["costume"]);
    const appearance = typeof card["appearance"] === "string" ? card["appearance"] : "";
    const costume = typeof card["costume"] === "string" ? card["costume"] : "";
    const swatch = firstHexOf(appearance) ?? firstHexOf(costume) ?? firstHexOf(visualBible);
    if (swatch !== null) {
      push("colorSwatch", swatch);
    }
    const asset = normalizeBibleAsset({ anchors, id, kind: "character", name, version });
    if (asset !== null) {
      assets.push(asset);
    }
  }
  return assets;
}

function shotDeclarationsOf(shot: Record<string, unknown>): Array<BibleRef> {
  const ids = Array.isArray(shot["characterIds"]) ? shot["characterIds"] : [];
  return ids
    .filter((id): id is string => typeof id === "string" && id.trim() !== "")
    .map((id) => ({ assetId: id.trim(), kind: "character" as const }));
}

/** 单镜色板读数：有色号锚点且镜头图能解码成 PNG 时才产出 paletteHit。 */
async function paletteReadingOf(
  imageUrl: string,
  swatches: ReturnType<typeof colorSwatchesOf>,
  loadBytes: (src: string) => Promise<MediaBytesOutcome>,
): Promise<{ note?: string; paletteHit?: number }> {
  if (swatches.length === 0) {
    return { note: "缺色号锚点，色板未量到" };
  }
  const loaded = await loadBytes(imageUrl);
  if (!loaded.ok) {
    return { note: loaded.reason };
  }
  const decoded = decodePng(loaded.bytes);
  if (decoded === null) {
    return { note: "镜头图不是可解码的 PNG，色板未量到" };
  }
  const reading = consistencyReadingOf(decoded, swatches);
  return reading.paletteHit === undefined
    ? { note: "色板未量到" }
    : { paletteHit: reading.paletteHit };
}

function promptShotsOf(
  source: ConsistencySource,
): Array<{ id: string; negativePrompt: string; prompt: string }> {
  const out: Array<{ id: string; negativePrompt: string; prompt: string }> = [];
  for (const item of source.shots) {
    const shot = asRecord(item);
    const id = typeof shot?.["id"] === "string" ? shot["id"].trim() : "";
    if (shot === null || id === "") {
      continue;
    }
    out.push({
      id,
      negativePrompt: typeof shot["negativePrompt"] === "string" ? shot["negativePrompt"] : "",
      prompt: typeof shot["prompt"] === "string" ? shot["prompt"] : "",
    });
  }
  return out;
}

async function checkRowOf(input: {
  assets: ReadonlyArray<BibleAsset>;
  id: string;
  loadBytes: (src: string) => Promise<MediaBytesOutcome>;
  shot: Record<string, unknown>;
  swatches: ReturnType<typeof colorSwatchesOf>;
  thresholds: ConsistencyThresholds;
}): Promise<ConsistencyCheckRow> {
  const { assets, id, loadBytes, shot, swatches, thresholds } = input;
  const imageUrl = typeof shot["imageUrl"] === "string" ? shot["imageUrl"].trim() : "";
  const reading =
    imageUrl === ""
      ? { note: "镜头图尚未生成，色板未量到" }
      : await paletteReadingOf(imageUrl, swatches, loadBytes);
  return {
    assets,
    declarations: shotDeclarationsOf(shot),
    id,
    reading: reading.paletteHit === undefined ? {} : { paletteHit: reading.paletteHit },
    thresholds,
    unimplemented: CONSISTENCY_UNIMPLEMENTED_CAPABILITIES,
    unimplementedAnchors: UNIMPLEMENTED_BIBLE_ANCHORS,
    ...(reading.note === undefined ? {} : { note: reading.note }),
  };
}

/** 对一份会话 / 项目内容面算出完整一致性报告；注入 loadBytes 便于纯单测。 */
export async function measureConsistency(
  source: ConsistencySource,
  loadBytes: (src: string) => Promise<MediaBytesOutcome>,
): Promise<{
  promptLint: Array<PromptLintIssue>;
  queue: QcQueue<ConsistencyCode>;
  rows: Array<ConsistencyCheckRow>;
  thresholds: ConsistencyThresholds;
}> {
  const visualBible = source.visualBible?.trim() ?? "";
  const assets = bibleAssetsOf(source.characters, visualBible);
  const swatches = colorSwatchesOf(assets, visualBible);
  const thresholds = resolveThresholds();
  const rows: Array<ConsistencyCheckRow> = [];
  for (const item of source.shots) {
    const shot = asRecord(item);
    const id = typeof shot?.["id"] === "string" ? shot["id"].trim() : "";
    if (shot === null || id === "") {
      continue;
    }
    rows.push(await checkRowOf({ assets, id, loadBytes, shot, swatches, thresholds }));
  }
  const promptLint = promptLintIssues(
    promptShotsOf(source),
    promptLintRulesOf({ negativeExtra: source.negativeExtra, visualBible }),
  );
  return { promptLint, queue: consistencyQueue(rows), rows, thresholds };
}

/** 生产侧媒体字节读取：失败留可读原因并记日志，不让一张坏图炸掉整集读数。 */
async function loadMediaBytes(src: string): Promise<MediaBytesOutcome> {
  try {
    const resolved = await resolveMediaBytes(src, "");
    return { bytes: resolved.buffer, ok: true };
  } catch (error_: unknown) {
    const reason = errorMessage(error_, "读取镜头图失败");
    logger.warn(`一致性读数${reason}：${src.slice(0, 120)}`);
    return { ok: false, reason };
  }
}

/** 按项目读生产内容算一致性；项目不存在抛可行动错误。 */
export async function checkProductionConsistency(
  projectId: string,
): Promise<ConsistencyCheckResult> {
  const content = await readProductionContent(projectId);
  if (content === null) {
    throw new Error(`工坊项目不存在：${projectId}`);
  }
  const measured = await measureConsistency(
    {
      characters: content.characters,
      negativeExtra: content.negativeExtra,
      shots: content.shots,
      visualBible: content.visualBible,
    },
    loadMediaBytes,
  );
  return { projectId, ...measured };
}

/** MCP 入口：按会话 id 解析绑定项目并给出这一集的一致性读数（只读）。 */
export async function checkSessionConsistency(sessionId: string): Promise<ConsistencyCheckResult> {
  const state = await orchestrator.getSession(sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${sessionId}`);
  }
  const projectId = state.projectId;
  if (projectId !== null && projectId !== "") {
    const content = await readProductionContent(projectId);
    if (content !== null) {
      const measured = await measureConsistency(
        {
          characters: content.characters,
          negativeExtra: content.negativeExtra,
          shots: content.shots,
          visualBible: content.visualBible,
        },
        loadMediaBytes,
      );
      return { projectId, ...measured };
    }
  }
  /* 桥之前的遗留会话：权威内容仍在会话行里，不凭空造项目 id。 */
  const measured = await measureConsistency(
    {
      characters: state.characters,
      negativeExtra: state.meta.negativeExtra,
      shots: state.shots,
      visualBible: state.meta.visualBible,
    },
    loadMediaBytes,
  );
  return { projectId: projectId ?? "", ...measured };
}
