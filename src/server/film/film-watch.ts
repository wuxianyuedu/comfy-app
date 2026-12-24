/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ── 成片监看（#4595 拆分自 orchestrator.ts，文件行数硬闸）──────────
// 职责：GENERATING 影片的无响应看门狗轮询、超时收口（撤在飞任务 + 落失败）、
// 进程重启后的恢复扫描。方向单向：本模块 → compose-film / film-log / 仓储；
// orchestrator 只 import watchFilm 并原样再导出 resumeStalledFilms（外部导入路径不变）。
import "server-only";
import { db } from "~/lib/db";
import { filmRepository, filmShotRepository, taskRepository } from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import { isSchemaReady } from "~/lib/db-schema-ready";
import { cancelTask } from "~/lib/comfyui/enqueue";
import { sleep } from "~/lib/with-timeout";
import { errorText } from "~/lib/error-message";
import { asRecord } from "~/lib/is-record";
import { FILM_WATCH_READ } from "~/lib/retry-policy";
import { runWithSqliteBusyRetry } from "~/lib/sqlite/sqlite-busy-retry";
import { isSqliteBusyError, sqliteAwareErrorText } from "~/lib/sqlite/sqlite-error";
import type { ShotStatus } from "~/lib/film/film-status";
import { classifyShotVideoFailure, shotVideoFailurePatch } from "~/lib/film/video-retry";
import {
  FILM_WATCH_BASE_MAX_ITER as WATCH_BASE_MAX_ITER,
  FILM_WATCH_PER_SHOT_ITER as WATCH_PER_SHOT_ITER,
  FILM_WATCH_TICK_MS as WATCH_POLL_MS,
} from "~/lib/film/film-wait";
import { appendFilmLog } from "./film-log";
import { syncShotAudio } from "./audio-task";
import { composeFilm } from "./compose-film";

function isResultImages(v: unknown): v is Array<{ localPath?: string; mediaType?: unknown }> {
  return Array.isArray(v);
}

// ── watch + update ──────────────────────────────────────────
/* 监看循环的预算常量。写在一起是因为**给用户看的预算文案必须与判据同源**。
 * 旧口径是「240 轮固定总预算（16 分钟）」，与镜头数无关——本地串行队列下
 * 多镜头的正常生成必被误判「生成超时」，且超时只改影片状态、不撤在飞任务
 * （#4595）。新口径两档：
 * · **无响应看门狗**：连续 WATCH_IDLE_MAX_ITER 轮「镜头状态分布与进度总和
 *   零变化」才判超时——健康的长任务每拍都有进展，不会被这把尺误伤；
 * · **绝对上限**：底仓 + 每镜一档，兜「进度在两档间抖动」这类永不静止的
 *   病态循环，保证收口必然到达。 */
const WATCH_IDLE_MAX_ITER = 900;
const WATCH_IDLE_MIN = Math.round((WATCH_POLL_MS * WATCH_IDLE_MAX_ITER) / 60_000);

/** 超时收口（#4595）：与 cancelFilm 同款的补偿——先逐个撤在飞任务，再同一事务
 * 把活跃镜头与影片都落失败。原先只 markFailed 影片：在飞任务继续占住唯一执行槽
 * （期间全应用一切生成排队）、镜头行永远停在 QUEUED/RUNNING，而 startFilm 只领
 * IDLE 镜头 ⇒ 用户连重跑的入口都没有。 */
async function timeoutFinish(id: string, detail: string): Promise<void> {
  const active = await filmShotRepository.listActiveWithTask(id);
  for (const s of active) {
    if (s.taskId !== null && s.taskId !== "") {
      await cancelTask(s.taskId).catch((cancelError: unknown) => {
        /* 补偿取消失败要看得见（范式同 #4254 / #4269）：任务仍会在 ComfyUI 侧执行。 */
        logger.warn(
          `[film] 超时收口取消任务失败（task=${s.taskId}）：${errorText(cancelError, "补偿取消失败")}`,
        );
      });
    }
  }
  await db.transaction(
    async (tx) => {
      await filmShotRepository.markAllActiveFailed(id, tx);
      await filmRepository.markFailed(id, detail, tx);
    },
    { behavior: "immediate" },
  );
  for (const s of active) {
    await filmShotRepository.patchParams(
      s.id,
      shotVideoFailurePatch({ nonRetryable: false, reason: detail }),
    );
  }
  await appendFilmLog(
    id,
    "error",
    `${detail}。在飞任务已撤、未完成镜头已落失败：到影片详情再点「开始生成」，只重跑没完成的镜头。`,
  );
}

