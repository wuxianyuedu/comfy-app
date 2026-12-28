// 角色资产（定妆照 / 三视图）视觉评审提示词（从 prompts.ts 拆出，守住文件长度）。
import type { LLMContentPart, LLMMessage } from "./types";
import { scoringAddendum } from "./prompts";

export const CHARACTER_PORTRAIT_REVIEW_SYSTEM = `你是严格的 AI 角色定妆照质检评审（多模态）。用户会给出角色卡设定与一张定妆照，请**只看图**判断：
- 定妆照是否与角色卡描述一致（年龄性别、外貌、服装、气质）；
- 画面是否只有该角色一人（无多余人物或分身）；
- 是否为适合作为定妆参考的全身 / 立绘构图（人物完整、比例正常、无出框截断）；
- 画面是否干净，无文字水印、明显崩坏或肢体畸形。
只输出严格 JSON 对象，不要任何解释或代码围栏：
{ "pass": true 或 false, "issues": ["逐条列出具体缺陷，合格则给空数组"], "suggestion": "不合格时给一句话改进方向（合格可留空）" }
全程使用中文，具体维度与硬性判据以评分量表为准。`;

export const CHARACTER_THREE_VIEW_REVIEW_SYSTEM = `你是严格的 AI 角色三视图质检评审（多模态）。用户会给出角色卡设定、一张三视图与定妆照参照，请**只看图**判断：
- 正 / 侧 / 背三视图的比例（头身比、肩宽、腿长）是否彼此一致；
- 发型、发色、刘海与发饰是否与定妆照及彼此一致；
- 服装款式、纹样、配饰是否与定妆照及彼此一致；
- 服装、发色、瞳色与配饰颜色是否一致，画面有无文字水印或崩坏。
只输出严格 JSON 对象，不要任何解释或代码围栏：
{ "pass": true 或 false, "issues": ["逐条列出具体缺陷，合格则给空数组"], "suggestion": "不合格时给一句话改进方向（合格可留空）" }
全程使用中文，具体维度与硬性判据以评分量表为准。`;

export type CharacterAssetReviewInput = {
  /** portrait = 定妆照；threeView = 三视图（同时附定妆照参照）。 */
  assetKind: "portrait" | "threeView";
  characterName: string;
  /** 待评审图片地址。 */
  imageUrl: string;
  /** 三视图评审时的定妆照参照地址；其它情况可空。 */
  portraitUrl?: string | undefined;
  /** 角色卡描述文本（外貌 / 服装 / 性格等）。 */
  profileText: string;
};

/** 组装角色资产（定妆照 / 三视图）视觉评审消息：system + 角色卡文本 + 资产图（三视图另附定妆照）。 */
export function buildCharacterAssetReviewMessages(
  input: CharacterAssetReviewInput,
  rubricText?: string,
): Array<LLMMessage> {
  const isPortrait = input.assetKind === "portrait";
  const context = `【角色卡】
角色名：${input.characterName || "未命名"}
设定：${input.profileText || "（无）"}

请评审这张${isPortrait ? "定妆照" : "三视图"}是否合格${isPortrait ? "（重点看：与角色卡一致、单人、全身立绘构图、无水印崩坏）" : "（重点看：三视图比例、发型、服装、颜色与定妆照是否一致）"}。`;
  const imageParts: Array<LLMContentPart> = [
    { type: "image_url", image_url: { url: input.imageUrl } },
    ...(isPortrait
      ? []
      : [input.portraitUrl]
          .filter((url): url is string => typeof url === "string" && url.trim() !== "")
          .map((url) => ({
            /* SAFETY: 类型断言已复核 */
            type: "image_url" as const,
            image_url: { url },
          }))),
  ];
  return [
    {
      role: "system",
      content:
        (isPortrait ? CHARACTER_PORTRAIT_REVIEW_SYSTEM : CHARACTER_THREE_VIEW_REVIEW_SYSTEM) +
        scoringAddendum(rubricText ?? ""),
    },
    {
      role: "user",
      content: [{ type: "text", text: context }, ...imageParts],
    },
  ];
}
