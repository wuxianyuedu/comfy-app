/**
 * 剧本评审 / 定向改写提示词（从 prompts.ts 拆出，守住文件行数上限）。
 * 评审与改写共用的 rubric 评分加段也收在这里，由 prompts.ts 原路径再导出。
 */
import type { ContentReviewContext } from "./prompt-context";
import type { LLMMessage } from "./types";

/**
 * 评分加段（FR-QA-07）：给了 rubric 文本时追加到评审系统提示词之后，要求模型按
 * 维度打分并输出 `scores`。分数与 `pass` 相互独立（低分但勉强可用可 pass=true）。
 * rubric 文本由调用方用 `renderRubricForPrompt` 渲染（本文件不 import production 域，
 * 避免跨域耦合——与 `RepromptFeedback` 同一口径）。
 */
export function scoringAddendum(rubricText: string): string {
  if (!rubricText.trim()) {
    return "";
  }
  return `

另外，按下面的评分量表（rubric）逐维度打分：scores 的键必须用维度 key，每个维度给 1~5 分与一句打分依据。分数与 pass 相互独立——低分但勉强可用仍可 pass=true，每档按锚点描述对号入座。
scores 形状：
{ "scores": { "<维度key>": { "score": 1到5的整数, "note": "打分依据一句话" } } }
【评分量表】
${rubricText}`;
}

export const SCRIPT_REVIEW_SYSTEM = `你是严格的剧本质检评审。用户会给出项目信息（类型 / 基调 / 梗概）与一份完整剧本 Markdown。判断它是否合格：
- 结构：场景齐全、开头-发展-高潮清晰，场景交代可拍；
- 具象：动作 / 画面描述具体可执行，不是空泛套话；
- 一致：贴合项目类型、基调与梗概，不自相矛盾；
- 台词：口语、有信息量、能区分人物；
- 篇幅与节奏：场数 / 篇幅是否匹配项目类型与目标片长，单场是否过长；
- 重复度：段落 / 台词是否出现近重复或语义复述（结合【确定性检查结果】判断，语义重复也要扣分）；
- 可拍性：每场是否有可视觉化的动作描述，不能只有标题或台词。
只输出严格 JSON 对象，不要任何解释或代码围栏：
{ "pass": true 或 false, "issues": ["逐条列出具体缺陷，合格则给空数组"], "suggestion": "不合格时给一句话改进方向（合格可留空）" }
全程使用中文，判断从严但务实：能拍、贴合项目意图即算合格，不因风格偏好判不合格。`;

/** 组装「评审整份剧本」的消息。`sourceText` 是完整剧本 Markdown（调用方裁长）。 */
export function buildScriptReviewMessages(
  sourceText: string,
  ctx: ContentReviewContext,
  rubricText?: string,
  qualitySummary?: string,
): Array<LLMMessage> {
  const qualityBlock =
    qualitySummary !== undefined && qualitySummary.trim() !== ""
      ? `\n【确定性检查结果（评分上限参考，不得给出高于该上限的分数）】\n${qualitySummary.trim()}\n`
      : "";
  const user = `【项目信息】
项目标题：${ctx.title || "未命名"}
类型：${ctx.type || "未指定"}
基调：${ctx.tone || "未指定"}
梗概：${ctx.logline || "无"}
${qualityBlock}
【待评审的剧本】
${sourceText || "（空）"}

请评审这份剧本是否合格。`;
  return [
    {
      role: "system",
      content: SCRIPT_REVIEW_SYSTEM + scoringAddendum(rubricText ?? ""),
    },
    { role: "user", content: user },
  ];
}

export const SCRIPT_REVISION_SYSTEM = `你是剧本打磨助手。用户会给出项目信息、一份**当前剧本** Markdown 与一轮评审意见（逐条缺陷、低分维度及其打分依据、总建议）。请产出一版**定向改进后**的完整剧本：
- 只动评审点名的部分：低分维度与逐条缺陷是必改项，其余结构、场次、台词尽量保留原样；
- 打分依据（note）说的是「为什么低分」，改法要对着它来，不要笼统重写；
- 篇幅 / 重复 / 可拍性缺陷同样必改：压缩篇幅与过长单场、删并重复段落或台词、每场补具体可拍的动作描述；
- 保持剧本 Markdown 格式：「## 场景N · 地点（时间）」场景标题、「Δ 」动作行、「V1 角色名: 台词」台词行；
- 改完的剧本必须仍是完整可拍的成稿，不要输出修改说明。
只输出改写后的剧本 Markdown 正文，不要任何解释、前言或代码围栏。全程使用中文。`;

/**
 * 剧本改写消费的评审意见（与 `ReviewVerdict` 结构兼容；本文件不 import production 域，
 * 避免跨域耦合——与 `RepromptFeedback` 同一口径）。`lowScores` 由调用方从判定里
 * 挑出低分维度（`~/lib/production/review-types` 的 `weakScoreEntries`），按分升序。
 */
export type ScriptRevisionFeedback = {
  issues: Array<string>;
  /** 低分维度：key + 分 + 打分依据；未评分（旧判定）时为空数组。 */
  lowScores: Array<{ key: string; note: string; score: number }>;
  suggestion: string;
};

/** 组装「按评审意见定向改写剧本」的消息。`sourceText` 是完整剧本 Markdown（调用方裁长）。 */
export function buildScriptRevisionMessages(
  sourceText: string,
  feedback: ScriptRevisionFeedback,
  ctx: ContentReviewContext,
): Array<LLMMessage> {
  const defects =
    feedback.issues.length > 0
      ? feedback.issues.map((issue) => `- ${issue}`).join("\n")
      : "（未逐条列出）";
  const lowScores =
    feedback.lowScores.length > 0
      ? feedback.lowScores
          .map((item) => `- ${item.key}：${item.score} 分${item.note ? `（${item.note}）` : ""}`)
          .join("\n")
      : "（本判定未带维度评分）";
  const user = `【项目信息】
项目标题：${ctx.title || "未命名"}
类型：${ctx.type || "未指定"}
基调：${ctx.tone || "未指定"}
梗概：${ctx.logline || "无"}

【当前剧本】
${sourceText || "（空）"}

【评审指出的缺陷】
${defects}
【低分维度】
${lowScores}
【总建议】${feedback.suggestion || "（无）"}

请产出定向改进后的完整剧本。`;
  return [
    { role: "system", content: SCRIPT_REVISION_SYSTEM },
    { role: "user", content: user },
  ];
}
