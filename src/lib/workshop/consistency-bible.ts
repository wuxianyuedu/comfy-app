/**
 * 角色 / 场景 / 道具「圣经」的结构化资产模型（ISSUE #5505 / FR-QA-10）：
 * 锚点不是提示词里的一句描述，而是可被系列 / 集 / 镜头引用的具名资产。
 * 纯数据 + 宽容归一，不做 IO；DB 落表属后续实体化，这里先把形状与判据立住。
 */
import { asRecord, isUnknownArray } from "~/lib/is-record";

export const BIBLE_KINDS = ["character", "prop", "scene"] as const;
export type BibleKind = (typeof BIBLE_KINDS)[number];

export const BIBLE_ANCHOR_KINDS = [
  "colorSwatch",
  "costumeVariant",
  "expressionSheet",
  "faceEmbedding",
  "propFrontBack",
  "sceneLayout",
  "styleEmbedding",
  "threeView",
] as const;
export type BibleAnchorKind = (typeof BIBLE_ANCHOR_KINDS)[number];

/** 一类资产必备的结构锚点（缺了给可读提示）；embedding 单独按「缺模型/缺参考」落没量到。 */
export const BIBLE_STRUCTURAL_ANCHORS: Record<BibleKind, ReadonlyArray<BibleAnchorKind>> = {
  character: ["colorSwatch", "costumeVariant", "expressionSheet", "threeView"],
  prop: ["colorSwatch", "propFrontBack"],
  scene: ["colorSwatch", "sceneLayout"],
};

export const BIBLE_ANCHOR_LABELS: Record<BibleAnchorKind, string> = {
  colorSwatch: "色号",
  costumeVariant: "服装套装变体",
  expressionSheet: "表情包",
  faceEmbedding: "角色人脸 embedding 参考",
  propFrontBack: "道具正反面",
  sceneLayout: "场景空间图",
  styleEmbedding: "画风 embedding 参考",
  threeView: "三视图",
};

/** 一个具名锚点；ref 可为空（缺资产 ⇒ 归一成「没量到」，不冒充已备齐）。 */
export type BibleAnchor = {
  id: string;
  kind: BibleAnchorKind;
  ref?: string;
};

/** 一份圣经资产；version 递增，被引用的资产禁止静默覆盖（与 seriesAsset.version 同口径）。 */
export type BibleAsset = {
  anchors: Array<BibleAnchor>;
  id: string;
  kind: BibleKind;
  name: string;
  version: number;
};

/** 镜头对圣经资产的引用（引用而非拷贝：改资产，引用方随之更新）。 */
export type BibleRef = {
  assetId: string;
  kind: BibleKind;
};

const KIND_SET = new Set<string>(BIBLE_KINDS);
const ANCHOR_SET = new Set<string>(BIBLE_ANCHOR_KINDS);

function isBibleKind(value: string): value is BibleKind {
  return KIND_SET.has(value);
}

function isBibleAnchorKind(value: string): value is BibleAnchorKind {
  return ANCHOR_SET.has(value);
}

function normalizeBibleAnchor(item: unknown): BibleAnchor | null {
  const a = asRecord(item);
  if (a === null) {
    return null;
  }
  const anchorKind = typeof a["kind"] === "string" ? a["kind"] : "";
  const anchorId = typeof a["id"] === "string" ? a["id"].trim() : "";
  if (!isBibleAnchorKind(anchorKind) || anchorId === "") {
    return null;
  }
  const ref = typeof a["ref"] === "string" ? a["ref"].trim() : "";
  return { id: anchorId, kind: anchorKind, ...(ref === "" ? {} : { ref }) };
}

/** 宽容解析一份资产；缺 id / 非法 kind → null（脏数据不进判据）。 */
export function normalizeBibleAsset(raw: unknown): BibleAsset | null {
  const obj = asRecord(raw);
  if (obj === null) {
    return null;
  }
  const id = typeof obj["id"] === "string" ? obj["id"].trim() : "";
  const kind = typeof obj["kind"] === "string" ? obj["kind"] : "";
  if (id === "" || !isBibleKind(kind)) {
    return null;
  }
  const anchors: Array<BibleAnchor> = [];
  if (isUnknownArray(obj["anchors"])) {
    for (const item of obj["anchors"]) {
      const anchor = normalizeBibleAnchor(item);
      if (anchor !== null) {
        anchors.push(anchor);
      }
    }
  }
  return {
    anchors,
    id,
    kind,
    name: typeof obj["name"] === "string" ? obj["name"].trim() : "",
    version:
      typeof obj["version"] === "number" && Number.isFinite(obj["version"]) ? obj["version"] : 1,
  };
}

/** 按 id 解析引用：引用 vs 拷贝的分界在这里——返回的是资产本体，不是复制字段。 */
export function resolveBibleRefs(
  refs: ReadonlyArray<BibleRef>,
  assets: ReadonlyArray<BibleAsset>,
): { missing: Array<BibleRef>; resolved: Array<BibleAsset> } {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const missing: Array<BibleRef> = [];
  const resolved: Array<BibleAsset> = [];
  for (const ref of refs) {
    const asset = byId.get(ref.assetId);
    if (!asset || asset.kind !== ref.kind) {
      missing.push(ref);
    } else {
      resolved.push(asset);
    }
  }
  return { missing, resolved };
}

/** 资产是否具备某类锚点且 ref 非空（空 ref 等同没备齐）。 */
export function hasAnchor(asset: BibleAsset, kind: BibleAnchorKind): boolean {
  return asset.anchors.some((anchor) => anchor.kind === kind && Boolean(anchor.ref?.trim()));
}
