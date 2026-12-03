/**
 * `repository-task.ts` — Task 业务仓储（Drizzle 版）
 * @module core/repository-task — Task 业务仓储（Drizzle 版）
 */
import "server-only";

import { db } from "~/lib/db";
import { clamp } from "~/lib/clamp";
import { isRecord } from "~/lib/is-record";
import { task, taskImage, type Task, type TaskImage } from "~/server/db/schema";
import { NotFoundError } from "./errors";
import { DrizzleRepository, type TaskWithCover } from "./repository-base";
import { eq, and, gte, inArray, notInArray, desc, asc, sql, count } from "drizzle-orm";
import { createTaskRepoImpl, type TaskRepoImpl } from "./repository-task-impl";
import { firstRowOfExisting, firstRowRequired } from "./repository-row";
import { isTerminalTaskStatus, TERMINAL_TASK_STATUSES } from "~/lib/task-state";

/** 任务卡的四个重列（唯一名单）：`workflowSnapshot`（整份工作流 JSON）、
 *  `execPayload`（提交时刻的 RAW 原件）、`rawCli`（comfy-cli 完整原文，上限
 *  5000 行）、`logs`（全量日志）—— 单行就能到数 MB，take=60 的列表页会把它们
 *  整批拉回来、反序列化、然后立刻丢弃（node:sqlite 是同步驱动，这批反序列化
 *  直接压在事件循环上）。#4411：`execPayload` / `rawCli` 是 #4044 裁剪清单之后
 *  才进 schema 的，彼时没跟着更新排除集。 */
/** 必须导出：`HeavyTaskColumns`（公开签名 `TaskCardRow` 的 Omit 键）从它派生，
 *  typedoc 只收「从入口可达且带 export」的符号——不导出会让 API 文档自检
 *  报「referenced … but not included」（ISSUE #4407 / 修法先例 #2835）。 */
export const HEAVY_TASK_COLUMNS = [
  "execPayload",
  "logs",
  "rawCli",
  "workflowSnapshot",
] as const satisfies ReadonlyArray<keyof Task>;
/** 必须导出：它在公开签名 `TaskCardRow`（`Omit<Task, …>` 的键）里被引用，
 *  typedoc 只收「从入口可达且带 export」的符号——不导出会让 API 文档自检
 *  报「referenced … but not included」（ISSUE #4407 / 修法先例 #2835）。 */
export type HeavyTaskColumns = (typeof HEAVY_TASK_COLUMNS)[number];

/** 列表卡的行形状：`task.list` 与 `project.outputs` 的映射只需要十来个字段。 */
export type TaskCardRow = Omit<Task, HeavyTaskColumns>;

/** 任务卡列集：除四个重列之外的全部列，逐列显式点名。普通 select 分支（只给
 *  skip 的无 limit 分页，relational query 表达不了）用它取数；relational 分支
 *  （findMany）用 `columns` 排除集 —— 两条路必须同口径，否则同一次列表在
 *  不同分页参数下行为漂移。`satisfies` 把列名钉在 Task 的键集上：schema 加列 /
 *  改名列而这份清单没跟，当场编译红（#4411 的病根就是没人被逼着更新它）。 */
const taskCardColumns = {
  id: task.id,
  userId: task.userId,
  type: task.type,
  prompt: task.prompt,
  negativePrompt: task.negativePrompt,
  params: task.params,
  workflowName: task.workflowName,
  projectId: task.projectId,
  shotId: task.shotId,
  referenceImages: task.referenceImages,
  parentId: task.parentId,
  status: task.status,
  sortOrder: task.sortOrder,
  promptId: task.promptId,
  progress: task.progress,
  resultImages: task.resultImages,
  error: task.error,
  validationErrors: task.validationErrors,
  createdAt: task.createdAt,
  finishedAt: task.finishedAt,
  claimedBy: task.claimedBy,
  claimedAt: task.claimedAt,
  progressNode: task.progressNode,
} satisfies Omit<Record<keyof Task, unknown>, HeavyTaskColumns>;

/**
 * SQLite 表达「不限条数，只跳过前 n 条」的写法是 `LIMIT -1 OFFSET n` ——
 * 光有 `OFFSET` 是**语法错误**（`near "offset": syntax error`）。
 *
 * 为什么不用 `.limit(-1)`：drizzle 的 `offset()` 在 SQLite 上会把链上的
 * `limit` **整个丢掉**（实测 `limit(-1).offset(1)` 生成的 SQL 里没有 limit，
 * 运行时直接抛语法错误）。传 `sql` 片段才不会被它吃掉。relational query
 * （`db.query.*.findMany`）更彻底 —— `limit: -1` 直接被忽略，所以那条路
 * 只能改用「普通 select 取页 + 按 id 装载关联」。
 *
 * 类型上 `limit()` 只声明 `number | Placeholder`，所以这里收成一个窄助手
 * （断言集中在**这一处**，而不是散在调用点）。
 */
const NO_LIMIT = sql`-1`;

/** 12 个 exec-chain 方法的实现来自共享 impl 工厂（P3 §5 Phase 2-A-1）；Next 与
 *  未来的 executor host 用**同一份 SQL**，只是把 `db` 从各自的 drizzle 客户端
 *  传进来。设计依据见 P3 §5 ADR 附录 §11.1（`docs/superpowers/specs/` 目录下
 *  `p3-phase2-executor-host-design.md`）。本 class 下方的 12 个对应方法各
 *  delegate 一行到 `impl.xxx(...)`。 */
