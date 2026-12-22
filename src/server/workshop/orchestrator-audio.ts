/**
 * 工坊编排器的音频写回：把 TTS / 上传音频的产物地址与镜头声音绑定
 * 写进会话态，沿用会话级写互斥与变更基线，避免与并发改动互相覆盖。
 */
import * as repo from "./repository";
import { load, sessionMutationMutex } from "./orchestrator-core";
import type { Shot } from "~/lib/workshop/types";
import type { VoiceBinding } from "~/server/film/voice-track";

export type SetShotAudioPatch = {
  audioUrl?: string;
  clearAudio?: boolean;
  language?: string;
  shotId: string;
  speed?: number;
  text?: string;
  voiceId?: string;
};

function applyVoicePatch(shot: Shot, patch: SetShotAudioPatch): void {
  if (patch.voiceId === undefined && patch.speed === undefined && patch.language === undefined) {
    return;
  }
  const current: VoiceBinding = shot.voice ?? {};
  const next: VoiceBinding = { ...current };
  if (patch.voiceId !== undefined && patch.voiceId !== "") {
    next.timbre = patch.voiceId;
  }
  if (patch.speed !== undefined && Number.isFinite(patch.speed) && patch.speed > 0) {
    next.speed = patch.speed;
  }
  if (patch.language !== undefined && patch.language !== "") {
    next.language = patch.language;
  }
  shot.voice = next;
}

function applyAudioUrlPatch(shot: Shot, patch: SetShotAudioPatch): void {
  if (patch.clearAudio === true) {
    delete shot.audioUrl;
    return;
  }
  if (patch.audioUrl !== undefined) {
    shot.audioUrl = patch.audioUrl;
  }
}

export async function setShotAudio(sessionId: string, patch: SetShotAudioPatch): Promise<Shot> {
  return sessionMutationMutex.run(sessionId, async () => {
    const { state, baseline } = await load(sessionId);
    const shot = state.shots.find((candidate) => candidate.id === patch.shotId);
    if (!shot) {
      throw new Error(`镜头不存在：${patch.shotId}`);
    }
    if (patch.text !== undefined) {
      shot.dialogue = patch.text;
    }
    applyVoicePatch(shot, patch);
    applyAudioUrlPatch(shot, patch);
    await repo.updateState(sessionId, state, baseline);
    return shot;
  });
}
