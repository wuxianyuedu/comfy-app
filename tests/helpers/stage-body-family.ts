/**
 * 工坊中间列那一族的文件清单（#6444 从 `WorkshopStageBody.tsx` 832 行拆成五份）。
 *
 * 源码档判据问的是「六段都接上了吗」「容器类名有没有第二处」，问的**不是**它写在
 * 哪个文件里 —— 所以拆件之后按**族**读，判据的语义一字不改（与 #6601 同口径）。
 */
export const WORKSHOP_STAGE_BODY_FAMILY = [
  "WorkshopStageBody.tsx",
  "WorkshopStageChrome.tsx",
  "WorkshopStageViews.tsx",
  "ScriptStage.tsx",
] as const;
