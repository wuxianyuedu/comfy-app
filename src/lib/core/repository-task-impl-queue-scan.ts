/* sequential-await: 逐条原子领取以保持队列顺序并避免并发重领 */
/**
 * `repository-task-impl-queue-scan.ts` — 「队列领取 / 孤儿扫描 / 产物落表」这一组
 * （#6444 从 `repository-task-impl.ts` 拆出；切分轴与 `-logs` 同形：拆的是职责，
 * 不是类型或行数）。`TaskRepoImpl` 的形状不变（主工厂 `...` 并入）。
 *
 * 这一组读写的是「队列与扫描」形态（按归属谓词领行、按 cutoff 扫孤儿、给产物落
 * TaskImage 行），彼此只共用 `ownedBy()`；留在主工厂里的那一组是「单条任务的执行
 * 写入」形态（`writeGuard` / `classifySkipped` / `claimStamp`）。
 */
import { and, desc, eq, inArray, isNotNull, isNull, lt, notInArray } from "drizzle-orm";

import {
  RENDER_FARM_CONFIG_ID,
  generationControl,
  GENERATION_CONTROL_ID,
  renderFarmConfig,
  task,
  taskImage,
} from "~/server/db/schema";
import {
  normalizeFarmQuotaPolicy,
  type FarmActiveTaskRow,
  type FarmCandidate,
  type FarmQuotaPolicy,
} from "~/lib/production/render-farm";

import {
  KNOWN_CLAIM_MODES,
  ownedBy,
  type TaskClaimMode,
  type GenerationPauseState,
  type TaskWriteOutcome,
} from "./repository-task-impl-ownership";
import type { TaskRepoDb } from "./repository-task-impl-types";

/* ── 队列领取 / 队首窥视 / 生图暂停闸 ────────────────────────────────── */
function queueOrder() {
  // FR-TM-07：优先级降序优先，其余沿用 sortOrder 升序 / createdAt / id。
  return [desc(task.priority), task.sortOrder, task.createdAt, task.id];
}