/* `owner: "inline"` 是本进程的归属声明：Next 里那几条执行写路径（enqueue /
 * executor-cli / executor-ws / executor-finalize / reaper）只在
 * `COMFY_EXECUTOR=inline` 时被调用，host 模式下 Next 只剩「建行 + 取消」，而
 * `cancel` 正是 impl 里唯一免归属的写。判据与理由见 ADR §14 D4。 */
const impl: TaskRepoImpl = createTaskRepoImpl(db, { owner: "inline" });

/** 运行期确认构造器带可调用的 `limit`（drizzle 的链式查询对象满足此形状）。 */
function hasLimit(value: unknown): value is { limit(n: unknown): unknown } {
  return isRecord(value) && typeof value.limit === "function";
}

/** 链式调用在运行期返回对象；把它接回调用点的查询类型。 */
function isQueryOf<Q>(value: unknown): value is Q {
  return isRecord(value);
}

/** 把「不限条数」作为 limit 传下去（run-time 是 `sql` 片段，见 NO_LIMIT 注释）。 */
function limitAll<Q extends { limit(n: number): unknown }>(q: Q): Q {
  const candidate: unknown = q;
  if (!hasLimit(candidate)) {
    return q;
  }
  const chained = candidate.limit(NO_LIMIT);
  if (!isQueryOf<Q>(chained)) {
    return q;
  }
  return chained;
}

/**
 * 按 id 批量装载封面图（封面优先、再按 sortIndex 升序），保持入参顺序。
 *
 * 用途：`listByUser` 的「只给 skip 不给 take」分页走普通 select 取页（relational
 * query 表达不了无 limit 的 offset），但对外仍要返回带 images 的行 —— 与其在
 * 两处分头拼 `with`，不如把「按 id 装载」收到这里，保证两种取法给出同一形状。
 */
async function attachImages<R extends { id: string }>(
  rows: Array<R>,
): Promise<Array<R & { images: Array<TaskImage> }>> {
  if (!rows.length) {
    return [];
  }
  const ids = rows.map((r) => r.id);
  const images = await db
    .select()
    .from(taskImage)
    .where(inArray(taskImage.taskId, ids))
    .orderBy(desc(taskImage.isCover), asc(taskImage.sortIndex));
  const byTask = new Map<string, typeof images>();
  for (const img of images) {
    const list = byTask.get(img.taskId) ?? [];
    list.push(img);
    byTask.set(img.taskId, list);
  }
  return rows.map((r) => ({ ...r, images: byTask.get(r.id) ?? [] }));
}

/** listByUser / countByUser 共用的过滤条件（同一口径，别两处各写一套）。
 *  过滤值空串与缺省同义 = 不加该条件（查询参数可能出现空串）。 */
function taskListWhere(userId: string, opts?: { projectId?: string; statusList?: Array<string> }) {
  return and(
    eq(task.userId, userId),
    opts?.projectId !== undefined && opts.projectId !== ""
      ? eq(task.projectId, opts.projectId)
      : undefined,
    opts?.statusList !== undefined && opts.statusList.length > 0
      ? inArray(task.status, opts.statusList)
      : undefined,
  );
}

/** 列表的 ORDER BY（#5701）：
 *  - 缺省仍是队列口径 `sortOrder DESC, createdAt DESC, id DESC`（领取侧镜像，
 *    队列页 / 画布历史面板依赖它）；
 *  - 历史页传 `activityOrder` 时改用**最近活动时刻**
 *      `COALESCE(finishedAt, claimedAt, createdAt)` —— 与界面日期分组 / 「完成
 *    经过多久」同一时间列，分页 cursor（skip）也在这同一顺序上推进。
 *  两个口径都以 id 兜底，同毫秒批量写入时翻页不重不漏。 */
function taskListOrderBy(activityOrder?: "newest" | "oldest") {
  if (activityOrder === undefined) {
    return [desc(task.sortOrder), desc(task.createdAt), desc(task.id)];
  }
  const activityAt = sql`coalesce(${task.finishedAt}, ${task.claimedAt}, ${task.createdAt})`;
  return activityOrder === "oldest"
    ? [asc(activityAt), asc(task.id)]
    : [desc(activityAt), desc(task.id)];
}

export class TaskRepository extends DrizzleRepository<Task> {
  constructor() {
    super(task, task.id);
  }

  /** 终态总数（历史页「已加载 X / 总数 Y」的总数）：与 listByUser 同一套过滤，
   *  只数行数，不拉行。 */
  async countByUser(
    userId: string,
    opts?: { projectId?: string; statusList?: Array<string> },
  ): Promise<number> {
    const rows = await db
      .select({ count: sql<number>`count(*)` })
      .from(task)
      .where(taskListWhere(userId, opts));
    return Number(rows[0]?.count ?? 0);
  }

