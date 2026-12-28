/**
 * 硬一致性门禁（ISSUE #5505 / FR-QA-10）：把「锚点」从提示词约束升级为可计算判据。
 * 生成前查声明的圣经资产是否备齐锚点，生成后按 embedding / 色板 / 道具 / 画风阈值评分。
 * 不达标进返修队列（与 G-QA-VID 共用出口）；缺模型 / 缺参考落「没量到」，不冒充通过。
 * 纯函数，不做多模态推理——外部评测写入读数后由这里收口阈值。
 */
import { z } from "zod";

import {
  BIBLE_ANCHOR_LABELS,
  BIBLE_STRUCTURAL_ANCHORS,
  hasAnchor,
  resolveBibleRefs,
  type BibleAsset,
  type BibleAnchorKind,
  type BibleRef,
} from "./consistency-bible";
import { groupQcReports, type QcItem, type QcQueue, type QcReport } from "./qc-report";

export type ConsistencyCode =
  | "ANCHOR_MISSING"
  | "FACE_DRIFT"
  | "PALETTE_MISS"
  | "PROP_MISS"
  | "STYLE_DRIFT";

export const CONSISTENCY_CODE_LABELS: Record<ConsistencyCode, string> = {
  ANCHOR_MISSING: "圣经锚点缺失",
  FACE_DRIFT: "角色身份漂移",
  PALETTE_MISS: "色板未命中",
  PROP_MISS: "道具未命中",
  STYLE_DRIFT: "画风漂移",
};

/** 阈值可配置（后续进策略层，不在视图里各写一份）；version 进留痕让旧分数可解释。 */
export type ConsistencyThresholds = {
  faceSimilarityMin: number;
  paletteHitMin: number;
  propHitMin: number;
  styleDriftMax: number;
  version: string;
};

export const DEFAULT_CONSISTENCY_THRESHOLDS: ConsistencyThresholds = {
  faceSimilarityMin: 0.86,
  paletteHitMin: 0.8,
  propHitMin: 0.8,
  styleDriftMax: 0.12,
  version: "consistency-v1",
};

export function resolveThresholds(
  override?: Partial<ConsistencyThresholds>,
): ConsistencyThresholds {
  return { ...DEFAULT_CONSISTENCY_THRESHOLDS, ...override };
}

export const consistencyReadingSchema = z.looseObject({
  faceSimilarity: z.number().min(0).max(1).optional(),
  paletteHit: z.number().min(0).max(1).optional(),
  propHit: z.number().min(0).max(1).optional(),
  styleDrift: z.number().min(0).max(1).optional(),
});
export type ConsistencyReading = z.infer<typeof consistencyReadingSchema>;

/** 缺模型 / 缺参考的开关：false 的维度落「没量到」，不按达标或失败记账。 */
export type EmbeddingAvailability = {
  face?: boolean;
  style?: boolean;
};