/* **监看在飞表**（跨模块实例）：`watchFilm` 是被 `void` 起的常驻循环，dev 热重启不杀旧 promise 链，
 * 新实例又会被 boot 扫描起一条 ⇒ 同一部影片两个监看同时写进度、都调 `composeFilm`（`markComposing`
 * 无条件写）⇒ 被 ffmpeg 合成两次。所以必须放在跨 HMR 仍活着的地方。键名带版本号是既定的坑：`??=`
 * 只认键名，不会给旧单例补字段（同 `runner-state`）。 */
declare global {
  var filmWatchInFlight_v1: Map<string, Promise<void>> | undefined;
}

function inFlightFilms(): Map<string, Promise<void>> {
  globalThis.filmWatchInFlight_v1 ??= new Map<string, Promise<void>>();
  return globalThis.filmWatchInFlight_v1;
}

/** 监看一部影片直到出片 / 判失败；同一部影片在本进程内**至多一条**循环。
 *
 *  「取消后立刻重新开始」的交接（ISSUE #3867）：旧循环要等下一拍轮询才发现
 *  CANCELLED 退场，此时新 startFilm 的监看若直接早退，旧循环退场后就**没有
 *  任何人**在监看这部重新置为 GENERATING 的影片——进度永停、不合成也不判
 *  失败，只能等进程重启被恢复扫描捡回。改为「等旧循环退场 → 重读状态 →
 *  仍 GENERATING 才起新循环」的交接语义。 */
export async function watchFilm(
  id: string,
  opts: { resumed?: boolean; skipCompose?: boolean } = {},
): Promise<void> {
  const inFlight = inFlightFilms();
  const previous = inFlight.get(id);
  if (previous) {
    await previous.catch(() => undefined);
    /* 交接重读失败（DB 撞锁等）只让位退场，不把 rejection 冒给调用点（#4220）：
     * 本条循环不起最坏也只是影片停在 GENERATING，boot 恢复扫描会接回；
     * 让 rejection 打崩进程的代价不成比例。 */
    try {
      const film = await filmRepository.findById(id);
      if (film?.status !== "GENERATING") {
        return;
      }
    } catch (error) {
      logger.warn(`[film] ${errorText(error, "监看交接重读失败，本条循环让位")}`);
      return;
    }
  }
  if (inFlightFilms().has(id)) {
    /* 等旧循环退场期间，别的调用方已经起新循环：让位。 */
    return;
  }
  const loop = watchLoop(id, opts)
    .catch(async (error: unknown) => {
      /* 监看循环的任何 rejection 都就地收口（ISSUE #4216）：这是 `void` 起的
       * 常驻后台链，冒出去就是 unhandledRejection（进程级事故，#4146 那类
       * 「服务莫名断开」的又一来源）。失败要让用户看见：影片日志记 error、
       * 影片判 FAILED（不留 GENERATING 假活）。收口自身可能正踩在故障路径上
       * （DB BUSY / 磁盘），再各兜一层，不让收口自己变成新的漏网口。 */
      const detail = sqliteAwareErrorText(error, "成片监看循环异常终止");
      /* 读失败 ≠ 任务失败（ISSUE #5146）：SQLite 锁族是瞬时冲突，重试穷尽后
       * 只留日志、不判影片 FAILED —— 在飞镜头还有任务在跑，监看是唯一收口者，
       * 一判死那些产物就没人回收。清在飞表交给 boot 扫描接回（见下方 finally）。 */
      const transientLock = isSqliteBusyError(error);
      logger.error(`[film] 监看循环异常终止（film=${id}）：${detail}`);
      try {
        await appendFilmLog(
          id,
          "error",
          transientLock
            ? `监看读库遇到瞬时锁冲突，本条监看退场，重启恢复扫描会接回：${detail}`
            : `监看循环异常终止：${detail}`,
        );
      } catch {
        /* catch-ignore: 日志路径本身失败时不再冒泡 */
      }
      if (!transientLock) {
        try {
          await filmRepository.markFailed(id, detail);
        } catch {
          /* catch-ignore: 与相邻 catch 同一忽略原因，不影响主流程 */
        }
      }
    })
    .finally(() => {
      if (inFlightFilms().get(id) === loop) {
        inFlightFilms().delete(id);
      }
    });
  inFlightFilms().set(id, loop);
  return loop;
}