  /** 按状态分组的行数（历史页状态筛选枚上的真实计数，服务端 GROUP BY，
   *  与 listByUser 同一套过滤）——不是「已拉取的行」的计数。 */
  async countByStatusByUser(
    userId: string,
    opts?: { projectId?: string; statusList?: Array<string> },
    /** 只数该时刻之后创建的任务（队列卡「今日完成 / 失败」用；ISO 字符串直比，
     *  与 createdAt 的存储形态一致）。缺省 = 不限时间。 */
    since?: Date,
  ): Promise<Record<string, number>> {
    const rows = await db
      .select({ status: task.status, count: sql<number>`count(*)` })
      .from(task)
      .where(
        and(
          taskListWhere(userId, opts),
          since === undefined ? undefined : gte(task.createdAt, since),
        ),
      )
      .groupBy(task.status);
    return Object.fromEntries(rows.map((row) => [row.status, Number(row.count)]));
  }

  /** 一次 GROUP BY 同时取总数、按状态计数、今日按状态计数（#5124）。
   *
   *  此前调用方并行发三条 COUNT 查询：总数与状态计数的 WHERE 完全相同，
   *  今日计数只是多一个 createdAt 下界；三条扫的是同一张表，白付两遍聚合。
   *  返回的 `total` 由分组求和得到，与单独的 count(*) 逐字等价。 */
  async countStatusesWithToday(
    userId: string,
    opts: { projectId?: string; statusList?: Array<string> },
    todayStart: Date,
  ): Promise<{
    statusCounts: Record<string, number>;
    todayCounts: Record<string, number>;
    total: number;
  }> {
    const rows = await db
      .select({
        status: task.status,
        count: sql<number>`count(*)`,
        todayCount: sql<number>`count(*) filter (where ${task.createdAt} >= ${todayStart.toISOString()})`,
      })
      .from(task)
      .where(taskListWhere(userId, opts))
      .groupBy(task.status);
    const statusCounts: Record<string, number> = {};
    const todayCounts: Record<string, number> = {};
    let total = 0;
    for (const row of rows) {
      const count = Number(row.count);
      statusCounts[row.status] = count;
      total += count;
      const todayCount = Number(row.todayCount);
      if (todayCount > 0) {
        todayCounts[row.status] = todayCount;
      }
    }
    return { statusCounts, todayCounts, total };
  }

  /** 完整排队队列的提交顺序；位次不依赖列表当前加载到第几页。 */
  async queuedPositionsByUser(userId: string): Promise<Map<string, number>> {
    const rows = await db
      .select({ id: task.id })
      .from(task)
      .where(and(eq(task.userId, userId), eq(task.status, "QUEUED")))
      .orderBy(asc(task.sortOrder), asc(task.createdAt), asc(task.id));
    return new Map(rows.map((row, index) => [row.id, index + 1]));
  }

  /** 队列概览：进行中数量与按真实结束时刻统计的今日终态数量。 */
  async summaryByUser(
    userId: string,
    todayStartedAt: Date,
  ): Promise<{ failedToday: number; queued: number; running: number; succeededToday: number }> {
    const today = todayStartedAt.toISOString();
    const rows = await db
      .select({
        failedToday: sql<number>`count(*) filter (where ${task.status} = 'FAILED' and ${task.finishedAt} >= ${today})`,
        queued: sql<number>`count(*) filter (where ${task.status} not in ('RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED'))`,
        running: sql<number>`count(*) filter (where ${task.status} = 'RUNNING')`,
        succeededToday: sql<number>`count(*) filter (where ${task.status} = 'SUCCEEDED' and ${task.finishedAt} >= ${today})`,
      })
      .from(task)
      .where(eq(task.userId, userId));
    const row = rows[0];
    return {
      failedToday: Number(row?.failedToday ?? 0),
      queued: Number(row?.queued ?? 0),
      running: Number(row?.running ?? 0),
      succeededToday: Number(row?.succeededToday ?? 0),
    };
  }

  async createQueued(input: {
    /** 执行归属（P3 §5 ADR §6）：提交侧按 `resolveExecutorClaim()` 显式传
     *  `'inline'|'host'`；缺省 null 只服务「调用方尚未接入灰度」的兼容路径
     *  （NULL 语义归 inline 片，领取/回收两侧等价）。 */
    claimedBy?: "inline" | "host" | null;
    /** 提交时刻的 RAW 执行载荷（ADR §13-3B1 决定 1）：host 由它重建 Job，
     *  不经 workflowName 回查模板（模板改/删不影响在队任务）。 */
    execPayload?: unknown;
    negativePrompt?: string | null;
    params: unknown;
    /** 来源任务（#2483 FR-QA-09）：重绘 / 放大指回原任务，只作追溯。 */
    parentId?: string | null;
    projectId?: string | null;
    prompt: string;
    referenceImages?: unknown;
    /** 工坊镜头号（归属用；NULL = 不是按镜生成，或归属未知）。 */
    shotId?: string | null;
    type: string;
    userId: string;
    workflowName: string;
    workflowSnapshot?: unknown;
  }): Promise<Task> {
    const rows = await db
      .insert(task)
      .values({
        userId: input.userId,
        type: input.type,
        prompt: input.prompt,
        negativePrompt: input.negativePrompt ?? null,
        params: input.params,
        workflowName: input.workflowName,
        projectId: input.projectId ?? null,
        shotId: input.shotId ?? null,
        referenceImages: input.referenceImages ?? undefined,
        workflowSnapshot: input.workflowSnapshot ?? undefined,
        claimedBy: input.claimedBy ?? null,
        execPayload: input.execPayload ?? null,
        parentId: input.parentId ?? null,
        status: "QUEUED",
      })
      .returning();
    return firstRowRequired(rows, "任务插入");
  }

