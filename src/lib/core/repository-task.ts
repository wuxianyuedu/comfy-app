/**
 * `repository-task.ts` — Task 业务仓储（Drizzle 版）
 * @module core/repository-task — Task 业务仓储（Drizzle 版）
 */
import "server-only";
import { db } from "~/lib/db";
import { isRecord } from "~/lib/is-record";
import { task, taskImage, parseJsonColumn, type Task, type TaskImage } from "~/server/db/schema";
import { NotFoundError } from "./errors";
import { DrizzleRepository, type TaskWithCover } from "./repository-base";
import { eq, and, inArray, notInArray, desc, asc, sql } from "drizzle-orm";
import { createTaskRepoImpl, type TaskRepoImpl } from "./repository-task-impl";
import { firstRowOfExisting } from "./repository-row";
import { isTerminalTaskStatus, TERMINAL_TASK_STATUSES } from "~/lib/task-state";

export { HEAVY_TASK_COLUMNS, taskCardColumns } from "./repository-task-card";

export type { HeavyTaskColumns, TaskCardRow } from "./repository-task-card";
import { taskCardColumns, type TaskCardRow } from "./repository-task-card";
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
  return isRecord(value) && typeof value["limit"] === "function";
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

import { taskListOrderBy, taskListWhere } from "./repository-task-filter";
import { createTaskReadsSection, type TaskReads } from "./repository-task-reads";
import { createTaskWritesSection, type TaskWrites } from "./repository-task-writes";

export class TaskRepository extends DrizzleRepository<Task> {
  constructor() {
    super(task, task.id);
  }

  /* 只读读侧的段工厂（#6444 拆件）：计数 / 汇总五件的实现在同目录的
   * `repository-task-reads.ts`，类里只留签名与委托。 */
  private readonly reads = createTaskReadsSection(db);

  /* 建行两件的段工厂（#6444 拆件）：实现在 `repository-task-writes.ts`。 */
  private readonly writes = createTaskWritesSection(db);

  /** 终态总数（历史页「已加载 X / 总数 Y」的总数）：与 listByUser 同一套过滤，
   *  只数行数，不拉行。 */
  /* 计数与汇总五件（#6444 拆件）：实际 SQL 与逐条注释在
   * `repository-task-reads.ts` 的段工厂里，这里只留同一份签名 + 一行委托。 */
  async countByUser(
    userId: string,
    opts?: {
      dateFrom?: string | undefined;
      dateTo?: string | undefined;
      projectId?: string | undefined;
      q?: string | undefined;
      statusList?: Array<string> | undefined;
    },
  ): Promise<number> {
    return this.reads.countByUser(userId, opts);
  }

  async countByStatusByUser(
    userId: string,
    opts?: {
      dateFrom?: string | undefined;
      dateTo?: string | undefined;
      projectId?: string | undefined;
      q?: string | undefined;
      statusList?: Array<string> | undefined;
    },
    since?: Date,
  ): Promise<Record<string, number>> {
    return this.reads.countByStatusByUser(userId, opts, since);
  }

  async countStatusesWithToday(
    userId: string,
    opts: {
      dateFrom?: string | undefined;
      dateTo?: string | undefined;
      projectId?: string | undefined;
      q?: string | undefined;
      statusList?: Array<string> | undefined;
    },
    todayStart: Date,
  ): Promise<{
    statusCounts: Record<string, number>;
    todayCounts: Record<string, number>;
    total: number;
  }> {
    return this.reads.countStatusesWithToday(userId, opts, todayStart);
  }

  async queuedPositionsByUser(userId: string): Promise<Map<string, number>> {
    return this.reads.queuedPositionsByUser(userId);
  }

  async summaryByUser(
    userId: string,
    todayStartedAt: Date,
  ): Promise<{ failedToday: number; queued: number; running: number; succeededToday: number }> {
    return this.reads.summaryByUser(userId, todayStartedAt);
  }

