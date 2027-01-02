/**
 * FR-TM-03 RBAC 六角色 × 对象 × 动作矩阵（纯函数，唯一口径）。
 *
 * 六角色：导演 / 编剧 / 美术 / 后期 / 制片 / 观察者。
 * 五类对象：项目 / 集（含系列与剧本）/ 镜头（含成片与生成任务）/ 资产 / 设置。
 * 四个动作：看 / 改 / 批 / 删。
 *
 * 本模块只做「角色 × 对象 × 动作」的判决与 tRPC procedure 归类；
 * 对象归属（这一集 / 这个镜头归谁）与角色分配落库在服务端单点
 * `src/server/lib/rbac-enforce.ts`，各路由不得自行散写权限判断。
 */
export const RBAC_ROLES = [
  "director",
  "screenwriter",
  "artist",
  "post",
  "producer",
  "observer",
] as const;
export type RbacRole = (typeof RBAC_ROLES)[number];

export const RBAC_ACTIONS = ["view", "edit", "approve", "delete"] as const;
export type RbacAction = (typeof RBAC_ACTIONS)[number];

export const RBAC_RESOURCES = ["project", "episode", "shot", "asset", "settings"] as const;
export type RbacResource = (typeof RBAC_RESOURCES)[number];

export const RBAC_SCOPE_TYPES = [
  "global",
  "project",
  "series",
  "episode",
  "shot",
  "asset",
  "settings",
] as const;
export type RbacScopeType = (typeof RBAC_SCOPE_TYPES)[number];

/** 单对象上四个动作的许可绑定。 */
export type ActionPermissions = Record<RbacAction, boolean>;
/** 一个角色在五类对象上的许可矩阵行。 */
export type ResourcePermissions = Record<RbacResource, ActionPermissions>;

const FULL: ActionPermissions = { approve: true, delete: true, edit: true, view: true };
const VIEW_ONLY: ActionPermissions = { approve: false, delete: false, edit: false, view: true };
const NONE: ActionPermissions = { approve: false, delete: false, edit: false, view: false };
const EDIT_ONLY: ActionPermissions = { approve: false, delete: false, edit: true, view: true };
const APPROVE_EDIT: ActionPermissions = { approve: true, delete: false, edit: true, view: true };

/**
 * 角色矩阵（v1，FR-TM-03 基线）：
 * - 观察者：所有对象只看，任何写 / 批 / 删都拒。
 * - 编剧：可改「集」（含系列与剧本），不可改镜头与资产，不可批 / 删。
 * - 美术 / 后期：可改镜头与资产，不可改「集」（剧本），不可批 / 删。
 * - 制片：可批项目 / 集 / 镜头 / 资产与设置，可改项目 / 设置，不删设置。
 * - 导演：全对象全动作。
 */
export const RBAC_MATRIX: Record<RbacRole, ResourcePermissions> = {
  director: { asset: FULL, episode: FULL, project: FULL, settings: FULL, shot: FULL },
  screenwriter: {
    asset: VIEW_ONLY,
    episode: EDIT_ONLY,
    project: VIEW_ONLY,
    settings: NONE,
    shot: VIEW_ONLY,
  },
  artist: {
    asset: EDIT_ONLY,
    episode: VIEW_ONLY,
    project: VIEW_ONLY,
    settings: VIEW_ONLY,
    shot: EDIT_ONLY,
  },
  post: {
    asset: EDIT_ONLY,
    episode: VIEW_ONLY,
    project: VIEW_ONLY,
    settings: VIEW_ONLY,
    shot: EDIT_ONLY,
  },
  producer: {
    asset: APPROVE_EDIT,
    episode: APPROVE_EDIT,
    project: FULL,
    settings: APPROVE_EDIT,
    shot: APPROVE_EDIT,
  },
  observer: {
    asset: VIEW_ONLY,
    episode: VIEW_ONLY,
    project: VIEW_ONLY,
    settings: VIEW_ONLY,
    shot: VIEW_ONLY,
  },
};

export function isRbacRole(value: unknown): value is RbacRole {
  return typeof value === "string" && (RBAC_ROLES as ReadonlyArray<string>).includes(value);
}

export function isRbacScopeType(value: unknown): value is RbacScopeType {
  return typeof value === "string" && (RBAC_SCOPE_TYPES as ReadonlyArray<string>).includes(value);
}

/** 角色 × 对象 × 动作的唯一判决函数。 */
export function hasPermission(role: RbacRole, resource: RbacResource, action: RbacAction): boolean {
  return RBAC_MATRIX[role][resource][action];
}

export type ClassifiedProcedure = { action: RbacAction; resource: RbacResource };

const NAMESPACE_RESOURCE: Record<string, RbacResource> = {
  asset: "asset",
  audit: "project",
  changeRequest: "project",
  characterLibrary: "asset",
  codeFilm: "shot",
  film: "shot",
  generate: "shot",
  generationControl: "shot",
  llm: "settings",
  model: "asset",
  project: "project",
  rbac: "settings",
  referenceLoader: "shot",
  reviewPackage: "project",
  run: "shot",
  series: "episode",
  seriesGeneration: "episode",
  setting: "settings",
  share: "shot",
  sidebar: "project",
  skill: "asset",
  task: "shot",
  workflow: "asset",
  workflowModel: "asset",
  workshop: "shot",
};

