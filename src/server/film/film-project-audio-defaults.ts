/** 项目建片时的音频默认：TTS 工作流取「入参 → 项目默认」，BGM 未指定时默认程序化配乐。 */
import { DEFAULT_BGM_PRESET_REF, normalizeBgmSettings } from "~/lib/film/bgm-library";
import { normalizeProjectWorkflowDefaults } from "~/lib/production/workflow-defaults";

export function resolveTtsWorkflowId(
  inputTts: string | null | undefined,
  defaultsRaw: unknown,
): string | null {
  const explicit = typeof inputTts === "string" ? inputTts.trim() : "";
  if (explicit !== "") {
    return explicit;
  }
  const fromProject = normalizeProjectWorkflowDefaults(defaultsRaw).ttsWorkflowId;
  return fromProject === "" ? null : fromProject;
}

export function resolveLipSync(
  inputLipSync: string | null | undefined,
  defaultsRaw: unknown,
): string | null {
  const explicit = typeof inputLipSync === "string" ? inputLipSync.trim() : "";
  if (explicit !== "") {
    return explicit;
  }
  const fromProject = normalizeProjectWorkflowDefaults(defaultsRaw).lipSyncWorkflowId;
  return fromProject === "" ? null : fromProject;
}

export function resolveBgm(input: {
  bgmFadeIn?: number | undefined;
  bgmFadeOut?: number | undefined;
  bgmLoop?: boolean | undefined;
  bgmName?: string | null | undefined;
  bgmVolume?: number | undefined;
}) {
  const settings = normalizeBgmSettings({
    volume: input.bgmVolume,
    fadeInSec: input.bgmFadeIn,
    fadeOutSec: input.bgmFadeOut,
    loop: input.bgmLoop,
  });
  return {
    bgmName: input.bgmName === undefined ? DEFAULT_BGM_PRESET_REF : input.bgmName,
    bgmVolume: settings.volume,
    bgmFadeIn: settings.fadeInSec,
    bgmFadeOut: settings.fadeOutSec,
    bgmLoop: settings.loop,
  };
}
