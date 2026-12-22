// ── 成片合成清单（MCP 本地）──────────────────────────────────────
// 复用界面 FinalComposer 的「合成清单」语义：把分镜按序拼成时间线，写出 JSON
// 清单（data/workshop-compositions/<sessionId>.json）。真正的 MP4 出片已交给
// 应用内成片管线（`src/server/film/workshop-compose.ts` → `composeFilm`），
// 本文件只保留纯 Node 可跑的清单构建，不依赖 server-only。
import { fixed } from "~/lib/number-format";
import { promises as fs } from "node:fs";
import path from "node:path";

import type { Shot } from "~/lib/workshop/types";
import { workshopDataPath } from "./data-root";

const COMPOSE_DIR = workshopDataPath("workshop-compositions");

export type CompositionSegment = {
  clipUrl: string | null;
  dialogue: string;
  durationSec: number;
  imageUrl: string | null;
  motion: string;
  order: number;
  prompt: string;
  scene: string;
  shotId: string;
  shotType: string;
  transition: string;
};

export type CompositionPlan = {
  exportedAt: string;
  project: string;
  segments: Array<CompositionSegment>;
  totalDurationSec: number;
  totalShots: number;
};

/** 由分镜构建有序合成清单（与界面 FinalComposer.exportPlan 对齐）。 */
export function buildCompositionPlan(title: string, shots: Array<Shot>): CompositionPlan {
  const segments: Array<CompositionSegment> = shots.map((shot, i) => ({
    order: i + 1,
    shotId: shot.id,
    scene: shot.sceneHeading,
    shotType: shot.shotType,
    prompt: shot.prompt,
    imageUrl: shot.imageUrl ?? null,
    clipUrl: shot.clipUrl ?? null,
    durationSec: typeof shot.duration === "number" && shot.duration > 0 ? shot.duration : 4,
    motion: shot.motion ?? "medium",
    transition: shot.transition ?? "cut",
    dialogue: shot.dialogue ?? "",
  }));
  const totalDurationSec = segments.reduce((acc, s) => acc + s.durationSec, 0);
  return {
    project: title,
    exportedAt: new Date().toISOString(),
    totalShots: segments.length,
    /* 「按一位小数写数」走 `~/lib/number-format`（规范 16 §16.2.4.54）。 */
    totalDurationSec: Number(fixed(totalDurationSec, 1) ?? "0"),
    segments,
  };
}

export async function writeCompositionPlan(
  sessionId: string,
  plan: CompositionPlan,
): Promise<string> {
  await fs.mkdir(COMPOSE_DIR, { recursive: true });
  const file = path.join(COMPOSE_DIR, `${sessionId}.json`);
  await fs.writeFile(file, JSON.stringify(plan, null, 2), "utf8");
  return file;
}