function createQueueClaimSection(db: TaskRepoDb) {
  /** 原子领一条：UPDATE 的 WHERE 直接含子查询与 status/归属守卫，两个宿主并发
   *  领取同一张表时最多只有一个能命中（原先先 SELECT 再 UPDATE 会让双方领到同一行）。 */
  async function claimOneQueued(mode: TaskClaimMode): Promise<string | null> {
    const candidates = db
      .select({ id: task.id })
      .from(task)
      .where(and(eq(task.status, "QUEUED"), ownedBy(mode)))
      .orderBy(...queueOrder())
      .limit(1);
    const claimed = await db
      .update(task)
      .set({
        status: "RUNNING",
        claimedBy: mode,
        // 领走即开始：这里是**无条件覆写**（不是 `claimStamp()` 的 COALESCE），
        // 因为一次领取就是新一轮执行的起点（崩溃后重领的行不该带着上一轮的时刻）。
        claimedAt: new Date(),
      })
      .where(and(inArray(task.id, candidates), eq(task.status, "QUEUED"), ownedBy(mode)))
      .returning({ id: task.id });
    return claimed[0]?.id ?? null;
  }

  return {
    /** 排队行的只读窥视（P3 §5 ADR §14 D1 的第二刀）：领取循环在「本进程现在还
     *  跑不动」时需要告诉用户它在等什么，而**不能**为此就把行领走（领了不跑正是
     *  这一刀要消灭的形态）。只取 id、按队列序、不改任何状态。
     *  队列序 = priority 降序 → sortOrder 升序 → createdAt / id。 */
    async listQueuedIds(scopeOwner: TaskClaimMode, take: number): Promise<Array<string>> {
      const rows = await db
        .select({ id: task.id })
        .from(task)
        .where(and(eq(task.status, "QUEUED"), ownedBy(scopeOwner)))
        .orderBy(...queueOrder())
        .limit(take);
      return rows.map((row) => row.id);
    },

    /** 队列候选（含归属用户 / 项目 / 优先级），供派发层做配额判决后再原子领取。 */
    async listQueuedCandidates(
      scopeOwner: TaskClaimMode,
      take: number,
    ): Promise<Array<FarmCandidate>> {
      const rows = await db
        .select({
          id: task.id,
          priority: task.priority,
          projectId: task.projectId,
          type: task.type,
          userId: task.userId,
        })
        .from(task)
        .where(and(eq(task.status, "QUEUED"), ownedBy(scopeOwner)))
        .orderBy(...queueOrder())
        .limit(take);
      return rows.map((row) => ({
        id: row.id,
        priority: row.priority,
        projectId: row.projectId ?? null,
        type: row.type,
        userId: row.userId,
      }));
    },

    /** 按 id 原子领取（配额选中候选后的落用）：已被其他宿主领走时返回 false。 */
    async claimQueuedById(taskId: string, mode: TaskClaimMode): Promise<boolean> {
      const claimed = await db
        .update(task)
        .set({ status: "RUNNING", claimedBy: mode, claimedAt: new Date() })
        .where(and(eq(task.id, taskId), eq(task.status, "QUEUED"), ownedBy(mode)))
        .returning({ id: task.id });
      return claimed.length > 0;
    },

    /** 当前 RUNNING 任务的归属行（算项目 / 用户 / 全局配额用量）。 */
    async listActiveTaskOwners(): Promise<Array<FarmActiveTaskRow>> {
      const rows = await db
        .select({ projectId: task.projectId, userId: task.userId })
        .from(task)
        .where(eq(task.status, "RUNNING"));
      return rows.map((row) => ({ projectId: row.projectId ?? null, userId: row.userId }));
    },

    /** 读 Render Farm 配额配置（单行表；缺行 → 空策略）。 */
    async getFarmQuotaPolicy(): Promise<FarmQuotaPolicy> {
      const rows = await db
        .select({ quota: renderFarmConfig.quota })
        .from(renderFarmConfig)
        .where(eq(renderFarmConfig.id, RENDER_FARM_CONFIG_ID))
        .limit(1);
      return normalizeFarmQuotaPolicy(rows[0]?.quota);
    },

    /**
     * 队列领取（P3 §5 ADR §6/§7 Phase 3-A）：逐条执行原子
     * `UPDATE ... WHERE id = (SELECT ... ORDER BY ... LIMIT 1) AND status='QUEUED' RETURNING id`。
     *
     * 排序口径只有这一处真相：priority 降序 → sortOrder 升序（「提前执行」把值改小），
     * 同值仍按 createdAt / id 决胜——提交时刻不因重排而被篡改。
     *
     * 原子性由 SQLite 单写语句 + 子查询同语句求值保证：inline/host 与多台机器上的
     * 多个 host 领取方各自最多领走互不重叠的行；不再先 SELECT 再 UPDATE（那会让并发
     * 双方同时命中同一个候选，造成同一镜头被两个宿主重跑）。
     *
     * 归属谓词跟 ADR §6：host 只领显式 `'host'` 的行；inline 领 NULL（历史行与
     * 未带归属的建行）与 `'inline'`。领取时把 `claimedBy` 覆写为 `mode`，NULL
     * 行由此转为显式归属；reaper 分片（`listStale*` 的 `owner`）用同一归属谓词。
     */
    async claimNextQueued(mode: TaskClaimMode, take: number): Promise<Array<string>> {
      const claimed: Array<string> = [];
      for (let i = 0; i < Math.max(0, Math.floor(take)); i += 1) {
        const id = await claimOneQueued(mode);
        if (id === null) {
          break;
        }
        claimed.push(id);
      }
      return claimed;
    },

    /** 看一眼队首（**不领取**）：生图暂停闸用它判断「下一条
     *  是不是生图任务」再决定这一拍领不领。与 `claimNextQueued` 同一归属谓词、
     *  同一队列序，只是不写 RUNNING。 */
    async peekNextQueued(mode: TaskClaimMode): Promise<{ id: string; type: string } | null> {
      const rows = await db
        .select({ id: task.id, type: task.type })
        .from(task)
        .where(and(eq(task.status, "QUEUED"), ownedBy(mode)))
        .orderBy(...queueOrder())
        .limit(1);
      return rows[0] ?? null;
    },

    /** 本应用尚未收口的任务行上记下的 ComfyUI prompt_id：给 `/queue` 区分
     *  「本应用提交的」与「外部任务（comfy-mcp / ComfyUI 原生界面直投）」用。
     *  只取 promptId 一列，不拉载荷与日志。 */
    async listActivePromptIds(): Promise<Array<string>> {
      const rows = await db
        .select({ promptId: task.promptId })
        .from(task)
        .where(and(inArray(task.status, ["QUEUED", "RUNNING"]), isNotNull(task.promptId)));
      return rows
        .map((row) => row.promptId)
        .filter((id): id is string => typeof id === "string" && id !== "");
    },

    /** 生图暂停状态：单行表，没行 = 未暂停。派发闸门每拍读一次
     *  （单键点查，量可忽略）；应用重启后仍是库里那份，直到显式恢复。 */
    async getGenerationPauseState(): Promise<GenerationPauseState> {
      const rows = await db
        .select({
          paused: generationControl.paused,
          pausedAt: generationControl.pausedAt,
        })
        .from(generationControl)
        .where(eq(generationControl.id, GENERATION_CONTROL_ID))
        .limit(1);
      const row = rows[0];
      return row === undefined
        ? { paused: false, pausedAt: null }
        : { paused: row.paused, pausedAt: row.pausedAt };
    },

    /** 写生图暂停状态（upsert 单行）：暂停记时刻，恢复清掉。 */
    async setGenerationPaused(paused: boolean): Promise<GenerationPauseState> {
      const now = new Date();
      const pausedAt = paused ? now : null;
      await db
        .insert(generationControl)
        .values({ id: GENERATION_CONTROL_ID, paused, pausedAt, updatedAt: now })
        .onConflictDoUpdate({
          target: generationControl.id,
          set: { paused, pausedAt, updatedAt: now },
        });
      return { paused, pausedAt };
    },
  };
}

