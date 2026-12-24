import { clampInt } from "~/lib/clamp";
import type { Shot } from "~/lib/workshop/types";
import { shotNumber } from "~/lib/workshop/shot-label";
import type { WorkshopSessionState } from "~/server/workshop/types";

export const SESSION_INCLUDES = ["script", "characters", "scenes", "shots"] as const;
export type SessionInclude = (typeof SESSION_INCLUDES)[number];

export type ShotDetailMode = "summary" | "full";

export const DEFAULT_SHOT_LIMIT = 50;
export const MAX_SHOT_LIMIT = 200;

export type ProjectSessionOptions = {
  include: ReadonlyArray<SessionInclude>;
  shotDetail: ShotDetailMode;
  shotLimit: number;
  shotOffset: number;
};

export type ShotSummary = {
  approved: boolean;
  clipStatus: string | null;
  hasClip: boolean;
  hasImage: boolean;
  id: string;
  index: number;
  reviewVerdict: string;
  status: string;
};

export type ProjectedWorkshopSession = {
  characters?: WorkshopSessionState["characters"];
  counts: {
    characters: number;
    scenes: number;
    scriptLength: number;
    shots: number;
  };
  hasMore?: boolean;
  idea: string;
  meta: {
    logline: string;
    scriptLength: number;
    scriptMarkdown?: string;
    title: string;
    tone: string;
    type: string;
  };
  projectId: string | null;
  scenes?: WorkshopSessionState["scenes"];
  shotDetail?: ShotDetailMode;
  shotLimit?: number;
  shotOffset?: number;
  shots?: Array<ShotSummary | Shot>;
  shotTotal?: number;
  stage: string;
};

function summarizeShot(shot: Shot, fallbackIndex: number): ShotSummary {
  return {
    id: shot.id,
    index: Number.isFinite(shot.index) ? shotNumber(shot.index) : fallbackIndex,
    status: typeof shot.status === "string" ? shot.status : "pending",
    hasImage: typeof shot.imageUrl === "string" && shot.imageUrl.trim() !== "",
    hasClip: typeof shot.clipUrl === "string" && shot.clipUrl.trim() !== "",
    clipStatus: typeof shot.clipStatus === "string" ? shot.clipStatus : null,
    reviewVerdict: typeof shot.review?.verdict === "string" ? shot.review.verdict : "pending",
    approved: shot.approved ?? false,
  };
}

function normalizeOptions(options: ProjectSessionOptions): {
  include: Set<SessionInclude>;
  limit: number;
  offset: number;
} {
  return {
    include: new Set(options.include),
    limit: clampInt(options.shotLimit, 1, MAX_SHOT_LIMIT, { mode: "trunc" }),
    offset: Math.max(Math.trunc(options.shotOffset), 0),
  };
}

function projectMeta(
  rawMeta: WorkshopSessionState["meta"] | undefined,
  includeScript: boolean,
): ProjectedWorkshopSession["meta"] {
  const scriptMarkdown =
    rawMeta !== undefined && typeof rawMeta.scriptMarkdown === "string"
      ? rawMeta.scriptMarkdown
      : "";
  return {
    title: typeof rawMeta?.title === "string" ? rawMeta.title : "",
    type: typeof rawMeta?.type === "string" ? rawMeta.type : "",
    tone: typeof rawMeta?.tone === "string" ? rawMeta.tone : "",
    logline: typeof rawMeta?.logline === "string" ? rawMeta.logline : "",
    scriptLength: scriptMarkdown.length,
    ...(includeScript ? { scriptMarkdown } : {}),
  };
}

function projectShots(
  projected: ProjectedWorkshopSession,
  shots: Array<Shot>,
  options: ProjectSessionOptions,
  offset: number,
  limit: number,
): void {
  const page = shots.slice(offset, offset + limit);
  projected.shots =
    options.shotDetail === "full"
      ? page.map((shot) => ({
          ...shot,
          ...(Number.isFinite(shot.index) ? { index: shotNumber(shot.index) } : {}),
        }))
      : page.map((shot, pageIndex) => summarizeShot(shot, offset + pageIndex));
  projected.shotTotal = shots.length;
  projected.shotOffset = offset;
  projected.shotLimit = limit;
  projected.hasMore = offset + page.length < shots.length;
  projected.shotDetail = options.shotDetail;
}

/** 把完整会话状态投影成按需返回的视图：默认只给镜头摘要，剧本/角色/场景按 include 取。 */
export function projectWorkshopSession(
  state: Partial<WorkshopSessionState>,
  options: ProjectSessionOptions,
): ProjectedWorkshopSession {
  const { include, limit, offset } = normalizeOptions(options);
  const shots = Array.isArray(state.shots) ? state.shots : [];
  const characters = Array.isArray(state.characters) ? state.characters : [];
  const scenes = Array.isArray(state.scenes) ? state.scenes : [];
  const meta = projectMeta(state.meta, include.has("script"));
  const projected: ProjectedWorkshopSession = {
    idea: typeof state.idea === "string" ? state.idea : "",
    stage: typeof state.stage === "string" ? state.stage : "",
    projectId: state.projectId ?? null,
    meta,
    counts: {
      characters: characters.length,
      scenes: scenes.length,
      shots: shots.length,
      scriptLength: meta.scriptLength,
    },
  };
  if (include.has("characters")) {
    projected.characters = characters;
  }
  if (include.has("scenes")) {
    projected.scenes = scenes;
  }
  if (include.has("shots")) {
    projectShots(projected, shots, options, offset, limit);
  }
  return projected;
}
