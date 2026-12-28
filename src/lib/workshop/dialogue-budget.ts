/**
 * 台词语速预算（ISSUE #5305，借鉴 liblibTv《视频创作工艺手册》1.5 / 4.3）：
 * 中文自然语速 4–5 字/秒、激烈上限 6 字/秒；英文 2.5–3 词/秒。
 * 纯函数：只吃台词与时长，吐可读问题清单，不阻断生成；形状不对的镜头跳过不猜。
 */
import { fixed } from "~/lib/number-format";

/** 一位小数展示（`fixed` 是唯一出口）；输入已判有限，null 分支只作兜底。 */
function oneDecimal(value: number): string {
  return fixed(value, 1) ?? "0";
}

/** 中文自然语速上限（字/秒），超过即临界温和提示。 */
const CJK_COMFORT_MAX = 5;
/** 中文激烈上限（字/秒），超过即可行动问题。 */
const CJK_HARD_MAX = 6;
/** 英文自然语速上限（词/秒）。 */
const EN_COMFORT_MAX = 3;
/** 英文激烈上限（词/秒）。 */
const EN_HARD_MAX = 3.5;

const CJK_CHAR = /[\u3400-\u9fff]/gu;
const EN_WORD = /[a-z]+(?:['’-][a-z]+)*/giu;

export type DialogueBudgetInput = {
  /** 台词原文（中英可混排）；空串 / 缺字段 = 没有台词可核。 */
  dialogue?: string | undefined;
  /** 镜头时长（秒）；非正数 = 形状不对，跳过。 */
  duration?: number | undefined;
};

/** 计数结果：中文按字、英文按词；两者可同时非零（中英混排）。 */
export function countSpokenUnits(text: string): { cjk: number; english: number } {
  return {
    cjk: text.match(CJK_CHAR)?.length ?? 0,
    english: text.match(EN_WORD)?.length ?? 0,
  };
}

/**
 * 单镜语速预算：返回 0/1/2 条可读问题（超载优先，临界次之），不抛、不阻断。
 * 中文与英文分别核算；两种语速都在自然区间内则无声。
 */
export function dialogueBudgetIssues(shot: DialogueBudgetInput): Array<string> {
  if (typeof shot.duration !== "number" || !Number.isFinite(shot.duration) || shot.duration <= 0) {
    return [];
  }
  if (typeof shot.dialogue !== "string" || shot.dialogue.trim() === "") {
    return [];
  }
  const { cjk, english } = countSpokenUnits(shot.dialogue);
  const issues: Array<string> = [];
  const cjkRate = cjk / shot.duration;
  const enRate = english / shot.duration;
  if (cjkRate > CJK_HARD_MAX) {
    issues.push(
      `台词语速 ${oneDecimal(cjkRate)} 字/秒超过 6 字/秒上限（${cjk} 字 / ${shot.duration}s）：应拆分镜，不要压小时长`,
    );
  } else if (cjkRate > CJK_COMFORT_MAX) {
    issues.push(
      `台词语速 ${oneDecimal(cjkRate)} 字/秒高于自然的 4–5 字/秒（${cjk} 字 / ${shot.duration}s）：请确认表演节奏`,
    );
  }
  if (enRate > EN_HARD_MAX) {
    issues.push(
      `英文台词语速 ${oneDecimal(enRate)} 词/秒超过 3.5 词/秒上限（${english} 词 / ${shot.duration}s）：应拆分镜`,
    );
  } else if (enRate > EN_COMFORT_MAX) {
    issues.push(
      `英文台词语速 ${oneDecimal(enRate)} 词/秒高于自然的 2.5–3 词/秒（${english} 词 / ${shot.duration}s）：请确认表演节奏`,
    );
  }
  return issues;
}