/* ── 宿主领取载荷的读取 / 排队行孤儿扫描 / 宿主排队行收口 ─────────────── */
function createQueueStaleScanSection(db: TaskRepoDb, owner: TaskClaimMode) {
  return {
    /** host 领取后重建 Job 的行读（P3 §5 ADR §13-3B1 决定 1）：执行载荷取
     *  `execPayload`（提交时刻的 RAW 原件）、覆盖项取 `params.workflowInputs`，
     *  **不经 workflowName 回查模板**——模板被改/删不影响在队任务执行提交时的图。
     *  找不到行返回 null（行已被回收/删除，调用方跳过并记日志即可）。
     *
     *  带归属条件是刻意的：这条读出来的就是**要交给 ComfyUI 执行的图**，跨片读到
     *  别人的载荷（比如误把 inline 的 id 递进 host 的 tick）等于替别的宿主起跑。 */
    async findExecJob(taskId: string): Promise<{
      execPayload: unknown;
      params: unknown;
      workflowName: string;
    } | null> {
      const rows = await db
        .select({
          workflowName: task.workflowName,
          execPayload: task.execPayload,
          params: task.params,
        })
        .from(task)
        .where(and(eq(task.id, taskId), ownedBy(owner)))
        .limit(1);
      return rows[0] ?? null;
    },

    /** reaper 扫**死信** QUEUED 行（P3 §5 ADR §14 D1 第二刀起的口径）：QUEUED +
     *  `finishedAt IS NULL` + `createdAt < cutoff` + `promptId IS NULL` +
     *  **不属于任何已知归属片**。前四条不变，第五条从 `ownedBy(owner)` 换成它的补集：
     *  pull 模型（ADR §14 D1 第二刀）下「`QUEUED` 且无 `promptId`」只剩一个意思——
     *  **还没被领**（等槽 / 等宿主起来 / 等 ComfyUI 就绪），那是健康的等待态，归领取
     *  循环负责，不是回收器该判死的形状。这条规则原先针对的形态（raw 路径在 POST 给
     *  ComfyUI 之前不翻 `RUNNING`、不写 `promptId`）已随「唯一提交实现 = comfy-cli +
     *  领取即单语句原子翻 `RUNNING`」消失，留着它反而会先把新宿主 boot 第一拍还没来的
     *  遗留行判成失败（实测：boot 诊断数出 `hostShardQueued=1`，1.4s 后同一行 FAILED）。
     *  NULL 归 inline（见 `ownedBy`），所以只有「写着归属、却不在这两个值上」的行才算
     *  无主——正常数据永远不匹配，本条因此退成畸形行的兜底出口。 */
    async listStaleUnownedQueued(
      cutoff: Date,
      take: number,
    ): Promise<
      Array<{
        claimedBy: string;
        createdAt: Date;
        id: string;
        workflowName: string;
      }>
    > {
      const rows = await db
        .select({
          id: task.id,
          createdAt: task.createdAt,
          workflowName: task.workflowName,
          /* 判死原因要把那个「没人领的归属值」说出来：用户重跑救不了它，能救的是
           *  把 `COMFY_EXECUTOR` 配回有宿主在跑的那一侧。 */
          claimedBy: task.claimedBy,
        })
        .from(task)
        .where(
          and(
            eq(task.status, "QUEUED"),
            isNull(task.finishedAt),
            lt(task.createdAt, cutoff),
            isNull(task.promptId),
            isNotNull(task.claimedBy),
            notInArray(task.claimedBy, KNOWN_CLAIM_MODES),
          ),
        )
        .limit(take);
      /* 谓词里已有 `claimedBy IS NOT NULL`，但 drizzle 不会据此把投影收窄成非空：
       * 这里按运行期判型，读侧（把陌生归属值写进用户可见的判死原因）不必再判空。 */
      const claimedRows: Array<{
        claimedBy: string;
        createdAt: Date;
        id: string;
        workflowName: string;
      }> = [];
      for (const row of rows) {
        if (typeof row.claimedBy !== "string") {
          continue;
        }
        claimedRows.push({
          id: row.id,
          createdAt: row.createdAt,
          workflowName: row.workflowName,
          claimedBy: row.claimedBy,
        });
      }
      return claimedRows;
    },

    /** reaper 扫「宿主片排队超时」行：QUEUED + 未收口 + 年龄过
     *  cutoff + 归属 = 指定片。与上一条（`listStaleUnownedQueued`）互补：那条管
     *  「写着不认识的归属值」的畸形行，这条管「归属合法、但那一片已经没有活宿主」
     *  的等待行——本片排队行从死信判据里放出来（它们通常是健康等待），
     *  「宿主是否还活着」的判定交回调用方（reaper 按宿主心跳判），这里只负责把
     *  候选行按片捞出来。 */
    async listStaleQueued(
      scopeOwner: TaskClaimMode,
      cutoff: Date,
      take: number,
    ): Promise<
      Array<{
        createdAt: Date;
        id: string;
        workflowName: string;
      }>
    > {
      return db
        .select({
          id: task.id,
          createdAt: task.createdAt,
          workflowName: task.workflowName,
        })
        .from(task)
        .where(
          and(
            eq(task.status, "QUEUED"),
            isNull(task.finishedAt),
            lt(task.createdAt, cutoff),
            ownedBy(scopeOwner),
          ),
        )
        .limit(take);
    },

    /** 宿主死亡后由回收器**代宿主**收口它的排队行——归属例外的
     *  第二处（第一处是 `cancel`）：死宿主不能自己收口，而它的 QUEUED 行
     *  在死信判据的口径里被刻意排除在外（「本片排队行归领取循环管」），
     *  不在这里开一个窄口就永远没有用户可见出口。守卫刻意收窄到这次要救的形状：
     *  `status='QUEUED'` 且 `claimedBy='host'`——inline 片与已进 RUNNING 的行
     *  一个都碰不到；行还停在 `QUEUED` 本身就保证未终态，不必再叠 notInArray。 */
    async finalizeHostQueuedFailure(taskId: string, error: string): Promise<TaskWriteOutcome> {
      const updated = await db
        .update(task)
        .set({ status: "FAILED", error, finishedAt: new Date() })
        .where(and(eq(task.id, taskId), eq(task.status, "QUEUED"), eq(task.claimedBy, "host")))
        .returning({ id: task.id });
      if (updated.length > 0) {
        return "written";
      }
      /* 输掉的那一次读数要能区分「已被收口」与「不归宿主片」：本守卫只认
       * QUEUED+host，没命中时按行现值分类，读侧（日志）不必猜。 */
      const rows = await db
        .select({ status: task.status, claimedBy: task.claimedBy })
        .from(task)
        .where(eq(task.id, taskId))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return "skipped-missing";
      }
      if (row.claimedBy !== "host") {
        return "skipped-not-owned";
      }
      return "skipped-terminal";
    },
  };
}

