/**
 * `repository-workflow-template.ts` — WorkflowTemplate 业务仓储（Drizzle 版）
 * @module core/repository-workflow-template — WorkflowTemplate 业务仓储（Drizzle 版）
 */
import "server-only";
import { db } from "~/lib/db";
import {
  parseOptionalJsonColumn,
  workflowTemplate,
  workflowModelTagToWorkflowTemplate,
  type WorkflowTemplate,
} from "~/server/db/schema";
import { isPlainRecord } from "~/lib/is-record";
import { DrizzleRepository } from "./repository-base";
import type { DbExecutor } from "./repository-executor-types";
import { eq, and, desc, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { firstRowRequired } from "./repository-row";
/**
 * 「RAW 原件有没有内容」的物化判据 —— 与 `hasRawContent`
 * （`~/lib/comfyui/execution-shape`）同一口径：rawJson.nodes 是**非空数组**。
 * 判据本体复刻在这里而不是反向 import：lib/core 是地基层（§18.3，lib 反过来
 * 依赖它），core 不许 import 上层模块；判据只有一行，两处以注释互相钉住。
 */
function listHasRaw(rawJson: unknown): boolean {
  if (!isPlainRecord(rawJson)) {
    return false;
  }
  const nodes = rawJson["nodes"];
  return Array.isArray(nodes) && nodes.length > 0;
}
/** 列表页需要的列：**大 JSON 列（rawJson / positions）都不再下发**（#4557）。
 *
 *  `positions` 一直没下发；`rawJson` 原本以「可执行性判据与紧凑预览都以它为
 *  真值来源」为由留在投影里 —— 但列表行真正消费的只有它的派生结论 `hasRaw`
 *  （预览字段在 #4557 核对后确认全仓零消费，已随本单移除），结论在写入时由
 *  `listHasRaw` 物化进 `hasRaw` 列，列表查询不再碰整图。 */
/* SAFETY: 类型断言已复核 */
const LIST_ROW_COLUMNS = {
  id: workflowTemplate.id,
  userId: workflowTemplate.userId,
  name: workflowTemplate.name,
  taskType: workflowTemplate.taskType,
  modes: workflowTemplate.modes,
  defaultMode: workflowTemplate.defaultMode,
  promptDialect: workflowTemplate.promptDialect,
  origin: workflowTemplate.origin,
  /* #5676：启用态随行下发，供详情头开关与列表停用徽标使用；「能否选用」的
   *  默认过滤在 workflow.list 的 where 里，不在这里（管理页要能看全量）。 */
  enabled: workflowTemplate.enabled,
  paramMap: workflowTemplate.paramMap,
  workflowIO: workflowTemplate.workflowIO,
  noteTranslations: workflowTemplate.noteTranslations,
  hasRaw: workflowTemplate.hasRaw,
  sourcePath: workflowTemplate.sourcePath,
  sourceChecksum: workflowTemplate.sourceChecksum,
  sourceMtime: workflowTemplate.sourceMtime,
  createdAt: workflowTemplate.createdAt,
} as const;
/** 详情加载时用来判断「磁盘上有没有新版本」的最小列集：只要这三列。 */
/* SAFETY: 类型断言已复核 */
const SOURCE_META_COLUMNS = {
  id: workflowTemplate.id,
  sourcePath: workflowTemplate.sourcePath,
  sourceMtime: workflowTemplate.sourceMtime,
} as const;

/** {@link WorkflowTemplateRepository.listForUser} 的行形状（列投影的结果）：
 *  两个大 JSON 列（rawJson / positions）都不在行里（#4557）。 */
export type WorkflowTemplateListRow = Omit<WorkflowTemplate, "positions" | "rawJson">;

/** {@link WorkflowTemplateRepository.findSourceMetaForUser} 的行形状。 */
export type WorkflowTemplateSourceMeta = {
  id: string;
  sourceMtime: number | null;
  sourcePath: string | null;
};

/** 一条仓库侧内置工作流固件在仓储层的形状（不 import lib/workflow，避免
 *  地基层反向依赖上层；字段由调用方从固件解析后传入）。 */
export type BuiltinWorkflowSeedInput = {
  defaultMode: string | null;
  hasRaw: boolean;
  id: string;
  modes: Array<string>;
  name: string;
  noteTranslations?: unknown;
  paramMap: unknown;
  positions: unknown;
  rawJson: unknown;
  taskType: string;
  timeoutMs?: number | null;
  workflowIO: unknown;
};

export class WorkflowTemplateRepository extends DrizzleRepository<WorkflowTemplate> {
  constructor() {
    super(workflowTemplate, workflowTemplate.id);
  }

  async listByUser(userId: string): Promise<Array<WorkflowTemplate>> {
    return db
      .select()
      .from(workflowTemplate)
      .where(eq(workflowTemplate.userId, userId))
      .orderBy(desc(workflowTemplate.createdAt));
  }

  async findByIdForUser(userId: string, id: string): Promise<WorkflowTemplate | null> {
    const wf = await this.findById(id);
    return wf?.userId === userId ? wf : null;
  }

  /** 引用了某个模型文件名的在线工作流（#5817 模型详情 / 删除前引用提示）。
   *  `rawJson` 是整图 JSON 文本，用 SQLite `instr` 做子串命中即可 —— 不把它
   *  拉进 Node 再逐行 parse（单行可达数 MB）。 */
  async listReferencingModel(
    fileName: string,
  ): Promise<Array<{ id: string; name: string; userId: string }>> {
    const needle = fileName.trim();
    if (needle === "") {
      return [];
    }
    /* 匹配 JSON 字符串值本身（两侧带引号），避免 `ae.safetensors` 命中
     * `xxx_ae.safetensors` 这种更长的文件名。 */
    const quoted = `"${needle}"`;
    return db
      .select({
        id: workflowTemplate.id,
        name: workflowTemplate.name,
        userId: workflowTemplate.userId,
      })
      .from(workflowTemplate)
      .where(sql`instr(${workflowTemplate.rawJson}, ${quoted}) > 0`)
      .orderBy(workflowTemplate.name)
      .limit(50);
  }

  /** 同名**在线**行（sourcePath IS NULL，#5338）：找双轨的在线一侧。
   *  `origin` 可选：推送到在线稳定版 / 另存为官方版各有自己的目标来源，
   *  不传时保持旧行为（任意在线行，供兼容调用点）。 */
  async findOnlineTwinForUser(
    userId: string,
    name: string,
    origin?: "official" | "cloud",
  ): Promise<WorkflowTemplate | null> {
    const conditions = [
      eq(workflowTemplate.userId, userId),
      eq(workflowTemplate.name, name),
      isNull(workflowTemplate.sourcePath),
    ];
    if (origin !== undefined) {
      conditions.push(eq(workflowTemplate.origin, origin));
    }
    const rows = await db
      .select()
      .from(workflowTemplate)
      .where(and(...conditions))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 同名工作流的**全部版本**（磁盘 / 官方 / 云端；#5634）：对比页签要在
   *  同名变体之间切换，不能只找「在线稳定版」一条。调用方按 id 排除自己。 */
  async findSameNameForUser(userId: string, name: string): Promise<Array<WorkflowTemplate>> {
    const nameKey = name.trim();
    return db
      .select()
      .from(workflowTemplate)
      .where(
        and(eq(workflowTemplate.userId, userId), sql`trim(${workflowTemplate.name}) = ${nameKey}`),
      )
      .orderBy(desc(workflowTemplate.createdAt));
  }

  /** 同内容校验和的已入库行（#5338）：本地文件导入的**双击幂等**承接
   *  （原 (userId, name) 全量唯一索引在 partial 化后不再拦本地同名重复）。 */
  async findBySourceChecksum(userId: string, checksum: string): Promise<WorkflowTemplate | null> {
    const rows = await db
      .select()
      .from(workflowTemplate)
      .where(
        and(eq(workflowTemplate.userId, userId), eq(workflowTemplate.sourceChecksum, checksum)),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** 「这条工作流有没有绑着一个本地源文件」那一段元数据 —— **真投影**。
   *
   *  这里原本是一个 `findByIdForUserSelect(userId, id, _select?: unknown)`：
   *  参数名承诺投影、实现里 `select()` 全列取，三个调用点还在按迁移前的
   *  布尔投影写法传 `{ id: true, sourcePath: true }` —— 类型层一声不响
   *  （`unknown` + 调用点不做校验），实际每次详情加载都把 `rawJson` 与
   *  `positions` 这两个大 JSON blob 拖出来一遍（台账 F13：同一个 `unknown`
   *  签名曾让一条 procedure 从数据层迁移起每次 500，这一处是它的性能版兄弟）。
   *  现在投影是**真的**列清单，方法名也不再承诺一个它不做的能力。 */
  async findSourceMetaForUser(
    userId: string,
    id: string,
  ): Promise<WorkflowTemplateSourceMeta | null> {
    const rows = await db
      .select(SOURCE_META_COLUMNS)
      .from(workflowTemplate)
      .where(and(eq(workflowTemplate.id, id), eq(workflowTemplate.userId, userId)))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 列表页要用的列 —— **显式投影，不是 `select()`**。
   *
   *  为什么不写 `select()`：它把每一列的整份值都取出来，其中 `positions`
   *  与 `rawJson` 都是**大 JSON blob**（单行可达数 MB），全字段读法让 SQLite
   *  把整行物化、驱动再把几 MB 的字符串跨过 C++ ↔ JS 边界，堆压力与 GC 全落在
   *  一次轮询上（#4557：库大时列表线性变慢的存储侧根源）。列表行对 rawJson
   *  的唯一消费是派生结论 `hasRaw`，由 `listHasRaw` 在写入时物化进列；
   *  存量行的 NULL 在这里按用户**惰性回填一次**（只扫 NULL 行，SQL 直接判
   *  JSON 形状，与 `listHasRaw` 同一口径），此后回填语句匹配零行。
   *
   *  mock 边界：`~/server/db` 的测试替身走的是内存实现，列投影在类型层
   *  收窄、在行为层只影响读了多少 —— 见 `repository.test.ts` 的断言。 */
  async listForUser(
    userId: string,
    opts: { orderBy?: Array<SQL>; where?: SQL | undefined } = {},
  ): Promise<Array<WorkflowTemplateListRow>> {
    await db
      .update(workflowTemplate)
      .set({
        hasRaw: sql`CASE WHEN json_valid(${workflowTemplate.rawJson}) = 1 AND json_type(${workflowTemplate.rawJson}, '$.nodes') = 'array' AND json_array_length(${workflowTemplate.rawJson}, '$.nodes') > 0 THEN 1 ELSE 0 END`,
      })
      .where(and(eq(workflowTemplate.userId, userId), isNull(workflowTemplate.hasRaw)));
    return db
      .select(LIST_ROW_COLUMNS)
      .from(workflowTemplate)
      .where(and(eq(workflowTemplate.userId, userId), opts.where))
      .orderBy(...(opts.orderBy ?? [desc(workflowTemplate.createdAt)]));
  }

  /** 覆盖基类 update：patch 带 rawJson 时**同批物化** hasRaw（#4557）。
   *
   *  rawJson 的全部写入都经这个方法（workflow-mutations 的 update / resync /
   *  分组便签回写）或 {@link createImported}，在仓储收口物化就不必每个调用点
   *  各算一遍。rawJson 不在 patch 里 = 该列不动，hasRaw 保持原值。
   *  `hasRawContent` 的判据本体见 `listHasRaw`（分层约束下判据在 core
   *  本地复刻，两处互为镜像）。 */
  override async update(
    id: string,
    patch: Partial<WorkflowTemplate>,
    executor?: DbExecutor,
  ): Promise<WorkflowTemplate> {
    const checked: Partial<WorkflowTemplate> = { ...patch };
    if (patch.rawJson !== undefined) {
      const rawJson = parseOptionalJsonColumn("workflowTemplate.rawJson", patch.rawJson, id);
      if (rawJson !== undefined) {
        checked.rawJson = rawJson;
      }
    }
    if (patch.paramMap !== undefined) {
      const paramMap = parseOptionalJsonColumn("workflowTemplate.paramMap", patch.paramMap, id);
      if (paramMap !== undefined) {
        checked.paramMap = paramMap;
      }
    }
    if (patch.workflowIO !== undefined) {
      const workflowIO = parseOptionalJsonColumn(
        "workflowTemplate.workflowIO",
        patch.workflowIO,
        id,
      );
      if (workflowIO !== undefined) {
        checked.workflowIO = workflowIO;
      }
    }
    if (patch.positions !== undefined) {
      const positions = parseOptionalJsonColumn("workflowTemplate.positions", patch.positions, id);
      if (positions !== undefined) {
        checked.positions = positions;
      }
    }
    if (patch.noteTranslations !== undefined) {
      const noteTranslations = parseOptionalJsonColumn(
        "workflowTemplate.noteTranslations",
        patch.noteTranslations,
        id,
      );
      if (noteTranslations !== undefined) {
        checked.noteTranslations = noteTranslations;
      }
    }
    const merged: Partial<WorkflowTemplate> =
      checked.rawJson === undefined ? checked : { ...checked, hasRaw: listHasRaw(checked.rawJson) };
    return super.update(id, merged, executor);
  }

  async createImported(input: {
    defaultMode?: string | null | undefined;
    enabled?: boolean;
    modes?: Array<string> | undefined;
    name: string;
    /** 说明页签译文（随工作流共享）。 */
    noteTranslations?: unknown;
    /** 来源分类（#5394）：默认 cloud；推送在线双轨建行可显式指定 official。 */
    origin?: "official" | "cloud";
    paramMap?: unknown;
    positions?: unknown;
    promptDialect?: string | null;
    rawJson?: unknown;
    sourceChecksum?: string | null;
    sourceMtime?: number | null;
    sourcePath?: string | null;
    taskType: string;
    userId: string;
    /** 预先算好的对外 IO 条目表（#5338：推送在线双轨建行时逐字拷贝源行的
     *  封装底稿；常规导入不传，富化链照旧现派生）。 */
    workflowIO?: unknown;
  }): Promise<WorkflowTemplate> {
    const rawJson = parseOptionalJsonColumn(
      "workflowTemplate.rawJson",
      input.rawJson,
      input.userId,
    );
    const rows = await db
      .insert(workflowTemplate)
      .values({
        userId: input.userId,
        name: input.name,
        taskType: input.taskType,
        paramMap: parseOptionalJsonColumn(
          "workflowTemplate.paramMap",
          input.paramMap,
          input.userId,
        ),
        workflowIO: parseOptionalJsonColumn(
          "workflowTemplate.workflowIO",
          input.workflowIO,
          input.userId,
        ),
        noteTranslations: parseOptionalJsonColumn(
          "workflowTemplate.noteTranslations",
          input.noteTranslations,
          input.userId,
        ),
        rawJson,
        hasRaw: listHasRaw(rawJson),
        positions: parseOptionalJsonColumn(
          "workflowTemplate.positions",
          input.positions,
          input.userId,
        ),
        sourcePath: input.sourcePath ?? undefined,
        sourceChecksum: input.sourceChecksum ?? undefined,
        sourceMtime: input.sourceMtime ?? undefined,
        origin: input.origin ?? "cloud",
        enabled: input.enabled ?? true,
        modes:
          input.modes !== undefined && input.modes.length > 0 ? JSON.stringify(input.modes) : "[]",
        defaultMode: input.defaultMode ?? undefined,
        promptDialect: input.promptDialect ?? undefined,
      })
      .returning();
    return firstRowRequired(rows, "工作流模板插入");
  }

  /** 补缺式内置工作流种子（ISSUE #5377，照 `skillRepository.ensureBuiltIns`）：
   *  按稳定 id 查出已存在的，只插缺的，再挂 `onConflictDoNothing` 兜底并发冷启动。
   *  **只补缺、不覆盖**：用户改过的连线 / 默认值 / 名字一律不动，否则每次启动都会
   *  把作者当次的编辑冲掉。id 稳定 ⇒ 用户改名后仍认得这条固件，不会多出一条。 */
  async ensureBuiltIns(
    userId: string,
    seeds: ReadonlyArray<BuiltinWorkflowSeedInput>,
  ): Promise<void> {
    if (seeds.length === 0) {
      return;
    }
    const existing = await db
      .select({ id: workflowTemplate.id })
      .from(workflowTemplate)
      .where(
        and(
          eq(workflowTemplate.userId, userId),
          inArray(
            workflowTemplate.id,
            seeds.map((s) => s.id),
          ),
        ),
      );
    const known = new Set(existing.map((r) => r.id));
    const missing = seeds.filter((s) => !known.has(s.id));
    if (missing.length === 0) {
      return;
    }
    await db
      .insert(workflowTemplate)
      .values(
        missing.map((s) => {
          const paramMap =
            s.timeoutMs === null || s.timeoutMs === undefined || !isPlainRecord(s.paramMap)
              ? s.paramMap
              : { ...s.paramMap, timeoutMs: s.timeoutMs };
          return {
            id: s.id,
            userId,
            name: s.name,
            taskType: s.taskType,
            modes: JSON.stringify(s.modes),
            defaultMode: s.defaultMode ?? undefined,
            /* 仓库固件 = 官方工作流：与用户自建的云端行用 origin 分开。 */
            origin: "official",
            rawJson: parseOptionalJsonColumn("workflowTemplate.rawJson", s.rawJson, s.id),
            paramMap: parseOptionalJsonColumn("workflowTemplate.paramMap", paramMap, s.id),
            workflowIO: parseOptionalJsonColumn("workflowTemplate.workflowIO", s.workflowIO, s.id),
            noteTranslations: parseOptionalJsonColumn(
              "workflowTemplate.noteTranslations",
              s.noteTranslations,
              s.id,
            ),
            positions: parseOptionalJsonColumn("workflowTemplate.positions", s.positions, s.id),
            hasRaw: s.hasRaw,
          };
        }),
      )
      .onConflictDoNothing();
  }

  async relinkSourcePath(
    id: string,
    data: { sourceMtime: number; sourcePath: string },
  ): Promise<void> {
    await db
      .update(workflowTemplate)
      .set({ sourcePath: data.sourcePath, sourceMtime: data.sourceMtime })
      .where(eq(workflowTemplate.id, id));
  }

  /** 全量覆盖模板的模型标签（保存工作流时调用，重复执行结果应一致）。
   *  delete + insert 收进 immediate 事务（ISSUE #3835）：原先两条语句各自提交，
   *  insert 失败会残留「无标签」中间态；并发保存交错（A 删 → B 删 → A 插 → B 插）
   *  还会落下重复关联行（关联表无 (tag, template) 唯一约束），列表 count 虚高。
   *  `executor`：由调用方更大的事务传入（ISSUE #3870，「模板列 + 标签」三段一事务）；
   *  传入时不再自开事务（SQLite 不许嵌套 begin）。 */
  async setModelTags(id: string, tagIds: Array<string>, executor?: DbExecutor): Promise<void> {
    const apply = async (tx: DbExecutor): Promise<void> => {
      await tx
        .delete(workflowModelTagToWorkflowTemplate)
        .where(eq(workflowModelTagToWorkflowTemplate.workflowTemplate, id));
      if (tagIds.length) {
        await tx
          .insert(workflowModelTagToWorkflowTemplate)
          .values(tagIds.map((t) => ({ workflowModelTag: t, workflowTemplate: id })));
      }
    };
    if (executor) {
      await apply(executor);
      return;
    }
    await db.transaction(async (tx) => apply(tx), { behavior: "immediate" });
  }
}

export const workflowTemplateRepository = new WorkflowTemplateRepository();
