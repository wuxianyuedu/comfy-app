import { clampInt } from "~/lib/clamp";
import type { Shot } from "~/lib/workshop/types";
import { resolveShotModelPrompt } from "~/lib/workshop/prompt-compiler";
import { motionPromptSuffix } from "~/components/workshop/FinalComposer";

/** 镜头时长(秒) → 视频帧数(WAN 工作流常用 4-6 秒窗口)。 */
export function framesFor(shot: Shot, fps: number): number {
  const seconds = typeof shot.duration === "number" && shot.duration > 0 ? shot.duration : 5;
  return clampInt(seconds * fps, 9, 121);
}

/** 视频提示词 = 按视频方言编译的可见画面信息（去掉画幅/声音/参考/避免）+ 运动强度后缀。 */
export function videoPrompt(shot: Shot): string {
  return [resolveShotModelPrompt({ shot, dialect: "video" }), motionPromptSuffix(shot.motion)]
    .filter(Boolean)
    .join(", ");
}