  /* 建行两件（#6444 拆件）：SQL 与逐条注释在 `repository-task-writes.ts`。 */
  async createQueued(
    ...args: Parameters<TaskWrites["createQueued"]>
  ): ReturnType<TaskWrites["createQueued"]> {
    return this.writes.createQueued(...args);
  }

  async createQueuedForShotIfNoActive(
    ...args: Parameters<TaskWrites["createQueuedForShotIfNoActive"]>
  ): ReturnType<TaskWrites["createQueuedForShotIfNoActive"]> {
    return this.writes.createQueuedForShotIfNoActive(...args);
  }

  async listByUser(
    userId: string,
    opts: {
      activityOrder?: "newest" | "oldest";
      dateFrom?: string;
      dateTo?: string;
      includeImages: true;
      projectId?: string;
      q?: string;
      skip?: number;
      statusList?: Array<string>;
      take?: number;
    },
  ): Promise<Array<TaskCardRow & { images: Array<TaskImage> }>>;
  async listByUser(
    userId: string,
    opts?: {
      activityOrder?: "newest" | "oldest" | undefined;
      dateFrom?: string | undefined;
      dateTo?: string | undefined;
      includeImages?: boolean;
      projectId?: string | undefined;
      q?: string;
      skip?: number;
      statusList?: Array<string>;
      take?: number;
    },
  ): Promise<Array<Task>>;
  async listByUser(
    userId: string,
    opts?: {
      activityOrder?: "newest" | "oldest";
      dateFrom?: string;
      dateTo?: string;
      includeImages?: boolean;
      projectId?: string;
      q?: string;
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

  /* 重排排队（#6444 拆件）：比较与事务都在 `repository-task-writes.ts`。 */
  async reorderQueuedForUser(
    ...args: Parameters<TaskWrites["reorderQueuedForUser"]>
  ): ReturnType<TaskWrites["reorderQueuedForUser"]> {
    return this.writes.reorderQueuedForUser(...args);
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
      isRecord(existing.params) && !Array.isArray(existing.params) ? { ...existing.params } : {};
    await db
      .update(task)
      .set({
        params: parseJsonColumn(
          "task.params",
          { ...base, retriedAt: new Date().toISOString(), retriedTaskId: retryTaskId },
          id,
        ),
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
  /* 执行进度 / SSE 快照 / 状态栏三件（#6444 拆件）：实际 SQL 与逐条注释在
   * `repository-task-reads.ts` 的段工厂里。签名用 `Parameters` 反推，与段对象
   * 单点绑定（同本类下方 delegating 那 16 个方法的做法），避免两处漂移。 */
  async findExecutionProgress(
    ...args: Parameters<TaskReads["findExecutionProgress"]>
  ): ReturnType<TaskReads["findExecutionProgress"]> {
    return this.reads.findExecutionProgress(...args);
  }

  async findExecutionProgressMany(
    ...args: Parameters<TaskReads["findExecutionProgressMany"]>
  ): ReturnType<TaskReads["findExecutionProgressMany"]> {
    return this.reads.findExecutionProgressMany(...args);
  }

  async findSseSnapshot(
    ...args: Parameters<TaskReads["findSseSnapshot"]>
  ): ReturnType<TaskReads["findSseSnapshot"]> {
    return this.reads.findSseSnapshot(...args);
  }

  async findRunningForStatusBar(): ReturnType<TaskReads["findRunningForStatusBar"]> {
    return this.reads.findRunningForStatusBar();
  }

  async countQueuedForStatusBar(): ReturnType<TaskReads["countQueuedForStatusBar"]> {
    return this.reads.countQueuedForStatusBar();
  }
  listActivePromptIds: TaskRepoImpl["listActivePromptIds"] = () => impl.listActivePromptIds();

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
  finalizeTimeout: TaskRepoImpl["finalizeTimeout"] = impl.finalizeTimeout;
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
