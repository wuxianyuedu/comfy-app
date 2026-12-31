/**
 * tests/harness/test-db-seed.ts — 测试库 seed 工厂与原始配置插入。
 *
 * 从旧 `tests/helpers/test-db.ts` 的数据面迁入 harness；对外由 `test-db.ts` 与 `tests/harness/index.ts` 转出。
 */
import { encryptLlmKey } from "~/lib/llm/secrets";
import { getRow, insertInto } from "./test-db-state";
import type { Row, TestDb } from "./test-db-schema";

// ────────────────────────────── seeding ──────────────────────────────

let seedSeq = 0;

/** seed 期密钥加密复用 `repository-user.ts` 同一个 `encryptLlmKey`，避免密文形态漂移。 */
function encryptSeedLlmKey(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined || plain === "") {
    return null;
  }
  return encryptLlmKey(plain);
}

/**
 * 直接往 `llmConfig` 插一行指定 id 的配置（不合规形态夹具）：复现历史 / 迁移留下的非 `singleton`
 * 行，走仓储造不出来。 */
export function insertRawLlmConfigRow(id: string, over: { extraModels?: unknown } = {}): void {
  insertInto("llmConfig", {
    id,
    provider: "local",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "",
    extraModels: over.extraModels === undefined ? null : JSON.stringify(over.extraModels),
    apiKey: null,
    temperature: 0.7,
    temperatureByTask: null,
    maxTokens: 2048,
    updatedAt: new Date().toISOString(),
  });
}

export function seedUser(
  _tdb: TestDb,
  input: { email: string; id: string; name?: string | null },
): Row {
  const now = new Date().toISOString();
  insertInto("user", {
    id: input.id,
    email: input.email,
    name: input.name ?? null,
    createdAt: now,
    updatedAt: now,
  });
  return getRow("user", input.id);
}

export type SeedWorkflowTemplateInput = {
  createdAt?: Date;
  defaultMode?: string | null;
  /** 是否启用，缺省 true。传 false 造「已停用」行。 */
  enabled?: boolean;
  id?: string;
  modelTags?: Array<{ id: string; name: string; userId: string }>;
  modes?: string | null;
  name?: string;
  origin?: "official" | "cloud";
  paramMap?: unknown;
  positions?: unknown;
  rawJson?: unknown;
  sourceChecksum?: string | null;
  sourceMtime?: number | null;
  sourcePath?: string | null;
  taskType?: string;
  userId: string;
  workflowIO?: unknown;
};

export function seedWorkflowTemplate(_tdb: TestDb, input: SeedWorkflowTemplateInput): Row {
  const id = input.id ?? `seed-wt-${++seedSeq}`;
  const now = new Date().toISOString();
  insertInto("workflowTemplate", {
    id,
    userId: input.userId,
    /* 缺省名带独立自增：wt_user_name_uniq 下同一用户不能再种两行同名
     * 模板，而过滤类用例常常一次种多条；显式传 name 的调用方自己负责唯一。 */
    name: input.name ?? `seeded workflow ${++seedSeq}`,
    taskType: input.taskType ?? "T2I",
    /* 默认给一份最小的 RAW 原件 —— 库里的每一行通常都有可执行内容；
     * 传 `rawJson: null` 可显式造「没有可执行内容」的行。 */
    rawJson:
      input.rawJson === undefined ? { nodes: [{ id: "1", type: "KSampler" }] } : input.rawJson,
    paramMap: input.paramMap ?? null,
    positions: input.positions ?? null,
    workflowIO: input.workflowIO ?? null,
    modes: input.modes ?? "[]",
    defaultMode: input.defaultMode ?? null,
    origin: input.origin ?? "cloud",
    enabled: input.enabled ?? true,
    sourcePath: input.sourcePath ?? null,
    sourceChecksum: input.sourceChecksum ?? null,
    sourceMtime: input.sourceMtime ?? null,
    // schema.ts 的 workflowTemplate 没有 updatedAt 列（此前 seed 多写导致
    // insertInto 报 no column named updatedAt，14 个用例全红）
    createdAt: input.createdAt ?? new Date(),
  });
  if (input.modelTags !== undefined && input.modelTags.length > 0) {
    for (const tag of input.modelTags) {
      insertInto("workflowModelTag", {
        id: tag.id,
        userId: tag.userId,
        name: tag.name,
        createdAt: now,
      });
      insertInto("workflowModelTag_workflowTemplate", {
        workflowModelTag: tag.id,
        workflowTemplate: id,
      });
    }
  }
  return getRow("workflowTemplate", id);
}

export type SeedTaskInput = {
  claimedAt?: Date | null;
  createdAt?: Date;
  error?: string | null;
  /** 提交时刻的 RAW 执行载荷（task.retry 用例要区分「有载荷可原样重跑」与
   *  「execPayload 为空的历史遗留行」两态）。 */
  execPayload?: unknown;
  finishedAt?: Date | null;
  id?: string;
  images?: Array<Row>;
  negativePrompt?: string | null;
  params?: unknown;
  /** 来源任务（重绘 / 放大的追溯用例用）。 */
  parentId?: string | null;
  progress?: number;
  projectId?: string | null;
  prompt?: string;
  referenceImages?: unknown;
  shotId?: string | null;
  /** 队列顺序（领取与列表排序的判据；缺省 0 = 先入先出）。 */
  sortOrder?: number;
  status?: string;
  type?: string;
  userId: string;
  workflowName?: string;
  workflowSnapshot?: unknown;
};