type WatchShot = Awaited<ReturnType<typeof filmShotRepository.listByFilm>>[number];
type WatchTaskRow = Awaited<ReturnType<typeof taskRepository.findExecutionProgressMany>>[number];

const TASK_STATUS_TO_SHOT: Record<string, ShotStatus> = {
  QUEUED: "QUEUED",
  RUNNING: "RUNNING",
  SUCCEEDED: "SUCCEEDED",
  FAILED: "FAILED",
  CANCELLED: "FAILED",
};

type WatchCounts = { done: number; failed: number; pending: number; progressSum: number };

async function readWatchFilm(id: string) {
  return runWithSqliteBusyRetry(() => filmRepository.findById(id), {
    policy: FILM_WATCH_READ,
  });
}

async function readWatchShots(id: string): Promise<Array<WatchShot>> {
  return runWithSqliteBusyRetry(() => filmShotRepository.listByFilm(id), {
    policy: FILM_WATCH_READ,
  });
}

async function failEmptyFilm(id: string): Promise<void> {
  await filmRepository.markFailed(id, "没有可继续的镜头");
  await appendFilmLog(
    id,
    "error",
    "监看发现这部影片一个镜头都没有（在逐镜提交之前就中断了），已判失败：请重新创建镜头后再点「开始生成」。",
  );
}

function splitShots(shots: ReadonlyArray<WatchShot>): {
  awaiting: Array<{ shot: WatchShot; taskId: string }>;
  done: number;
  failed: number;
  pending: number;
} {
  let done = 0;
  let failed = 0;
  let pending = 0;
  const awaiting: Array<{ shot: WatchShot; taskId: string }> = [];
  for (const shot of shots) {
    /* **先判终态、再判 taskId**，顺序是判据：已终态但没有任务的镜头不能算还在等。 */
    if (shot.status === "SUCCEEDED" || shot.status === "FAILED") {
      if (shot.status === "SUCCEEDED") {
        done += 1;
      } else {
        failed += 1;
      }
      continue;
    }
    if (shot.taskId === null || shot.taskId === "") {
      pending += 1;
      continue;
    }
    awaiting.push({ shot, taskId: shot.taskId });
  }
  return { awaiting, done, failed, pending };
}

function videoOutcomeOf(
  task: WatchTaskRow,
  shot: WatchShot,
): { duration: number | undefined; videoPath: string | undefined } {
  const imgs = isResultImages(task.resultImages) ? task.resultImages : [];
  const vid = imgs.find((img) => img.mediaType === "video") ?? imgs[0];
  const videoPath = vid?.localPath;
  // 同 generateVideoShot：params 当成宽松对象读，帧数/fps 逐字段 typeof 校验。
  const params: Record<string, unknown> = asRecord(shot.params ?? {}) ?? {};
  const frames = typeof params.frames === "number" ? params.frames : 49;
  const fps = typeof params.fps === "number" ? params.fps : 16;
  const duration = typeof params.duration === "number" ? params.duration : frames / fps;
  return { duration, videoPath };
}

async function applyTaskToShot(shot: WatchShot, task: WatchTaskRow): Promise<ShotStatus> {
  const next = TASK_STATUS_TO_SHOT[task.status] ?? "QUEUED";
  let videoPath: string | undefined;
  let duration: number | undefined;
  if (next === "SUCCEEDED") {
    const outcome = videoOutcomeOf(task, shot);
    videoPath = outcome.videoPath;
    duration = outcome.duration;
  }
  const nextProgress = task.progress;
  /* 只在真的变了才写：原先每轮对每个在跑的镜头都无条件 UPDATE。 */
  if (shot.status !== next || shot.progress !== nextProgress) {
    await filmShotRepository.updateFromTask(shot.id, {
      status: next,
      progress: nextProgress,
      videoPath: videoPath ?? undefined,
      duration: duration ?? null,
    });
  }
  if (next === "FAILED") {
    const rawReason =
      task.status === "CANCELLED"
        ? "视频任务被取消"
        : (task.error ?? "视频任务失败（执行器未记录原因）");
    await filmShotRepository.patchParams(
      shot.id,
      shotVideoFailurePatch(classifyShotVideoFailure(rawReason)),
    );
  }
  return next;
}

