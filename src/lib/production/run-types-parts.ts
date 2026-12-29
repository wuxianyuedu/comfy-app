import type { ProductionStage } from "~/lib/production/progress";
import type { CharacterAssetKind } from "~/lib/production/character-asset-review";
import type {
  CharacterVerdictMode,
  HumanVerdict,
  ReviewVerdict,
} from "~/lib/production/review-types";

/** 规划器输出的「下一步动作」。 */
export type RunAction =
  | { kind: "idle" }
  | { kind: "done" }
  | { kind: "await_approval"; reason?: string; stage: ProductionStage }
  | { kind: "generate_script" }
  | { kind: "review_script" }
  | { kind: "revise_script" }
  | { kind: "extract_characters" }
  | { characterIds: Array<string>; kind: "review_characters" }
  | {
      asset?: CharacterAssetKind;
      characterId: string;
      kind: "redo_character";
      mode: CharacterVerdictMode;
      source?: "aiReview";
    }
  | { kind: "render_character_refs" }
  | { kind: "render_character_three_views" }
  | { kind: "plan_storyboard" }
  | { kind: "review_storyboard"; shotIds: Array<string> }
  | { imageTier?: "draft" | "final"; kind: "render_images"; shotIds: Array<string> }
  | { kind: "review_shots"; shotIds: Array<string> }
  | { kind: "render_videos"; shotIds: Array<string> }
  | { kind: "review_videos"; shotIds: Array<string> }
  | { kind: "render_film" };

/** 视频质检在规划视图里的收口状态；缺省（老视图 / 未评测）= 未量到。 */
export type ShotVideoQcStatus = "failed" | "none" | "passed" | "unmeasured";

/** 规划器消费的镜头视图（从 `production.shots` 的未知项归一）。 */
export type ShotRunView = {
  approved?: boolean;
  hasClip: boolean;
  hasImage: boolean;
  /** 人工评分 0~5（相关记录，校准读数的人侧输入）；没评 → null/缺省。 */
  humanRating?: number | null;
  /** 人工裁决（相关记录）：`rev` 快照与镜头当前 rev 相等才新鲜（有效）。没裁决过 → null/缺省。 */
  humanVerdict?: HumanVerdict | null;
  id: string;
  /** 用户每改一次该镜就 +1（写入点在 P6-2/P6-3）；缺省 0。 */
  rev: number;
  /** 视频质检读数摘要（未通过 / 没量到 / 通过）；没有 videoQC 读数时缺省。 */
  videoQcDetail?: string;
  videoQcStatus?: ShotVideoQcStatus;
};

/** run 生命周期。`awaiting_approval`=跑到某步停下等用户点头；`paused`=用户主动暂停。 */
export type RunStatus =
  | "idle"
  | "running"
  | "awaiting_approval"
  | "paused"
  | "done"
  | "failed"
  | "cancelled";

/** production 行的最浅读法（字段都可能是未知 JSON，这里宽容读）。 */
export type ProductionLike = {
  characters?: unknown;
  progress?: unknown;
  scriptMarkdown?: unknown;
  scriptReview?: unknown;
  shots?: unknown;
};

/** 一条执行日志：引擎每执行一个动作追加一条，供 CLI / 控制条展示「跑了什么」。 */
export type RunStep = {
  /** 人读摘要（产出了什么 / 失败原因）。 */
  detail: string;
  /** 动作 kind（generate_script / extract_characters / plan_storyboard / render_images / render_film / done / failed…）。 */
  kind: string;
  ok: boolean;
  /** ISO 时间戳。 */
  ts: string;
};

/** 规划器消费的角色卡视图（从 `production.characters` 的未知项归一）。 */
export type CharacterRunView = {
  /** 有可评审的角色卡文本（名字非空）；仅这类角色进入角色卡文本评审。 */
  hasCard?: boolean;
  hasPortrait?: boolean;
  hasThreeView?: boolean;
  /** 人工裁决（相关记录）：`rev` 快照与角色当前 rev 相等才新鲜（有效）。 */
  humanVerdict?: HumanVerdict | null;
  id: string;
  /** 定妆照 / 三视图视觉评审判定（缺省未评）。 */
  portraitReview?: ReviewVerdict | null | undefined;
  /** 用户每改一次该角色就 +1；缺省 0。 */
  rev: number;
  /** 角色卡文本评审判定（缺省未评）。 */
  review?: ReviewVerdict | null;
  threeViewReview?: ReviewVerdict | null;
};

/** 执行日志上限：只保留最近 N 条，避免 run 列无限膨胀。 */
export const RUN_LOG_LIMIT = 80;

/** 自动评审不合格时，每镜最多抽卡重出几次（超过则保留当前结果，避免无限返工）。 */
export const REVIEW_MAX_RETRY = 2;
