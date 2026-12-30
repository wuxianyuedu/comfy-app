/**
 * 硬一致性门禁（FR-QA-10）：把「锚点」从提示词约束升级为可计算判据。
 * 生成前查声明的圣经资产是否备齐锚点，生成后按色板直方图等已接评测器阈值评分。
 * 不达标进返修队列（与 G-QA-VID 共用出口）；缺参考落「没量到」，缺评测器落「未实现」，
 * 两者都不冒充通过。纯函数，不做多模态推理——外部读数由量测侧写入后由这里收口阈值。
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
import {
  groupQcReports,
  QC_UNIMPLEMENTED_PREFIX,
  type QcItem,
  type QcQueue,
  type QcReport,
} from "./qc-report";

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

/** 四维读数的能力集合：哪些已接评测器、哪些只是声明，必须显式表态。 */
export const CONSISTENCY_CAPABILITIES = [
  "faceSimilarity",
  "paletteHit",
  "propHit",
  "styleDrift",
] as const;
export type ConsistencyCapability = (typeof CONSISTENCY_CAPABILITIES)[number];

/** 尚未接评测器的维度 → 可读原因（面板与 MCP 共用，不散落在调用点）。 */
export const CONSISTENCY_UNIMPLEMENTED_LABELS: Partial<Record<ConsistencyCapability, string>> = {
  faceSimilarity: "角色人脸 embedding 相似度（缺人脸 embedding 评测器）",
  propHit: "道具出现检测（缺道具目标检测评测器）",
  styleDrift: "画风 embedding 漂移（缺画风 embedding 评测器）",
};

/** 阈值可配置；version 进留痕让旧分数可解释。 */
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
  options: {
    /** 数据模型尚无字段的锚点：报「未实现」，不按缺锚点阻断。 */
    unimplementedAnchors?: ReadonlyArray<BibleAnchorKind> | undefined;
  } = {},
): {
  issues: Array<{ anchor: BibleAnchorKind; assetId: string; detail: string }>;
  missing: Array<BibleRef>;
  resolved: Array<BibleAsset>;
  unimplemented: Array<string>;
} {
  const { missing, resolved } = resolveBibleRefs(declarations, assets);
  const issues: Array<{ anchor: BibleAnchorKind; assetId: string; detail: string }> = [];
  const unimplemented: Array<string> = [];
  const skipped = new Set<BibleAnchorKind>(options.unimplementedAnchors ?? []);
  for (const asset of resolved) {
    for (const anchor of BIBLE_STRUCTURAL_ANCHORS[asset.kind]) {
      if (skipped.has(anchor)) {
        unimplemented.push(
          `${QC_UNIMPLEMENTED_PREFIX}${BIBLE_ANCHOR_LABELS[anchor]}锚点（当前数据模型未提供）`,
        );
        continue;
      }
      if (!hasAnchor(asset, anchor)) {
        issues.push({
          anchor,
          assetId: asset.id,
          detail: `${asset.name || asset.id} 缺${BIBLE_ANCHOR_LABELS[anchor]}`,
        });
      }
    }
  }
  return { issues, missing, resolved, unimplemented };
}

type DimensionOutcome = {
  fail?: QcItem<ConsistencyCode>;
  unmeasured?: string;
};
type DimensionEvaluator = (
  reading: ConsistencyReading,
  thresholds: ConsistencyThresholds,
  embeddings: EmbeddingAvailability | undefined,
) => DimensionOutcome;

function checkFace(
  reading: ConsistencyReading,
  thresholds: ConsistencyThresholds,
  embeddings: EmbeddingAvailability | undefined,
): DimensionOutcome {
  if (embeddings?.face === false) {
    return { unmeasured: "角色人脸 embedding（缺模型 / 缺参考）" };
  }
  const value = reading.faceSimilarity;
  if (value === undefined) {
    return { unmeasured: "角色身份相似度" };
  }
  return value < thresholds.faceSimilarityMin
    ? {
        fail: {
          code: "FACE_DRIFT",
          detail: `身份相似度 ${value} < ${thresholds.faceSimilarityMin}`,
          level: "error",
        },
      }
    : {};
}

function checkPalette(
  reading: ConsistencyReading,
  thresholds: ConsistencyThresholds,
): DimensionOutcome {
  const value = reading.paletteHit;
  if (value === undefined) {
    return { unmeasured: "色板命中" };
  }
  return value < thresholds.paletteHitMin
    ? {
        fail: {
          code: "PALETTE_MISS",
          detail: `色板命中 ${value} < ${thresholds.paletteHitMin}`,
          level: "error",
        },
      }
    : {};
}

