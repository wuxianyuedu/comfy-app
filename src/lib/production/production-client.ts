// 统一生产模型的前端读写客户端（Phase 3b-2 写 / 3c-1 读）。
// 工坊自动保存时把「一份生产数据」写穿到 production 表；画布读取并物化为节点。
// 放 src/lib/<domain>-client 层，视图/组件不经手 fetch（对齐 UI/逻辑分离守卫）。
//
// 与 draft-sync-client 同款：静默失败，localStorage 仍是即时缓存，下次再补推。
import { withQuery } from "~/lib/query-string";
import { isRecord } from "~/lib/is-record";
import { normalizeFilmOutputSpec, type FilmOutputSpec } from "~/lib/film/film-output";
import { normalizeProductionProgress, type ProductionProgress } from "~/lib/production/progress";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";

/** 一次生产数据写入的载荷（字段与 production 表列一一对应）。 */
export type ProductionPayload = {
  characters: Array<unknown>;
  logline: string;
  /** 项目级成片规格（比例 / 清晰度 / 输出帧率）。 */
  output?: FilmOutputSpec;
  /** 完成状态单一来源（Phase 4 / 设计 §7）：阶段游标 + rendered。 */
  progress: ProductionProgress;
  scenes: Array<unknown>;
  scriptMarkdown: string;
  shots: Array<unknown>;
  title: string;
  tone: string;
  type: string;
};

/** 一次写入里**实际要落的字段**（ISSUE #5147）：全量载荷的子集。
 *
 *  自动保存写的是「用户改了什么」而不是整份草稿 —— 详见
 *  `~/lib/production/payload` 的 `narrowProductionWrite`。缺键 = 这一列不动。 */
export type ProductionWrite = Partial<ProductionPayload>;

/**
 * `PUT /api/production` 的结论（ISSUE #5147）。
 *
 * - `written`：服务端已按这份载荷落库（窄写入时只落了其中改过的几列）；
 * - `stale`：服务端发现库里已被别人改写（或窄写入撞上更新的行）⇒ 这次**没有整片
 *   覆盖**，调用方据此提示「服务端内容已更新」；
 * - `failed`：网络 / 服务不可用，什么都没落（下次自动保存再补推）。
 *
 * 此前这个函数回 `void`、把三种结局压成同一种静默 —— 而 #5147 的现场正是
 * 「覆盖发生了，界面却以为保存成功」。冲突必须能被调用方看见。
 */
export type ProductionPushResult = "written" | "stale" | "failed";

/** 读回的生产数据（与写入载荷同形，外加服务端版本戳）。 */
export type ProductionData = ProductionPayload & {
  /** 服务端这一行的版本时刻（ISO 串，`production.updatedAt` 原值，#5221 / #5147）。
   *  自动保存把它当 `ifUpdatedAt` 带回去，服务端据此做乐观并发（CAS）。 */
  updatedAt?: string | undefined;
};

/** 服务端时间戳 → ISO 串：`undefined` / 非法值不参与 CAS。 */
function toIsoTimestamp(raw: unknown): string | undefined {
  if (typeof raw === "string" && raw !== "") {
    return raw;
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString();
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return new Date(raw).toISOString();
  }
  return undefined;
}

/**
 * 服务端 production 行的宽松读法：必填字段缺省 / 类型不符按默认兜底，其余键原样保留
 * （画布还会读 `scriptReview` / `run` 等不在载荷类型里的列）。不抛。
 */
function normalizeProductionData(raw: Record<string, unknown>): ProductionData {
  return {
    ...raw,
    characters: Array.isArray(raw["characters"]) ? raw["characters"] : [],
    logline: typeof raw["logline"] === "string" ? raw["logline"] : "",
    output: normalizeFilmOutputSpec(raw["output"]),
    progress: normalizeProductionProgress(raw["progress"]),
    scenes: Array.isArray(raw["scenes"]) ? raw["scenes"] : [],
    scriptMarkdown: typeof raw["scriptMarkdown"] === "string" ? raw["scriptMarkdown"] : "",
    shots: Array.isArray(raw["shots"]) ? raw["shots"] : [],
    title: typeof raw["title"] === "string" ? raw["title"] : "",
    tone: typeof raw["tone"] === "string" ? raw["tone"] : "",
    type: typeof raw["type"] === "string" ? raw["type"] : "",
    updatedAt: toIsoTimestamp(raw["updatedAt"]),
  };
}