const DELETE_NAME = /(?:^|[A-Z])(?:delete|remove|clear|purge|reset|revoke|destroy)(?:$|[A-Z])/;
const APPROVE_NAME =
  /(?:^|[A-Z])(?:approve|reject|verdict|rating|review|autoselect|import|publish|restore)(?:$|[A-Z])|^(?:setHuman|setScriptHuman)Ver/i;
const CREATIVE_RESOURCE_NAME = /script/i;
const ASSET_RESOURCE_NAME = /(?:asset|character|model|workflow|skill)/i;
const SETTINGS_RESOURCE_NAME = /(?:setting|llm|config|provider)/i;
const SHOT_RESOURCE_NAME =
  /(?:shot|film|render|compose|generate|regenerate|autoselect|cue|start|pause|resume|cancel|task)/i;
const EPISODE_RESOURCE_NAME = /(?:episode|season|series)/i;
const PROJECT_RESOURCE_NAME = /project/i;

function resourceFromCreateInput(input?: Record<string, unknown>): RbacResource {
  if (!input) {
    return "project";
  }
  if (typeof input["objectType"] === "string" && typeof input["objectId"] === "string") {
    return input["objectType"] === "review_package" ? "project" : "shot";
  }
  if ("script" in input || "type" in input) {
    return "shot";
  }
  if ("nodes" in input || "edges" in input) {
    return "project";
  }
  if ("mediaType" in input || "localPath" in input) {
    return "asset";
  }
  return "episode";
}

function isShareLikeCall(
  namespace: string,
  procedure: string,
  input?: Record<string, unknown>,
): boolean {
  if (namespace === "share") {
    return true;
  }
  if (namespace !== "") {
    return false;
  }
  if (procedure === "revoke") {
    return true;
  }
  return (
    procedure === "create" &&
    typeof input?.["objectType"] === "string" &&
    typeof input["objectId"] === "string"
  );
}

function resourceFromBareProcedure(
  lower: string,
  input?: Record<string, unknown>,
): RbacResource | null {
  // 路由级 caller（createCallerFactory(seriesRouter)）的 path 不带命名空间；
  // 用 procedure 名与建类入参兜底，避免把镜头 / 剧本写错归到项目对象。
  if (lower === "create" || lower === "add" || lower === "new") {
    return resourceFromCreateInput(input);
  }
  if (SHOT_RESOURCE_NAME.test(lower)) {
    return "shot";
  }
  if (EPISODE_RESOURCE_NAME.test(lower)) {
    return "episode";
  }
  if (PROJECT_RESOURCE_NAME.test(lower)) {
    return "project";
  }
  return null;
}

function resourceOf(
  namespace: string,
  procedure: string,
  input?: Record<string, unknown>,
): RbacResource {
  const lower = procedure.toLowerCase();
  if (CREATIVE_RESOURCE_NAME.test(lower)) {
    return "episode";
  }
  if (ASSET_RESOURCE_NAME.test(lower)) {
    return "asset";
  }
  if (SETTINGS_RESOURCE_NAME.test(lower)) {
    return "settings";
  }
  if (isShareLikeCall(namespace, procedure, input)) {
    return input?.["objectType"] === "review_package" ? "project" : "shot";
  }
  if (namespace === "") {
    const bare = resourceFromBareProcedure(lower, input);
    if (bare !== null) {
      return bare;
    }
  }
  return NAMESPACE_RESOURCE[namespace] ?? "project";
}

function mutationAction(namespace: string, procedure: string): RbacAction {
  if (namespace === "rbac") {
    return "approve";
  }
  if ((namespace === "share" || namespace === "") && procedure.toLowerCase() === "revoke") {
    return "edit";
  }
  if (DELETE_NAME.test(procedure)) {
    return "delete";
  }
  if (APPROVE_NAME.test(procedure)) {
    return "approve";
  }
  return "edit";
}

/**
 * 把 tRPC procedure 路径归类成「对象 × 动作」：
 * query 一律是「看」；mutation 按操作名分「删 / 批 / 改」，`rbac.*` 写操作归「批（管理）」。
 * 剧本相关 procedure 归「集」对象，确保美术 / 后期不能改剧本、编剧能改不能改镜头。
 */
export function classifyProcedure(
  path: string,
  type: string,
  input?: Record<string, unknown>,
): ClassifiedProcedure {
  const dot = path.indexOf(".");
  const namespace = dot === -1 ? "" : path.slice(0, dot);
  const procedure = dot === -1 ? path : path.slice(dot + 1);
  const resource = resourceOf(namespace, procedure, input);
  if (type !== "mutation") {
    return { action: "view", resource };
  }
  return { action: mutationAction(namespace, procedure), resource };
}

/** 判断某个角色是否拥有对象级授权（写角色 / 撤角色的入口）。 */
export function canManageRoles(role: RbacRole): boolean {
  return hasPermission(role, "settings", "approve");
}