function checkProp(
  reading: ConsistencyReading,
  thresholds: ConsistencyThresholds,
): DimensionOutcome {
  const value = reading.propHit;
  if (value === undefined) {
    return { unmeasured: "道具命中" };
  }
  return value < thresholds.propHitMin
    ? {
        fail: {
          code: "PROP_MISS",
          detail: `道具命中 ${value} < ${thresholds.propHitMin}`,
          level: "error",
        },
      }
    : {};
}

function checkStyle(
  reading: ConsistencyReading,
  thresholds: ConsistencyThresholds,
  embeddings: EmbeddingAvailability | undefined,
): DimensionOutcome {
  if (embeddings?.style === false) {
    return { unmeasured: "画风 embedding（缺模型 / 缺参考）" };
  }
  const value = reading.styleDrift;
  if (value === undefined) {
    return { unmeasured: "画风漂移" };
  }
  return value > thresholds.styleDriftMax
    ? {
        fail: {
          code: "STYLE_DRIFT",
          detail: `画风漂移 ${value} > ${thresholds.styleDriftMax}`,
          level: "error",
        },
      }
    : {};
}

const DIMENSION_CHECKS: ReadonlyArray<readonly [ConsistencyCapability, DimensionEvaluator]> = [
  ["faceSimilarity", checkFace],
  ["paletteHit", (reading, thresholds) => checkPalette(reading, thresholds)],
  ["propHit", (reading, thresholds) => checkProp(reading, thresholds)],
  ["styleDrift", checkStyle],
];

/** 生成后评分：每项缺读数 / 缺模型参考进 unmeasured，缺评测器进 unimplemented，都不进 items。 */
export function evaluateConsistency(
  input: unknown,
  options: {
    embeddings?: EmbeddingAvailability | undefined;
    thresholds?: Partial<ConsistencyThresholds> | undefined;
    unimplemented?: ReadonlyArray<ConsistencyCapability> | undefined;
  } = {},
): QcReport<ConsistencyCode> {
  const reading = normalizeConsistencyReading(input);
  const thresholds = resolveThresholds(options.thresholds);
  const items: Array<QcItem<ConsistencyCode>> = [];
  const unmeasured: Array<string> = [];
  const unimplemented: Array<string> = (options.unimplemented ?? []).map(
    (capability) =>
      `${QC_UNIMPLEMENTED_PREFIX}${CONSISTENCY_UNIMPLEMENTED_LABELS[capability] ?? capability}`,
  );
  const pending = new Set<ConsistencyCapability>(options.unimplemented ?? []);
  for (const [capability, check] of DIMENSION_CHECKS) {
    if (pending.has(capability)) {
      continue;
    }
    const outcome = check(reading, thresholds, options.embeddings);
    if (outcome.fail !== undefined) {
      items.push(outcome.fail);
    }
    if (outcome.unmeasured !== undefined) {
      unmeasured.push(outcome.unmeasured);
    }
  }
  return { items, unmeasured, unimplemented };
}

/** 一行镜头的完整判据：生成前锚点 + 生成后评分，缺模型按没量到、缺评测器按未实现。 */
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
  /** 尚未接评测器的维度（不判通过也不判失败）。 */
  unimplemented?: ReadonlyArray<ConsistencyCapability>;
  /** 当前数据模型尚无字段的锚点（不按缺锚点阻断）。 */
  unimplementedAnchors?: ReadonlyArray<BibleAnchorKind>;
};

export function consistencyReportOf(row: ConsistencyRow): QcReport<ConsistencyCode> {
  const declaration = checkDeclaredAnchors(row.declarations, row.assets, {
    unimplementedAnchors: row.unimplementedAnchors,
  });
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
    unimplemented: row.unimplemented,
  });
  return {
    items: [...anchorItems, ...scored.items],
    unmeasured: scored.unmeasured,
    unimplemented: [...declaration.unimplemented, ...(scored.unimplemented ?? [])],
  };
}

/** 逐镜汇总返修队列：与生视频质检共用 groupQcReports 出口。 */
export function consistencyQueue(rows: ReadonlyArray<ConsistencyRow>): QcQueue<ConsistencyCode> {
  return groupQcReports(rows.map((row) => ({ id: row.id, report: consistencyReportOf(row) })));
}
