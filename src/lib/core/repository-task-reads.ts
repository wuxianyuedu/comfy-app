/**
 * `repository-task-reads.ts` — Task 仓储的**只读读侧**（#6444 从 `repository-task.ts` 拆出）。
 *
 * 五个计数 / 汇总口径（历史页总数、状态计数、今日计数、排队位次、总览聚合）原本长在
 * `TaskRepository` 类里；它们只用 `db` 与 drizzle builder，不需要 `this`，所以按既有
 * 「工厂 + 段对象」形态搬出来（同 `repository-task-impl` 的 `createQueueScanSection`）：
 * 类里留一份 delegate，调用方视角不动。
 */

import { and, asc, count, desc, eq, gte, inArray, sql } from "drizzle-orm";

import { task } from "~/server/db/schema";
import { taskListWhere } from "./repository-task-filter";

import type { TaskRepoDb } from "./repository-task-impl-types";

/** 段工厂产出的读侧形状：类里用 `Parameters` / `ReturnType` 反推签名并委托。 */
export type TaskReads = ReturnType<typeof createTaskReadsSection>;

/** 计数族的段工厂：每个方法只读，返回形状与类里的方法逐字相同。 */
export function createTaskReadsSection(db: TaskRepoDb) {
  return {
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
      const rows = await db
        .select({ count: sql<number>`count(*)` })
        .from(task)
        .where(taskListWhere(userId, opts));
      return Number(rows[0]?.count ?? 0);
    },

    /** 按状态分组的行数（历史页状态筛选枚上的真实计数，服务端 GROUP BY，
     *  与 listByUser 同一套过滤）——不是「已拉取的行」的计数。 */
    async countByStatusByUser(
      userId: string,
      opts?: {
        dateFrom?: string | undefined;
        dateTo?: string | undefined;
        projectId?: string | undefined;
        q?: string | undefined;
        statusList?: Array<string> | undefined;
      },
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
    },

    /** 一次 GROUP BY 同时取总数、按状态计数、今日按状态计数（#5124）。
     *
     *  此前调用方并行发三条 COUNT 查询：总数与状态计数的 WHERE 完全相同，
     *  今日计数只是多一个 createdAt 下界；三条扫的是同一张表，白付两遍聚合。
     *  返回的 `total` 由分组求和得到，与单独的 count(*) 逐字等价。 */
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
        const rowCount = Number(row.count);
        statusCounts[row.status] = rowCount;
        total += rowCount;
        const todayCount = Number(row.todayCount);
        if (todayCount > 0) {
          todayCounts[row.status] = todayCount;
        }
      }
      return { statusCounts, todayCounts, total };
    },

    /** 完整排队队列的提交顺序；位次不依赖列表当前加载到第几页。 */
    async queuedPositionsByUser(userId: string): Promise<Map<string, number>> {
      const rows = await db
        .select({ id: task.id })
        .from(task)
        .where(and(eq(task.userId, userId), eq(task.status, "QUEUED")))
        .orderBy(desc(task.priority), asc(task.sortOrder), asc(task.createdAt), asc(task.id));
      return new Map(rows.map((row, index) => [row.id, index + 1]));
    },

    /** 队列概览：进行中数量与按真实结束时刻统计的今日终态数量。 */
    async summaryByUser(
      userId: string,
      todayStartedAt: Date,
    ): Promise<{ failedToday: number; queued: number; running: number; succeededToday: number }> {
      const today = todayStartedAt.toISOString();
      const rows = await db
        .select({
          failedToday: sql<number>`count(*) filter (where ${task.status} in ('FAILED', 'TIMEOUT') and ${task.finishedAt} >= ${today})`,
          queued: sql<number>`count(*) filter (where ${task.status} not in ('RUNNING', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED'))`,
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
    },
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
    },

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
    },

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
    },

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
    },

    /** 本应用排队中的任务数（同样跨归属——见上，这一格答的是「前面还堵几个」）。 */
    async countQueuedForStatusBar(): Promise<number> {
      const rows = await db.select({ c: count() }).from(task).where(eq(task.status, "QUEUED"));
      return rows[0]?.c ?? 0;
    },
  };
}