  /**
   * 按镜头原子入队（ISSUE #4001/#4002 / #3892）：在 immediate 事务内检查同一
   * 用户+项目+镜头是否存在活动任务（`QUEUED/RUNNING`），无则插入 queued 行并返回；
   * 已存在活动任务则不写入并返回 `null`。统一各入口的“查重 + 入队”边界，避免
   * 跨入口/并发 check-then-insert 重复入队。
   */
  async createQueuedForShotIfNoActive(input: {
    claimedBy?: "inline" | "host" | null;
    execPayload?: unknown;
    negativePrompt?: string | null;
    params: unknown;
    parentId?: string | null;
    projectId: string;
    prompt: string;
    referenceImages?: unknown;
    shotId: string;
    type: string;
    userId: string;
    workflowName: string;
    workflowSnapshot?: unknown;
  }): Promise<Task | null> {
    return db.transaction(
      async (tx) => {
        const occupied = await tx
          .select({ id: task.id })
          .from(task)
          .where(
            and(
              eq(task.userId, input.userId),
              eq(task.projectId, input.projectId),
              eq(task.shotId, input.shotId),
              inArray(task.status, ["QUEUED", "RUNNING"]),
            ),
          )
          .limit(1);
        if (occupied.length > 0) {
          return null;
        }
        const rows = await tx
          .insert(task)
          .values({
            userId: input.userId,
            type: input.type,
            prompt: input.prompt,
            negativePrompt: input.negativePrompt ?? null,
            params: input.params,
            workflowName: input.workflowName,
            projectId: input.projectId,
            shotId: input.shotId,
            referenceImages: input.referenceImages ?? undefined,
            workflowSnapshot: input.workflowSnapshot ?? undefined,
            claimedBy: input.claimedBy ?? null,
            execPayload: input.execPayload ?? null,
            parentId: input.parentId ?? null,
            status: "QUEUED",
          })
          .returning();
        return firstRowRequired(rows, "任务插入");
      },
      { behavior: "immediate" },
    );
  }

  async listByUser(
    userId: string,
    opts: {
      activityOrder?: "newest" | "oldest";
      includeImages: true;
      projectId?: string;
      skip?: number;
      statusList?: Array<string>;
      take?: number;
    },
  ): Promise<Array<TaskCardRow & { images: Array<TaskImage> }>>;
  async listByUser(
    userId: string,
    opts?: {
      activityOrder?: "newest" | "oldest";
      includeImages?: boolean;
      projectId?: string;
      skip?: number;
      statusList?: Array<string>;
      take?: number;
    },
  ): Promise<Array<Task>>;
  async listByUser(
    userId: string,
    opts?: {
      activityOrder?: "newest" | "oldest";
      includeImages?: boolean;
      projectId?: string;
      skip?: number;
      statusList?: Array<string>;
      take?: number;
    },
  ): Promise<
    Array<Task> | Array<TaskWithCover> | Array<TaskCardRow & { images: Array<TaskImage> }>
  > {
    const where = taskListWhere(userId, opts);
    const orderBy = taskListOrderBy(opts?.activityOrder);
    if (opts?.includeImages === true) {
      const withImages = <R extends { id: string }>(rows: Array<R>) => attachImages(rows);
      // 分页口径与下面普通 select 分支**必须一致**：drizzle 的 relational
      // query 只认 `limit`（`limit: -1` 会被整个丢掉，实测），所以「只给 skip」
      // 那条路走不了它 —— 先用普通 select 取到这一页的 id，再按 id 装载图片。
      // 两条路都产出「同一页 + 同一份 images」，顺序由外层 orderBy 保证。
      // skip+take 并给（真分页，#4594）走下方 findMany：limit 之外必须把
      // offset 一并传下去——此前 offset 被静默丢弃，第二页会重复返回第一页。
      if (opts.skip !== undefined && opts.take === undefined) {
        const page = await limitAll(
          /* 排序是领取侧的镜像：sortOrder 降序，同值再按 createdAt / id 降序。
           * 列表末尾即领取侧队首，队列页反转位次的口径不用跟着改；id tiebreaker
           *（#4044）让同毫秒批量入队的行序稳定，skip 翻页不重不漏。
           * 列集走 taskCardColumns（四个重列不拉，#4411）——与下方 findMany 的
           * columns 排除集同口径。 */
          db
            .select(taskCardColumns)
            .from(task)
            .where(where)
            .orderBy(...orderBy),
        ).offset(opts.skip);
        return withImages(page);
      }
      const rows = await db.query.task.findMany({
        where,
        orderBy,
        ...(opts.take === undefined ? {} : { limit: opts.take }),
        ...(opts.skip === undefined ? {} : { offset: opts.skip }),
        /* 列表卡只要十来个字段：四个重列（workflowSnapshot / logs / execPayload /
         * rawCli）单行可达数 MB，take=60 时是几十 MB 的白拉白反序列化（router 只
         * 映射卡片字段）。详情查询（findByIdWithImages）不受影响，仍取全列。 */
        columns: { execPayload: false, logs: false, rawCli: false, workflowSnapshot: false },
        with: {
          images: {
            orderBy: [desc(taskImage.isCover), asc(taskImage.sortIndex)],
          },
        },
      });
      return rows;
    }
    const q = db
      .select()
      .from(task)
      .where(where)
      .orderBy(...orderBy);
    if (opts?.skip === undefined) {
      return opts?.take === undefined ? q : q.limit(opts.take);
    }
    // `skip` 单独给时补 `LIMIT -1`（见上方 NO_LIMIT 的注释：不能写数字 -1，
    // drizzle 的 offset() 会把数字 limit 丢掉）。此前这条路径生成的是不带
    // limit 的 `… offset ?`，better-sqlite3 抛 `near "offset": syntax error`
    // —— 调用方拿到的是一次 500，而不是「第二页」。
    const paged = opts.take === undefined ? limitAll(q) : q.limit(opts.take);
    return paged.offset(opts.skip);
  }

