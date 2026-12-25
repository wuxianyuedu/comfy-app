import type { HumanVerdict } from "~/lib/production/review-types";
import type { ShotRunView, CharacterRunView } from "./run-types-parts";

/** 由整份 production 归一的规划视图。 */
export type ProductionRunView = {
  characterCount: number;
  /** 角色卡的人工裁决视图（相关记录）；无 id 的脏项不进这里。 */
  characters: Array<CharacterRunView>;
  filmRendered: boolean;
  hasScript: boolean;
  /** 还没有定妆照的角色数（相关记录）：>0 才有「出角色参考图」这一步。 */
  portraitPendingCount?: number;
  /** 当前剧本的指纹（`scriptDigestOf`）：剧本变了指纹就变，是「基于改动续跑」的剧本侧判据。 */
  scriptDigest: string;
  /** 剧本人工裁决（相关记录）：`digest` 快照与当前剧本指纹相等才新鲜（有效）。没裁决过 → null/缺省。 */
  scriptHumanVerdict?: HumanVerdict | null;
  /** 剧本拆场景校验问题（非空 ⇒ 剧本不可拆，run 停在剧本阶段等修改）；正常剧本缺省。 */
  scriptSceneIssues?: Array<string>;
  shots: Array<ShotRunView>;
  /** 有定妆照但还没有三视图的角色数（相关记录）：>0 才有「出角色三视图」这一步。 */
  threeViewPendingCount?: number;
};