async function collectShotCounts(shots: ReadonlyArray<WatchShot>): Promise<WatchCounts> {
  const split = splitShots(shots);
  let { done, failed, pending } = split;
  const taskIds = split.awaiting.map((item) => item.taskId);
  const progressRows = await runWithSqliteBusyRetry(
    () => taskRepository.findExecutionProgressMany(taskIds),
    { policy: FILM_WATCH_READ },
  );
  const progressById = new Map(
    progressRows.map(
      /* SAFETY: 类型断言已复核 */
      (row) => [row.id, row] as const,
    ),
  );
  let progressSum = 0;
  for (const { shot, taskId } of split.awaiting) {
    const task = progressById.get(taskId);
    if (!task) {
      pending += 1;
      continue;
    }
    progressSum += task.progress;
    const next = await applyTaskToShot(shot, task);
    if (next === "SUCCEEDED") {
      done += 1;
    } else if (next === "FAILED") {
      failed += 1;
    } else {
      pending += 1;
    }
  }
  return { done, failed, pending, progressSum };
}

async function finishNoPending(
  id: string,
  skipCompose: boolean,
  counts: WatchCounts,
): Promise<void> {
  if (counts.failed > 0 && counts.done === 0) {
    await filmRepository.markFailed(id, `${counts.failed} 个镜头生成失败`);
    await appendFilmLog(id, "error", `影片生成失败：${counts.failed} 个镜头失败`);
    return;
  }
  /* 逐镜视频阶段：片段齐了先停在 GENERATING，不自动合成；
   * 由 run 的 render_film 阶段显式调 composeFilm，片段审批才有停点。 */
  if (skipCompose) {
    if (counts.failed > 0) {
      await filmRepository.markFailed(id, `${counts.failed} 个镜头生成失败`);
      await appendFilmLog(
        id,
        "error",
        `逐镜视频部分失败：${counts.failed} 个镜头失败、已成功镜头保留；重跑时只补失败镜头`,
      );
      return;
    }
    await appendFilmLog(id, "info", "逐镜视频已就绪，等待成片阶段合成");
    return;
  }
  // 成功（或部分成功）→ 合成
  await composeFilm(id);
}

type WatchdogState = {
  idleIter: number;
  lastSnapshot: string | null;
  maxIter: number;
  timedOut: boolean;
};

async function advanceWatchdog(
  id: string,
  state: WatchdogState,
  tick: { i: number; snapshot: string; total: number },
): Promise<WatchdogState> {
  let { idleIter, lastSnapshot, maxIter } = state;
  const { i, snapshot: currentSnapshot, total } = tick;
  let timedOut = false;
  if (i === 0) {
    maxIter = WATCH_BASE_MAX_ITER + total * WATCH_PER_SHOT_ITER;
  } else if (currentSnapshot === lastSnapshot) {
    idleIter += 1;
    if (idleIter >= WATCH_IDLE_MAX_ITER) {
      await timeoutFinish(id, `生成超时：连续 ${WATCH_IDLE_MIN} 分钟没有任何进展`);
      timedOut = true;
    }
  } else {
    idleIter = 0;
  }
  lastSnapshot = currentSnapshot;
  return { idleIter, lastSnapshot, maxIter, timedOut };
}

async function watchLoop(id: string, opts: { resumed?: boolean; skipCompose?: boolean }) {
  if (opts.resumed === true) {
    /* 续跑要在行日志里留痕：否则用户看到的是「重启之后它自己动起来了」，
     * 而支持现场需要据这一行判断「是 boot 扫描接上的，还是原循环还活着」。 */
    await appendFilmLog(id, "info", `进程重启后续跑监看（无进展 ${WATCH_IDLE_MIN} 分钟判超时）`);
  }
  /* 绝对上限在首轮拿到镜头数后补足（底仓 + 每镜一档）；无响应看门狗从
   * 第二轮起判（首轮是基线，lastSnapshot 为 null 恒不等 ⇒ 先归零）。 */
  let maxIter = WATCH_BASE_MAX_ITER;
  let watchdog: WatchdogState = {
    idleIter: 0,
    lastSnapshot: null,
    maxIter,
    timedOut: false,
  };
  let i = 0;
  while (i < maxIter) {
    const film = await readWatchFilm(id);
    if (!film || film.status === "CANCELLED" || film.status === "FAILED") {
      return;
    }
    const shots = await readWatchShots(id);
    /* 一行镜头都没有的 GENERATING 只可能是「`markGenerating` 之后、逐镜提交之前」崩在这里。 */
    if (!shots.length) {
      await failEmptyFilm(id);
      return;
    }
    /* 对白音轨与视频分开跟：只查有 audioTaskId 的镜头，失败不动视频镜头状态。 */
    await syncShotAudio(shots, id);
    const counts = await collectShotCounts(shots);
    const progress = Math.round(((counts.done + counts.failed) / shots.length) * 100);
    /* 续写/收口前重读影片状态：用户可能在取进度期间点了取消。 */
    const current = await readWatchFilm(id);
    const status = current?.status;
    if (status === undefined || status === "CANCELLED" || status === "FAILED") {
      return;
    }
    await filmRepository.updateProgress(id, progress);

    if (counts.pending === 0) {
      await finishNoPending(id, opts.skipCompose === true, counts);
      return;
    }
    /* 看门狗：状态分布与进度总和连续 WATCH_IDLE_MAX_ITER 轮零变化判超时。 */
    const snapshot = `${counts.done}/${counts.failed}/${counts.pending}/${counts.progressSum}`;
    watchdog = await advanceWatchdog(id, watchdog, { i, snapshot, total: shots.length });
    maxIter = watchdog.maxIter;
    if (watchdog.timedOut) {
      return;
    }
    await sleep(WATCH_POLL_MS);
    i += 1;
  }
  await timeoutFinish(
    id,
    `生成超时：监看达到绝对上限（约 ${Math.round((maxIter * WATCH_POLL_MS) / 60_000)} 分钟）`,
  );
}