/* ── RUNNING 孤儿扫描 / 产物落表 ─────────────────────────────────────── */
function createQueueRunningAndImagesSection(db: TaskRepoDb) {
  return {
    /** reaper 扫 RUNNING 孤儿（**不再要求 `promptId` 非空**）：
     *  曾经带一条 `promptId IS NOT NULL`，于是「已被领取、但 comfy-cli 还没把
     *  `prompt_id` 回传落库」的 RUNNING 行两边都不匹配——`listStaleUnownedQueued` 只要
     *  `QUEUED`、本条不要空 promptId——宿主在那段窗口里崩溃就再没有任何回收兜底，
     *  界面永久停「生成中」。现在这类行也交出来，由判决侧按「本进程是否还认领它」
     *  定夺（`reaper.ts` 的 `isTaskClaimedInProcess` + 两轮观察）。 */
    async listStaleRunning(
      cutoff: Date,
      take: number,
      scopeOwner: TaskClaimMode = "inline",
    ): Promise<
      Array<{
        createdAt: Date;
        id: string;
        promptId: string | null;
        workflowName: string;
      }>
    > {
      return db
        .select({
          id: task.id,
          promptId: task.promptId,
          createdAt: task.createdAt,
          workflowName: task.workflowName,
        })
        .from(task)
        .where(
          and(
            eq(task.status, "RUNNING"),
            isNull(task.finishedAt),
            lt(task.createdAt, cutoff),
            ownedBy(scopeOwner),
          ),
        )
        .limit(take);
    },

    /** executor-finalize 成功后落 TaskImage 行（含封面/排序/媒体类型/种子/尺寸）。
     *  `width` / `height` 缺省时存 null（非图像类没有语义尺寸）。 */
    async createImages(
      taskId: string,
      images: Array<{
        height?: number | null;
        isCover: boolean;
        localPath: string;
        mediaType: string;
        seed: string | null;
        sortIndex: number;
        width?: number | null;
      }>,
    ): Promise<void> {
      await db.insert(taskImage).values(
        images.map((im) => ({
          taskId,
          localPath: im.localPath,
          sortIndex: im.sortIndex,
          isCover: im.isCover,
          mediaType: im.mediaType,
          seed: im.seed,
          width: im.width ?? null,
          height: im.height ?? null,
        })),
      );
    },

    /** 人工评分 / 收藏写回一张产物图。rating 给 null = 清除评分；
     *  favorite 必给布尔。行按 id 命中；不命中（0 行更新）不报错，由调用方
     *  决定要不要把「图不存在」说给用户。 */

    /** 按 id 读一张产物图（连带 task 的归属 userId 做归属校验）；不存在 → null。 */
  };
}