  async findByIdForUser(userId: string, id: string): Promise<Task | null> {
    const t = await this.findById(id);
    return t?.userId === userId ? t : null;
  }

  /**
   * 「取消全部」的候选 id（ISSUE #5064）：只取当前用户**非终态**行的 id，按提交顺序
   * （createdAt 升序）给。终态判据复用 `TERMINAL_TASK_STATUSES` —— 与列表分桶、取消
   * 出口同一份定义，不在这里重写状态字面量。
   *
   * 只投影 id：近千任务时不能把 `workflowSnapshot` / `rawCli` 那几个 MB 级重列拉回
   * （同 `taskCardColumns` 的理由）。调用方拿到 id 后逐个走执行层唯一出口取消。
   */
  async listActiveIdsForUser(userId: string): Promise<Array<string>> {
    const rows = await db
      .select({ id: task.id })
      .from(task)
      .where(and(eq(task.userId, userId), notInArray(task.status, [...TERMINAL_TASK_STATUSES])))
      .orderBy(asc(task.createdAt), asc(task.id));
    return rows.map((row) => row.id);
  }

  /**
   * 重排排队任务：默认提前到队首；传 targetPosition（1-based）时移动到指定位置。
   * 只改 sortOrder，不动 createdAt。守卫只认 userId + QUEUED。
   */
  async reorderQueuedForUser(
    userId: string,
    id: string,
    targetPosition?: number,
  ): Promise<"moved" | "already-first" | "not-queued"> {
    const rows = await db
      .select({ id: task.id, sortOrder: task.sortOrder })
      .from(task)
      .where(and(eq(task.userId, userId), eq(task.status, "QUEUED")))
      .orderBy(asc(task.sortOrder), asc(task.createdAt), asc(task.id));
    const fromIndex = rows.findIndex((row) => row.id === id);
    if (fromIndex === -1) return "not-queued";
    const movedRow = rows[fromIndex];
    if (!movedRow) return "not-queued";
    const desired =
      targetPosition === undefined ? 0 : clamp(targetPosition - 1, 0, rows.length - 1);
    if (fromIndex === desired) return "already-first";

    const without = rows.filter((row) => row.id !== id);
    const prev = without[desired - 1];
    const next = without[desired];
    let nextSortOrder: number;
    if (!prev && next) {
      nextSortOrder = next.sortOrder - 1;
    } else if (prev && !next) {
      nextSortOrder = prev.sortOrder + 1;
    } else if (prev && next) {
      nextSortOrder =
        next.sortOrder - prev.sortOrder > 1
          ? prev.sortOrder + 1
          : prev.sortOrder + (next.sortOrder - prev.sortOrder) / 2;
      if (!(nextSortOrder > prev.sortOrder && nextSortOrder < next.sortOrder)) {
        // 间隙不足时整体重排，保持目标相对顺序。
        const reordered = [...without];
        reordered.splice(desired, 0, movedRow);
        await db.transaction(async (tx) => {
          for (let i = 0; i < reordered.length; i += 1) {
            const item = reordered[i];
            if (!item) continue;
            // oxlint-disable-next-line no-await-in-loop -- 事务内顺序写入，保证 sortOrder 连续
            await tx
              .update(task)
              .set({ sortOrder: i + 1 })
              .where(and(eq(task.id, item.id), eq(task.userId, userId), eq(task.status, "QUEUED")));
          }
        });
        const stillQueued = await db
          .select({ id: task.id })
          .from(task)
          .where(and(eq(task.id, id), eq(task.userId, userId), eq(task.status, "QUEUED")))
          .limit(1);
        return stillQueued.length > 0 ? "moved" : "not-queued";
      }
    } else {
      nextSortOrder = movedRow.sortOrder;
    }

    const updated = await db
      .update(task)
      .set({ sortOrder: nextSortOrder })
      .where(and(eq(task.id, id), eq(task.userId, userId), eq(task.status, "QUEUED")))
      .returning({ id: task.id });
    return updated.length > 0 ? "moved" : "not-queued";
  }

  /** 兼容旧调用：提前到队首。 */
  async reorderQueuedToFrontForUser(
    userId: string,
    id: string,
  ): Promise<"moved" | "already-first" | "not-queued"> {
    return this.reorderQueuedForUser(userId, id, 1);
  }