/**
 * 进程重启后的恢复扫描：把丢了监看主体的影片接回去（P3 §5 ADR 的 5-A）。`startFilm` 末尾的
 * `watchFilm` 起的循环只活在**当前进程**，dev 热重启与桌包重启都会让它消失 —— 而任务还在库里由执行侧
 * 推进（宿主不跟 Next 一起死，ADR §14 D1）。没人监看 ⇒ 影片永远停在 `GENERATING`；返回值只给日志与用例。
 */
export async function resumeStalledFilms(): Promise<{
  abandoned: Array<string>;
  resumed: Array<string>;
}> {
  /* 表还没建就整轮跳过，与回收器同一口径（`sweepOnce` 也判这条）：哨兵表是 `task`，首启一次应用整套
   * DDL ⇒ `task` 在时 `filmProject` 也在。「表在、查询失败」不在这里吞，走下面的 catch、Warn 但仍不炸
   * 启动。这条扫描是**一次性**的，跳过了要等下次重启才有人接片，所以必须留痕，否则现场只看到影片停在生成中。 */
  if (!isSchemaReady()) {
    logger.info("[film] 重启恢复扫描跳过（表还没建就绪）");
    return { resumed: [], abandoned: [] };
  }

  const resumed: Array<string> = [];
  const abandoned: Array<string> = [];

  try {
    for (const film of await filmRepository.listByStatus(["GENERATING"])) {
      /* 本进程已有循环在跑（HMR 之后旧循环还活着）就不再起第二条 ——
       * 判据与 `watchFilm` 内部那道是同一份在飞表，两处各自判就会漂开。 */
      if (inFlightFilms().has(film.id)) {
        continue;
      }
      resumed.push(film.id);
      void watchFilm(film.id, { resumed: true });
    }

    /* COMPOSING **不**续跑，直接判掉。`composeFilm` 一见到 COMPOSING 就早退
     * （`status === "COMPOSING" || "DONE"` 那条），而它是**无条件**写进去的状态，
     * 于是崩在合成中的影片连界面上「重新合成」这个唯一出口都被自己挡住 ——
     * 判成 FAILED 才把出口接回来（FAILED 是 `composeFilm` 允许重跑的状态），
     * 而不是开机时静默重跑 ffmpeg（用户没要求却开始占 CPU 写文件）。 */
    for (const film of await filmRepository.listByStatus(["COMPOSING"])) {
      await filmRepository.markFailed(film.id, "合成中断（进程在合成期间退出）");
      await appendFilmLog(
        film.id,
        "error",
        "合成在进程重启时被打断，已判失败。镜头视频仍在，点「重新合成」可再来一次（需要本机装有 ffmpeg）。",
      );
      abandoned.push(film.id);
    }
  } catch (error) {
    logger.warn(`[film] ${errorText(error, "resumeStalledFilms 失败（重启恢复扫描）")}`);
  }

  if (resumed.length || abandoned.length) {
    logger.info(
      `[film] 重启恢复扫描：续跑监看 ${resumed.length} 部，合成中断判失败 ${abandoned.length} 部`,
    );
  }
  return { resumed, abandoned };
}