/**
 * 把某项目的生产数据写穿到服务端 production 表（按 proj_* upsert）。
 *
 * `payload` 收成 `ProductionWrite`（全量载荷也满足它）：自动保存只发「用户改过的
 * 字段」（ISSUE #5147），**没带的键 = 那一列不动**（服务端按同一口径窄写）。
 *
 * `opts.expectedUpdatedAt` 走乐观并发（#5221）：服务端发现已被别的检出改写会回
 * `stale:true`，此时调 `onStale`（调用方给出可行动提示），不静默覆盖他人改动。
 * 判断也回给调用方（#5147）：`written` / `stale` / `failed` 三态各有处置。
 */
export async function pushProduction(
  projectId: string,
  payload: ProductionWrite,
  opts: { expectedUpdatedAt?: string | undefined; onStale?: () => void } = {},
): Promise<ProductionPushResult> {
  if (!projectId) {
    return "failed";
  }
  try {
    const res = await fetchWithTimeout("/api/production", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project: projectId,
        production: payload,
        ...(opts.expectedUpdatedAt === undefined ? {} : { ifUpdatedAt: opts.expectedUpdatedAt }),
      }),
    });
    if (!res.ok) {
      return "failed";
    }
    const body: unknown = await res.json().catch(() => null);
    /* `stale` 是服务端的一句读数（「库已被别人改过，整片写我没做」），
     * HTTP 仍是 200 —— 与草稿镜像 ifNewer 同形状（#4023）。 */
    const stale = isRecord(body) && body["stale"] === true;
    if (stale) {
      opts.onStale?.();
      return "stale";
    }
    return "written";
  } catch {
    /* 网络/服务不可用时静默降级：localStorage 仍是即时缓存 */
    return "failed";
  }
}

/** 读一份 production 的结论：`ok` 区分「没有这一行」与「没读到」。 */
export type ProductionReadOutcome = { ok: false } | { ok: true; production: ProductionData | null };

/**
 * 拉取某项目的生产数据，并把「请求失败」与「没有这一行」分开报（#5947）。
 *
 * `fetchProduction` 把两者都塌成 null，主页据此会把「没读到」画成「项目还没开始」。
 * 需要给错误出口的调用方用这一份：`ok: false` 表示网络 / 服务不可用或响应不可读；
 * `ok: true, production: null` 表示服务端明确没有这个项目的 production 行。
 */
export async function fetchProductionOutcome(projectId: string): Promise<ProductionReadOutcome> {
  if (!projectId) {
    return { ok: true, production: null };
  }
  try {
    const res = await fetchWithTimeout(withQuery("/api/production", { project: projectId }));
    if (!res.ok) {
      return { ok: false };
    }
    const data: unknown = await res.json();
    if (isRecord(data) && data["exists"] === true && isRecord(data["production"])) {
      return { ok: true, production: normalizeProductionData(data["production"]) };
    }
    return { ok: true, production: null };
  } catch {
    return { ok: false };
  }
}

/** 拉取某项目的生产数据；无该行 / 请求失败 → null。需要区分失败时用 `fetchProductionOutcome`。 */
export async function fetchProduction(projectId: string): Promise<ProductionData | null> {
  const outcome = await fetchProductionOutcome(projectId);
  return outcome.ok ? outcome.production : null;
}

/** 读某项目的完成状态（阶段游标 + rendered）。工坊与画布共读这一份（Phase 4 / §7）。
 *  无该行 / 请求失败 → null；服务端 progress 是任意 JSON，经 normalize 宽容成合法形状。 */
export async function fetchProductionProgress(
  projectId: string,
): Promise<ProductionProgress | null> {
  const prod = await fetchProduction(projectId);
  if (!prod) {
    return null;
  }
  return normalizeProductionProgress(prod.progress);
}