  async updateStatusForUser(
    userId: string,
    id: string,
    status: string,
    extra?: Partial<Task>,
  ): Promise<Task> {
    const existing = await this.findByIdForUser(userId, id);
    if (!existing) {
      throw new NotFoundError(`任务不存在: ${id}`);
    }
    /* 终态守卫（ISSUE #3912）：与执行链 writeGuard 同判据 —— 终态行
     * （SUCCEEDED / FAILED / CANCELLED）不再被这一入口改写，堵住绕过
     * repository-task-impl 守卫的旁路写点；对终态重复调用按幂等返回原行。 */
    if (isTerminalTaskStatus(existing.status)) {
      return existing;
    }
    const data: Partial<Task> = { status };
    if (extra) {
      Object.assign(data, extra);
    }
    const rows = await db.update(task).set(data).where(eq(task.id, id)).returning();
    return firstRowOfExisting(rows, `任务不存在: ${id}`);
  }

  /** #5780：标记原任务已重试（仅记录关联，不改变终态）。 */
  async markRetriedForUser(userId: string, id: string, retryTaskId: string): Promise<void> {
    const existing = await this.findByIdForUser(userId, id);
    if (!existing) {
      throw new NotFoundError(`任务不存在: ${id}`);
    }
    const base =
      isRecord(existing.params) && !Array.isArray(existing.params)
        ? { ...(existing.params as Record<string, unknown>) }
        : {};
    await db
      .update(task)
      .set({
        params: {
          ...base,
          retriedAt: new Date().toISOString(),
          retriedTaskId: retryTaskId,
        },
      })
      .where(and(eq(task.id, id), eq(task.userId, userId)));
  }

  async findByIdWithImages(id: string) {
    return db.query.task.findFirst({
      where: eq(task.id, id),
      with: {
        images: {
          orderBy: [desc(taskImage.isCover), asc(taskImage.sortIndex)],
        },
      },
    });
  }

