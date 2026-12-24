"use client";

/** 分镜提示词 AI 润色（逐镜入口）：写回的 prompt 走 `updateShot` 覆盖口径。 */
import { useItemAction } from "~/components/ui/use-item-action";
import { useItemErrors } from "~/components/ui/use-item-errors";
import { streamChat } from "~/lib/llm/browser";
import { errorMessage } from "~/lib/error-message";
import type { LLMConfigView } from "~/lib/llm/types";
import type { Scene, Shot } from "~/lib/workshop/types";

export function useStoryboardPolish({
  config,
  openSettings,
  scenes,
  shots,
  updateShot,
}: {
  config: LLMConfigView | null;
  openSettings: () => void;
  scenes: Array<Scene>;
  shots: Array<Shot>;
  updateShot: (id: string, patch: Partial<Shot>) => void;
}) {
  /* 「哪一条在润色」收在 `useItemAction`（规范 16 §16.2.4.40）。 */
  const polishAction = useItemAction(shots.map((shot) => shot.id));
  /* 润色错误挂在**那个镜头**上（规范 16 §16.2.4.33）。 */
  const polishErrors = useItemErrors(shots.map((shot) => shot.id));

  function sceneFallback(shot: Shot): string {
    const scene = scenes.find((sc) => sc.id === shot.sceneId);
    return [shot.shotType, scene?.location, scene?.action].filter(Boolean).join(", ");
  }

  async function polishOne(shot: Shot) {
    if (!config) {
      openSettings();
      return;
    }
    await polishAction.run(shot.id, async () => {
      polishErrors.clear(shot.id);
      try {
        const full = await streamChat({
          messages: [
            {
              role: "system",
              content:
                "你是 AI 绘画提示词工程师。用户给出一个分镜镜头的要素清单（构图、场景、角色、风格）。" +
                "请把它改写为一段 60~120 词的英文画面提示词：保留全部要素，补足光影、氛围、镜头语言与画面叙事，" +
                "用逗号分隔的短语，不要解释、不要换行以外的多余文字。只输出提示词本身。",
            },
            {
              role: "user",
              content: shot.prompt || shot.description || sceneFallback(shot),
            },
          ],
          opts: { temperature: 0.7 },
        });
        const polished = full.trim();
        if (!polished) {
          throw new Error("模型未返回提示词");
        }
        updateShot(shot.id, { prompt: polished });
      } catch (error: unknown) {
        /* catch-ignore: 失败原因经 polishErrors 挂到镜头 */
        polishErrors.report(shot.id)("err", errorMessage(error, "提示词润色失败"));
      }
      /* 忙标记由出口的 `finally` 清。 */
    });
  }

  return { polishAction, polishErrors, polishOne };
}
