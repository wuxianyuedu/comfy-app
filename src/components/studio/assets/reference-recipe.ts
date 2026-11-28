/**
 * 资产库结构化参考配方（ISSUE #5311）——§17 第①层纯派生，放在 `asset.params.referenceRecipe`。
 * 不引 React、不发请求；只把「每张参考图只取什么」收成一处真值，给详情面板与提示词组装共用。
 */
import { isPlainRecord } from "~/lib/is-record";

export type ReferenceRole = "portrait" | "costume" | "pose" | "extra";

export type ReferenceSlot = {
  /** 深度图地址（ControlNet Depth 用；有值时配合 useDepth）。 */
  depthPath?: string;
  label: string;
  localPath: string;
  role: ReferenceRole;
  /** 只取哪一部分（如「脸和发型」「款式和颜色」「动作与位置」）。 */
  take?: string;
  /** 深度图位：只取深度/空间，不取外观。 */
  useDepth?: boolean;
};

export type ReferenceRecipe = {
  slots: Array<ReferenceSlot>;
  style?: string;
};

const ROLE_LABEL: Record<ReferenceRole, string> = {
  portrait: "人像",
  costume: "服装",
  pose: "姿势",
  extra: "附加参考",
};

const ROLE_DEFAULT_TAKE: Record<ReferenceRole, string> = {
  portrait: "脸和发型",
  costume: "款式和颜色",
  pose: "动作与位置",
  extra: "形状",
};

const ROLES: ReadonlyArray<ReferenceRole> = ["portrait", "costume", "pose", "extra"];

/** 外部 JSON 进来的形状逐字段判，不信任 `params` 的断言。 */
export function isReferenceRecipe(value: unknown): value is ReferenceRecipe {
  if (!isPlainRecord(value) || !Array.isArray(value.slots)) {
    return false;
  }
  return value.slots.every((slot) => {
    if (!isPlainRecord(slot)) {
      return false;
    }
    return (
      typeof slot.role === "string" &&
      ROLES.some((role) => role === slot.role) &&
      typeof slot.label === "string" &&
      typeof slot.localPath === "string"
    );
  });
}

/** 参考位 → 带「只取什么」的提示词；Depth 位明确不取外观，避免串戏。 */
export function referencePromptOf(recipe: ReferenceRecipe): { negative: string; positive: string } {
  const parts = recipe.slots.map((slot) => {
    const role = ROLE_LABEL[slot.role];
    const take =
      typeof slot.take === "string" && slot.take.trim() !== ""
        ? slot.take
        : ROLE_DEFAULT_TAKE[slot.role];
    const depth = slot.useDepth === true ? "（只取深度与空间，不取外观）" : "";
    return `@${role} ${slot.label}：只取${take}${depth}`;
  });
  const positive =
    parts.length === 0
      ? ""
      : `参考图：${parts.join("；")}${typeof recipe.style === "string" && recipe.style !== "" ? `；画风：${recipe.style}` : ""}`;
  return {
    negative: "不要把参考图的背景、文字或其它角色带进画面",
    positive,
  };
}