  /** 按 ids 批量取任务卡片行 + images（#5149）：一条 `IN` + 窄投影
   * `taskCardColumns`，四个 MB 级重列不拉回；images 复用 `attachImages`
   * 一条装载。消费者按 id 建索引即可代替原来的 N 次 `findByIdWithImages`。
   * 返回顺序不保证与 ids 一致（SQL 无 ORDER BY），缺行也不补占位。 */
  async findByIdsWithImages(ids: ReadonlyArray<string>) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return [];
    }
    const rows = await db.select(taskCardColumns).from(task).where(inArray(task.id, unique));
    return attachImages(rows);
  }

  async findStatusById(id: string): Promise<{ status: string } | null> {
    const rows = await db
      .select({ status: task.status })
      .from(task)
      .where(eq(task.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 只取 workflow 快照那一列（外加归属 / 项目两枚小列）。归属也在这里一起读，
   *  调用方不必再为判权限把整行重列拉回来（#5124）。 */
  async findSnapshotById(
    id: string,
  ): Promise<{ projectId: string | null; userId: string; workflowSnapshot: unknown } | null> {
    const rows = await db
      .select({
        userId: task.userId,
        workflowSnapshot: task.workflowSnapshot,
        projectId: task.projectId,
      })
      .from(task)
      .where(eq(task.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async findByProjectIdWithImages(projectId: string, opts?: { take?: number }) {
    return db.query.task.findMany({
      where: eq(task.projectId, projectId),
      /* 与 listByUser 同一队列口径：被提前的行在产物页也靠前。 */
      orderBy: [desc(task.sortOrder), desc(task.createdAt)],
      /* 产物页只映射卡片字段（project.outputs）：四个重列整批拉回只为 slice 后
       * 丢弃（#4411）。take 顺带下推到 SQL —— 调用方本来就要 slice 到同一数。 */
      ...(opts?.take === undefined ? {} : { limit: opts.take }),
      columns: { execPayload: false, logs: false, rawCli: false, workflowSnapshot: false },
      with: { images: { orderBy: [asc(taskImage.sortIndex)] } },
    });
  }

  /** 12 个 exec-chain 方法 delegate 到共享 impl（P3 §5 Phase 2-A-1）。签名走
   *  `TaskRepoImpl["method"]` 反推、与 impl 单点绑定；SQL 主体见
   *  `./repository-task-impl.ts`。 */
  findExecutionMeta: TaskRepoImpl["findExecutionMeta"] = (taskId) => impl.findExecutionMeta(taskId);

  /** 等一条任务跑到终态时的最小读面：状态 + 进度 + 产出清单 + 失败原因。
   *
   *  `error` 是为首帧那条等待补进来的（P3 §5 ADR §14 D1）：调用方过去从进程内
   *  `error` 事件里拿到的是执行链写好的那句人话原因，改成读库收口后如果只看到
   *  `status=FAILED`，用户拿到的解释就从「显存不足」退化成「首帧生成失败」——
   *  一条 text 列的代价，换回的是排障时唯一有用的那句话。 */
  async findExecutionProgress(taskId: string): Promise<{
    error: string | null;
    progress: number;
    resultImages: unknown;
    status: string;
  } | null> {
    const rows = await db
      .select({
        status: task.status,
        progress: task.progress,
        resultImages: task.resultImages,
        error: task.error,
      })
      .from(task)
      .where(eq(task.id, taskId))
      .limit(1);
    return rows[0] ?? null;
  }

  /** `findExecutionProgress` 的批量版。
   *
   * 成片监看每 4s 一轮、每轮要按镜头取十几个任务的进度，逐个查就是每轮 N 次
   * 往返（N = 镜头数），跑满 240 轮是上万次查询；批量版一轮只发一条 `IN`。
   * 这里连 `resultImages` 一起取（成片镜头要从中挑视频路径），避免调用方
   * 为拿它再查一遍。`error` 供合成前把失败原因写进影片日志（ISSUE #4609）
   * ——同一批取走，不为一句人话原因再发一轮单查。 */
  async findExecutionProgressMany(taskIds: Array<string>): Promise<
    Array<{
      error: string | null;
      id: string;
      progress: number;
      resultImages: unknown;
      status: string;
    }>
  > {
    if (!taskIds.length) {
      return [];
    }
    return db
      .select({
        id: task.id,
        status: task.status,
        progress: task.progress,
        resultImages: task.resultImages,
        error: task.error,
      })
      .from(task)
      .where(inArray(task.id, taskIds));
  }

  /** SSE 轮询的轻量快照：只要状态与进度这几个字段。
   *
   *  每条 SSE 连接各挂一个轮询、每几秒一次，原先用 `findById` 全行查询 ——
   *  `workflowSnapshot`（整份工作流 JSON）单行可达数 MB，拉回来只为了读状态和进度。 */
  async findSseSnapshot(id: string): Promise<{
    error: string | null;
    progress: number;
    progressNode: unknown;
    resultImages: unknown;
    status: string;
    validationErrors: string | null;
    workflowName: string | null;
  } | null> {
    const rows = await db
      .select({
        status: task.status,
        progress: task.progress,
        error: task.error,
        validationErrors: task.validationErrors,
        workflowName: task.workflowName,
        // 终态收口要带产出清单（host 模式没有进程内 done 帧，见 stream 路由）；
        // 它是路径小数组，不破坏「不拉 workflowSnapshot 大列」的轻投影契约。
        resultImages: task.resultImages,
        // 3-C（ADR §13 D1/D2）：SSE 单源化后轮询要读节点进度。日志**不在此列**
        // （#4605）：日志增量改由 `readLogsSince` 按游标从 `taskLog` 表取尾段，
        // 不再每 3s/连接整列读回 `task.logs`（单列 MB 级，BUSY 竞争的主要读放大源）。
        progressNode: task.progressNode,
      })
      .from(task)
      .where(eq(task.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  /** 底部状态栏那一格要的「本应用当前在跑的那个」（P3 §5 ADR §14 D1 的 4-B2）。
   *
   *  判据从**执行进程内存**换成库里那行：内存版只看得见自己那一片，host 执行的
   *  任务在 Next 的状态栏上是一格空白（排队数 0、在跑 null、耗时没有），而串行
   *  队列里用户最想知道的恰恰是「前面堵几个、当前这个跑了多久」。
   *  刻意**不带归属条件**：这一格统计的是「本应用」，两片的行都算。
   *  取最早的一条（`MAX_CONCURRENCY=1` 时最多一条；万一两侧各跑一条，显示的
   *  就是先开始的那个，与队列语义一致）。
   *
   *  `execPayload` 在这里是**有用的列**而不是大字段：状态栏的「主模型」由
   *  `primaryModelName()` 从提交时刻的图里认（UI/API 两种格式都支持），而库里
   *  只有这一份是执行侧一定会写的（`workflowSnapshot` 要到成功收口才落）。
   *  实测本机一条 raw 载荷约 18 KB、状态栏 2s 一轮，本地文件库承受得起；
   *  仍然不取 `logs` / `workflowSnapshot` 那两个 MB 级的列。
   *
   *  `createdAt` 只作 `claimedAt` 的**兜底**：本列是 4-B2 才加的，此前的 RUNNING
   *  行没有开始时刻，用提交时刻近似总好过让状态栏那一格空着（新写的 RUNNING 行
   *  一律带 `claimedAt`——领取与 `markRunning` / 首条进度帧都会定格它）。 */
  async findRunningForStatusBar(): Promise<{
    claimedAt: Date | null;
    createdAt: Date;
    execPayload: unknown;
    id: string;
    progress: number;
    progressNode: unknown;
    workflowName: string;
  } | null> {
    const rows = await db
      .select({
        id: task.id,
        workflowName: task.workflowName,
        progress: task.progress,
        progressNode: task.progressNode,
        claimedAt: task.claimedAt,
        createdAt: task.createdAt,
        execPayload: task.execPayload,
      })
      .from(task)
      .where(eq(task.status, "RUNNING"))
      .orderBy(task.createdAt)
      .limit(1);
    return rows[0] ?? null;
  }

  /** 本应用排队中的任务数（同样跨归属——见上，这一格答的是「前面还堵几个」）。 */
  async countQueuedForStatusBar(): Promise<number> {
    const rows = await db.select({ c: count() }).from(task).where(eq(task.status, "QUEUED"));
    return rows[0]?.c ?? 0;
  }

  // 以下 16 个方法各 delegate 一行到 `impl`；SQL 主体与 JSDoc（包括
  // `updateProgress` / `markRunning` 里 `notInArray(task.status, TERMINAL_STATES)`
  // 判据的完整解释、`finalizeSuccess` 的 workflowSnapshot 可选写、`finalizeFailure`
  // 的 validationErrors 归一、`replaceLogs` 的 `.catch(→undefined)` swallow、
  // reaper 两个 listStale 判据的 4 条件 AND 等等）都在
  // `./repository-task-impl.ts`。签名通过 `TaskRepoImpl["method"]` 反推、与
  // impl 单点绑定，避免两处漂移。
  updateProgress: TaskRepoImpl["updateProgress"] = (taskId, pct, node) =>
    impl.updateProgress(taskId, pct, node);

  markRunning: TaskRepoImpl["markRunning"] = (taskId, promptId) =>
    impl.markRunning(taskId, promptId);

  finalizeSuccess: TaskRepoImpl["finalizeSuccess"] = (taskId, data) =>
    impl.finalizeSuccess(taskId, data);

  finalizeSuccessWithImages: TaskRepoImpl["finalizeSuccessWithImages"] = (taskId, data, images) =>
    impl.finalizeSuccessWithImages(taskId, data, images);

  finalizeFailure: TaskRepoImpl["finalizeFailure"] = (taskId, error, validationErrors) =>
    impl.finalizeFailure(taskId, error, validationErrors);

  /** 宿主死亡后由回收器代收口它的排队行（ISSUE #4604）：归属例外的第二处，
   *  守卫只认 QUEUED+host，理由与边界见 impl 同名方法。 */
  finalizeHostQueuedFailure: TaskRepoImpl["finalizeHostQueuedFailure"] = (taskId, error) =>
    impl.finalizeHostQueuedFailure(taskId, error);

  cancel: TaskRepoImpl["cancel"] = (taskId) => impl.cancel(taskId);

  finalizeFromReaper: TaskRepoImpl["finalizeFromReaper"] = (taskId, status, error) =>
    impl.finalizeFromReaper(taskId, status, error);

  findStatusAndPromptById: TaskRepoImpl["findStatusAndPromptById"] = (taskId) =>
    impl.findStatusAndPromptById(taskId);

  replaceLogs: TaskRepoImpl["replaceLogs"] = (taskId, logs) => impl.replaceLogs(taskId, logs);

  replaceRawCli: TaskRepoImpl["replaceRawCli"] = (taskId, lines) =>
    impl.replaceRawCli(taskId, lines);

  findRawCli: TaskRepoImpl["findRawCli"] = (taskId) => impl.findRawCli(taskId);

  /* 任务日志增量三件套（#4605）：追加 / 按游标读尾段 / 重跑清场。SQL 主体与
   * 守卫口径见 `repository-task-impl.ts`，这里只 delegate（与上方 16 个方法同形）。 */
  appendLogs: TaskRepoImpl["appendLogs"] = (taskId, entries) => impl.appendLogs(taskId, entries);

  readLogsSince: TaskRepoImpl["readLogsSince"] = (taskId, afterSeq, limit) =>
    impl.readLogsSince(taskId, afterSeq, limit);

  readAllLogs: TaskRepoImpl["readAllLogs"] = (taskId) => impl.readAllLogs(taskId);

  resetLogs: TaskRepoImpl["resetLogs"] = (taskId) => impl.resetLogs(taskId);

  listQueuedIds: TaskRepoImpl["listQueuedIds"] = (owner, take) => impl.listQueuedIds(owner, take);

  /* 领取与载荷读也 delegate 进类（P3 §5 ADR §14 D1 第二刀）：此前只有 host 一条
   * pull，所以留在 impl 层「直接调 impl」；现在 Next 也是领取宿主，两侧都经由
   * `executor-dispatch` 拿同一份实现——也是该模块能保持 §18.4 第三类的条件
   * （它只依赖注入进来的仓储形状，不依赖 impl 的构造细节）。 */
  claimNextQueued: TaskRepoImpl["claimNextQueued"] = (mode, take) =>
    impl.claimNextQueued(mode, take);

  peekNextQueued: TaskRepoImpl["peekNextQueued"] = (mode) => impl.peekNextQueued(mode);

  /* 生图暂停（ISSUE #5055）：状态读写也走同一份 impl（host / inline 各自的
   * 仓储实例都带这两条，派发闸门因此两宿主同形）。 */
  getGenerationPauseState: TaskRepoImpl["getGenerationPauseState"] = () =>
    impl.getGenerationPauseState();

  setGenerationPaused: TaskRepoImpl["setGenerationPaused"] = (paused) =>
    impl.setGenerationPaused(paused);

  findExecJob: TaskRepoImpl["findExecJob"] = (taskId) => impl.findExecJob(taskId);

  listStaleUnownedQueued: TaskRepoImpl["listStaleUnownedQueued"] = (cutoff, take) =>
    impl.listStaleUnownedQueued(cutoff, take);

  listStaleRunning: TaskRepoImpl["listStaleRunning"] = (cutoff, take, owner) =>
    impl.listStaleRunning(cutoff, take, owner);

  /** 宿主片排队超时候选（ISSUE #4604）：与上一条死信扫描互补，按片捞、判活
   *  交回调用方（宿主心跳），见 impl 同名方法。 */
  listStaleQueued: TaskRepoImpl["listStaleQueued"] = (owner, cutoff, take) =>
    impl.listStaleQueued(owner, cutoff, take);

  createImages: TaskRepoImpl["createImages"] = (taskId, images) =>
    impl.createImages(taskId, images);
}

export const taskRepository = new TaskRepository();