export function createQueueScanSection(db: TaskRepoDb, owner: TaskClaimMode) {
  return {
    ...createQueueClaimSection(db),
    ...createQueueStaleScanSection(db, owner),
    ...createQueueRunningAndImagesSection(db),
  };
}
/**
 * 17 个 exec-chain 方法的实现工厂（全部 delegate 自 class；原本「host 独占 pull」
 * 的 `claimNextQueued` / `findExecJob` 在 §14 D1 第二刀之后也进了类——Next 现在
 * 同样是领取宿主，两侧共用同一条 `executor-dispatch`）。4-B2 加了 `replaceRawCli`
 * / `findRawCli` 两条，并让 `claimedAt` 在三处写入（领取、`markRunning`、进度帧）；
 * 4-B3 加 `listQueuedIds`（只读窥视排队行，用于「在等什么」的提示与广播）。
 * 其中「领取 / 孤儿扫描 / 产物落表」那五条由上面的 `createQueueScanSection` 构造、
 * 在这里 `...` 并进同一个返回对象——拆的是函数不是文件，`TaskRepoImpl` 的形状不变。
 *
 * Next 侧：`createTaskRepoImpl(db, { owner: "inline" })`（`repository-task.ts`
 * 模块顶层，`db` 来自 `~/lib/db`）；host 侧：`createTaskRepoImpl(drizzle(
 * createClient({url: "file:./db.sqlite"})), { owner: "host" })`——同一份 SQL、
 * 两种客户端注入，加上各自的归属声明。
 *
 * `owner` 是**构造期声明**而不是逐调用点传参：一条行的归属只能由写它的那个宿主
 * 声明，漏传比错传更危险（默认成 inline 会让 host 悄悄改写别人的行），所以形参
 * 故意做成必填。
 *
 * `TaskRepoDb` 是结构最小约束（见 `./repository-task-impl-types`），只锁本
 * 文件用到的 `.select()/.update()/.insert()` 三条 builder；sqlite-proxy（运行时
 * node:sqlite）与 better-sqlite3 两种 adapter 都天然满足，测试里
 * 可以直接把 `createTestDb()` 传进来（走 `as unknown as TaskRepoDb` 一次性断言）。
 */