export function seedTask(_tdb: TestDb, input: SeedTaskInput): Row {
  const id = input.id ?? `seed-task-${++seedSeq}`;
  insertInto("task", {
    id,
    userId: input.userId,
    type: input.type ?? "TXT2IMG",
    status: input.status ?? "SUCCEEDED",
    prompt: input.prompt ?? "",
    negativePrompt: input.negativePrompt ?? null,
    params: input.params ?? {},
    workflowName: input.workflowName ?? "seeded-workflow",
    projectId: input.projectId ?? null,
    shotId: input.shotId ?? null,
    workflowSnapshot: input.workflowSnapshot ?? null,
    referenceImages: input.referenceImages ?? null,
    parentId: input.parentId ?? null,
    execPayload: input.execPayload ?? null,
    sortOrder: input.sortOrder ?? 0,
    progress: input.progress ?? 0,
    error: input.error ?? null,
    createdAt: input.createdAt ?? new Date(),
    claimedAt: input.claimedAt ?? null,
    finishedAt: input.finishedAt ?? null,
  });
  // task 表没有 images 列（Drizzle 用 taskImage 子表 + 关系装载）：
  // seed 的 images 逐行写入 taskImage，首图 isCover=1（与 task.list 封面投影一致）
  (input.images ?? []).forEach((img, idx) => {
    insertInto("taskImage", {
      sortIndex: idx,
      isCover: idx === 0 ? 1 : 0,
      ...img,
      id: img["id"] ?? `${id}-img-${idx}`,
      taskId: id,
    });
  });
  return getRow("task", id);
}

/**
 * 种一条项目。两个易踩的坑在这里收掉：`nodes` / `edges` 在 schema 里是 `NOT NULL DEFAULT '[]'` —— 缺省给
 * `null` 会被 `insertInto` 原样写进去（`undefined` 才跳过），于是「按默认值种项目」直接撞约束；排序判据
 * （`project.list` 按 `updatedAt` 倒序）用的是 `updatedAt`，所以调用方传的日期必须落到那一列，否则传多少
 * 日期都是同一时刻、断言变成掷硬币。 */
export function seedProject(
  _tdb: TestDb,
  input: {
    edges?: unknown;
    id?: string;
    name: string;
    nodes?: unknown;
    updatedAt?: Date;
    userId: string;
  },
): Row {
  const id = input.id ?? `seed-proj-${++seedSeq}`;
  const at = input.updatedAt ?? new Date();
  insertInto("project", {
    id,
    userId: input.userId,
    name: input.name,
    nodes: input.nodes ?? [],
    edges: input.edges ?? [],
    createdAt: at,
    updatedAt: at,
  });
  return getRow("project", id);
}

/** 种一条生产数据（production 表，id = 项目 id），其余列吃 schema 默认值。 */
export function seedProduction(
  _tdb: TestDb,
  input: {
    characters?: unknown;
    id?: string;
    name?: string;
    userId: string;
  },
): Row {
  const id = input.id ?? `seed-prod-${++seedSeq}`;
  const at = new Date();
  insertInto("production", {
    id,
    userId: input.userId,
    title: input.name ?? "未命名项目",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "",
    scenes: [],
    characters: input.characters ?? [],
    shots: [],
    progress: {},
    run: {},
    scriptReview: {},
    createdAt: at,
    updatedAt: at,
  });
  return getRow("production", id);
}

/**
 * 种一条成片。给归属类用例用（`films/<id>.mp4` 的落点名字里就是成片行 id），其余列吃 schema 默认值 —— 这些
 * 用例只关心 `userId` 那一格。与 `filmRepository.create` 的取舍：那条会生成 cuid，路径断言就得先读回 id；这里
 * 允许调用方钉死 id，才写得清「猜得到别人的成片 id」这个攻击形状。 */
export function seedFilm(
  _tdb: TestDb,
  input: {
    finalVideo?: string | null;
    id?: string;
    projectId?: string | null;
    script?: string;
    /** 影片状态（缺省落库默认 PARSING）；按状态分支的闸门用例（如合成前置检查）点名。 */
    status?: string;
    title?: string;
    userId: string;
  },
): Row {
  const id = input.id ?? `seed-film-${++seedSeq}`;
  const at = new Date();
  insertInto("filmProject", {
    id,
    userId: input.userId,
    projectId: input.projectId ?? null,
    title: input.title ?? "seeded-film",
    script: input.script ?? "",
    ...(input.status === undefined ? {} : { status: input.status }),
    finalVideo: input.finalVideo ?? null,
    createdAt: at,
    updatedAt: at,
  });
  return getRow("filmProject", id);
}

export type SeedRemoteModelInput = {
  /** 明文密钥；helper 内部按 schema 约定加密后再落库（与运行时写入同形）。 */
  apiKey?: string | null;
  baseUrl?: string | null;
  id?: string;
  kind?: string;
  name: string;
  /** 所属供应商；给一个不存在的 id 可以造「孤儿行」（读侧回落格式用）。 */
  providerId?: string | null;
  workshopAdapters?: unknown;
};

/**
 * seed 一行远端模型（apiKey 收明文、由 helper 调 `encryptLlmKey` 落库，保留「读取时解密」语义）。
 */
export function seedRemoteModel(_tdb: TestDb, input: SeedRemoteModelInput): Row {
  const id = input.id ?? `seed-rm-${++seedSeq}`;
  const now = new Date().toISOString();
  insertInto("remoteModel", {
    id,
    name: input.name,
    providerId: input.providerId ?? null,
    baseUrl: input.baseUrl ?? null,
    apiKey: encryptSeedLlmKey(input.apiKey),
    kind: input.kind ?? "chat",
    workshopAdapters:
      input.workshopAdapters === undefined ? null : JSON.stringify(input.workshopAdapters),
    createdAt: now,
    updatedAt: now,
  });
  return getRow("remoteModel", id);
}
