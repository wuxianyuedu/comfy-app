import type { RbacAction, RbacResource, RbacRole } from "~/lib/auth/rbac";
import type { AssignmentRow } from "~/server/lib/rbac-enforce";

export type ArtifactAccessReason =
  | "allowed_owner"
  | "allowed_assignment"
  | "unattributed"
  | "forbidden"
  | "cross_series";

export type ArtifactAccessDecision = {
  allowed: boolean;
  projectId: string | null;
  reason: ArtifactAccessReason;
  role: RbacRole | null;
  seriesId: string | null;
};

export type ProjectAccessReason =
  | "allowed_owner"
  | "allowed_assignment"
  | "forbidden"
  | "not_found";

export type ProjectAccessDecision = {
  allowed: boolean;
  exists: boolean;
  ownerUserId: string | null;
  projectId: string;
  reason: ProjectAccessReason;
  role: RbacRole | null;
  seriesId: string | null;
};

export type CandidateKind =
  | "asset"
  | "character"
  | "characterProfile"
  | "episode"
  | "filmProject"
  | "filmShot"
  | "production"
  | "project"
  | "series"
  | "shot"
  | "task";

export type ArtifactCandidate = {
  kind: CandidateKind;
  ownerUserId: string | null;
  projectId: string | null;
  seriesId: string | null;
  sourceId: string;
};

export type ArtifactRef = {
  needles: Array<string>;
};

export type EpisodeRow = {
  coverUrl: string | null;
  delivery: unknown;
  id: string;
  projectId: string | null;
  seasonId: string;
};

export type ArtifactContextData = {
  assets: Array<{ id: string; localPath: string; projectId: string | null; userId: string }>;
  characterProfiles: Array<{
    id: string;
    portraits: unknown;
    portraitUrl: string | null;
    userId: string;
  }>;
  characters: Array<{
    id: string;
    portraits: unknown;
    portraitUrl: string | null;
    seriesId: string;
  }>;
  episodes: Array<EpisodeRow>;
  films: Array<{ finalVideo: string | null; id: string; projectId: string | null; userId: string }>;
  filmShots: Array<{ filmId: string; id: string; videoPath: string | null }>;
  productions: Array<{
    characters: unknown;
    id: string;
    output: unknown;
    progress: unknown;
    scenes: unknown;
    scriptReview: unknown;
    shots: unknown;
    userId: string;
    workflowDefaults: unknown;
  }>;
  projects: Array<{ edges: unknown; id: string; nodes: unknown; userId: string }>;
  seasons: Array<{ id: string; seriesId: string }>;
  seriesList: Array<{ coverUrl: string | null; id: string; userId: string }>;
  shots: Array<{
    anchors: unknown;
    audioUrl: string | null;
    clipUrl: string | null;
    data: unknown;
    id: string;
    imageUrl: string | null;
    previewUrl: string | null;
    projectId: string;
    referenceImages: unknown;
    reworkHistory: unknown;
    segments: unknown;
  }>;
  tasks: Array<{ id: string; projectId: string | null; resultImages: unknown; userId: string }>;
};

export type ArtifactContext = ArtifactContextData & {
  assignments: Array<AssignmentRow> | null;
  episodeByProject: Map<string, string>;
  filmById: Map<string, { projectId: string | null; userId: string }>;
  projectById: Map<string, { id: string; userId: string }>;
  projectSeries: Map<string, string>;
  seasonSeries: Map<string, string>;
  seriesOwner: Map<string, string>;
};

export type StorageAuthorizer = {
  checkArtifact: (
    url: string,
    target?: { projectId?: string | null; seriesId?: string | null },
    action?: RbacAction,
  ) => ArtifactAccessDecision;
  checkProject: (
    projectId: string,
    action?: RbacAction,
    resource?: RbacResource,
  ) => ProjectAccessDecision;
  seriesIdForProject: (projectId: string) => string | null;
};

export type StorageAccessDeniedDecision = ArtifactAccessDecision | ProjectAccessDecision;

/** 调用方统一把存储越权映射为 FORBIDDEN（或 REST 403），并携带拒绝原因。 */
export class StorageAccessDeniedError extends Error {
  readonly decision: StorageAccessDeniedDecision;

  constructor(message: string, decision: StorageAccessDeniedDecision) {
    super(message);
    this.name = "StorageAccessDeniedError";
    this.decision = decision;
  }
}