/** 归一化外部读数；脏值按「没量到」处理，不让坏数据炸掉门禁面板。 */
export function normalizeConsistencyReading(raw: unknown): ConsistencyReading {
  const parsed = consistencyReadingSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

/** 生成前约束检查：本镜声明使用的圣经资产缺锚点 → 可读提示。 */
export function checkDeclaredAnchors(
  declarations: ReadonlyArray<BibleRef>,
  assets: ReadonlyArray<BibleAsset>,
): {
  issues: Array<{ anchor: BibleAnchorKind; assetId: string; detail: string }>;
  missing: Array<BibleRef>;
  resolved: Array<BibleAsset>;
} {
  const { missing, resolved } = resolveBibleRefs(declarations, assets);
  const issues: Array<{ anchor: BibleAnchorKind; assetId: string; detail: string }> = [];
  for (const asset of resolved) {
    for (const anchor of BIBLE_STRUCTURAL_ANCHORS[asset.kind]) {
      if (!hasAnchor(asset, anchor)) {
        issues.push({
          anchor,
          assetId: asset.id,
          detail: `${asset.name || asset.id} 缺${BIBLE_ANCHOR_LABELS[anchor]}`,
        });
      }
    }
  }
  return { issues, missing, resolved };
}

/** 生成后评分：每项缺读数 / 缺模型参考进 unmeasured，不进 items。 */
export function evaluateConsistency(
  input: unknown,
  options: {
    embeddings?: EmbeddingAvailability | undefined;
    thresholds?: Partial<ConsistencyThresholds> | undefined;
  } = {},
): QcReport<ConsistencyCode> {
  const r = normalizeConsistencyReading(input);
  const t = resolveThresholds(options.thresholds);
  const items: Array<QcItem<ConsistencyCode>> = [];
  const unmeasured: Array<string> = [];
  const fail = (code: ConsistencyCode, detail: string) => {
    items.push({ code, detail, level: "error" });
  };
  const missing = (label: string) => {
    unmeasured.push(label);
  };

  if (options.embeddings?.face === false) {
    missing("角色人脸 embedding（缺模型 / 缺参考）");
  } else if (r.faceSimilarity === undefined) {
    missing("角色身份相似度");
  } else if (r.faceSimilarity < t.faceSimilarityMin) {
    fail("FACE_DRIFT", `身份相似度 ${r.faceSimilarity} < ${t.faceSimilarityMin}`);
  }

  if (r.paletteHit === undefined) {
    missing("色板命中");
  } else if (r.paletteHit < t.paletteHitMin) {
    fail("PALETTE_MISS", `色板命中 ${r.paletteHit} < ${t.paletteHitMin}`);
  }

  if (r.propHit === undefined) {
    missing("道具命中");
  } else if (r.propHit < t.propHitMin) {
    fail("PROP_MISS", `道具命中 ${r.propHit} < ${t.propHitMin}`);
  }

  if (options.embeddings?.style === false) {
    missing("画风 embedding（缺模型 / 缺参考）");
  } else if (r.styleDrift === undefined) {
    missing("画风漂移");
  } else if (r.styleDrift > t.styleDriftMax) {
    fail("STYLE_DRIFT", `画风漂移 ${r.styleDrift} > ${t.styleDriftMax}`);
  }

  return { items, unmeasured };
}

/** 一行镜头的完整判据：生成前锚点 + 生成后评分，缺模型按没量到。 */
export type ConsistencyRow = {
  /** 引用的圣经资产实体（引用而非拷贝）。 */
  assets: ReadonlyArray<BibleAsset>;
  /** 本镜声明使用哪些角色 / 场景 / 道具资产。 */
  declarations: ReadonlyArray<BibleRef>;
  /** 缺模型 / 缺参考的开关。 */
  embeddings?: EmbeddingAvailability;
  id: string;
  /** 外部评测读数（embedding / 色板 / 道具 / 画风）。 */
  reading: unknown;
  /** 阈值覆盖（缺省走 DEFAULT_CONSISTENCY_THRESHOLDS）。 */
  thresholds?: Partial<ConsistencyThresholds>;
};

export function consistencyReportOf(row: ConsistencyRow): QcReport<ConsistencyCode> {
  const declaration = checkDeclaredAnchors(row.declarations, row.assets);
  const anchorItems: Array<QcItem<ConsistencyCode>> = declaration.issues.map((issue) => ({
    code: "ANCHOR_MISSING",
    detail: issue.detail,
    level: "error",
  }));
  for (const ref of declaration.missing) {
    anchorItems.push({
      code: "ANCHOR_MISSING",
      detail: `引用了不存在的${ref.kind}资产 ${ref.assetId}`,
      level: "error",
    });
  }
  const scored = evaluateConsistency(row.reading, {
    embeddings: row.embeddings,
    thresholds: row.thresholds,
  });
  return {
    items: [...anchorItems, ...scored.items],
    unmeasured: scored.unmeasured,
  };
}

/** 逐镜汇总返修队列：与生视频质检共用 groupQcReports 出口。 */
export function consistencyQueue(rows: ReadonlyArray<ConsistencyRow>): QcQueue<ConsistencyCode> {
  return groupQcReports(rows.map((row) => ({ id: row.id, report: consistencyReportOf(row) })));
}
