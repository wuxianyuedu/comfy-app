/**
 * `render-runner.ts` — 代码成片的逐镜渲染运行器（进程内，并发 1）。
 *
 * 不是第二套队列：只做「建渲染行 → 串行执行 → 进度/终态回写」这一小段，
 * 与 task 表那套派发循环互不依赖（P4-B 的验收是逐镜显式触发，不是批量派发）。
 *
 * 三条硬约束：
 *  - **互斥**：全局并发 1（`queue` 链），同一 (filmId, shotId) 正在渲染时重复触发
 *    在入口就拒绝（`findActiveByShot`），不靠运行器内部去重。
 *  - **终态不被覆盖**：完成 / 失败 / 取消都走仓储的条件写 `finishIfRunning`
 *    （只覆盖 PENDING/RUNNING）；取消先落地就保持 CANCELLED。
 *  - **取消整树回收**：`AbortSignal` 传到 `render-blender` 的 spawn，中止即
 *    `killProcessTree`（硬规则 3），并抛 `RenderCancelledError` 区分于失败。
 */
import "server-only";

import { createHash } from "node:crypto";

import { TRPCError } from "@trpc/server";

import { getSettingsSync } from "~/lib/app-settings/app-settings.server";
import { compileBlenderJob, type BlenderJob } from "~/lib/codefilm/blender-job";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { isActiveRenderStatus } from "~/lib/codefilm/render-status";
import { codeFilmRenderRepository } from "~/lib/core/repository-codefilm";
import { createLogger } from "~/lib/core/logger";
import { errorText } from "~/lib/error-message";
import type { CodeFilm, CodeFilmRender } from "~/server/db/schema";
import { renderBlender, RenderCancelledError, type RenderBlenderResult } from "./render-blender";

/** 运行器一次执行的最小依赖面（测试注入假渲染器，不碰真 Blender）。 */
export type RenderRunnerDeps = {
  /** Blender 可执行文件的解析（默认「设置项 blenderPath > 环境变量默认」）。 */
  blenderBin?: () => string;
  /** 真渲染入口（默认 `renderBlender`）。 */
  render?: (
    job: BlenderJob,
    renderId: string,
    overrides: {
      blenderBin: () => string;
      onProgress: (done: number, total: number) => void;
      signal: AbortSignal;
    },
  ) => Promise<RenderBlenderResult>;
};

/** 运行中的取消句柄（renderId → controller）；排队中的行还没有 controller。 */
const controllers = new Map<string, AbortController>();

/** 本进程入队过的 renderId（排队中 + 运行中）。
 *  不在集合里的活动行 = 上一次进程遗留（重启 / 崩溃）：重新触发同镜时标中断，不永久阻塞。 */
const enqueuedThisProcess = new Set<string>();

/** 运行器日志（命名空间与执行器分开：一个说「排队与状态」，一个说「进程与帧」）。 */
const log = createLogger("codefilm:render-runner");

/** 全局串行链：一次只跑一个渲染（Blender 吃满 CPU/GPU，并发只会互相拖慢）。 */
let queue: Promise<void> = Promise.resolve();

/** 默认的 Blender 解析：设置项由 `app-settings.server` 读盘，默认值本身就是环境变量。 */
function defaultBlenderBin(): string {
  return (getSettingsSync().blenderPath ?? "").trim();
}

/** 本进程里正在排队 / 渲染的 renderId（诊断与用例用；不是判据）。 */
export function activeRenderIds(): Array<string> {
  return [...controllers.keys()];
}

/** 等当前队列跑空（用例与「合成前先等渲染完」的调用方用；不要在产品路径里依赖它做互斥）。 */
export async function waitForRenderQueueIdle(): Promise<void> {
  await queue;
}

/** 合同 → 作业：QA 不过抛 BAD_REQUEST（带字段路径），作业编译失败抛 PRECONDITION_FAILED。 */
function compileOrThrow(contract: CodeFilm["contract"], shotId: string) {
  const parsed = codeFilmContractSchema.parse(contract);
  const report = checkContract(parsed);
  if (!report.ok) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `合同未通过静态 QA：${report.issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("; ")}`,
    });
  }
  try {
    return compileBlenderJob(parsed, shotId);
  } catch (error) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: errorText(error, "渲染作业编译失败"),
    });
  }
}

/** 起一次逐镜渲染：同步建行 + 入队，立刻返回 PENDING 行（执行在后台串行链上）。 */
export async function startShotRender(
  film: CodeFilm,
  shotId: string,
  deps: RenderRunnerDeps = {},
): Promise<CodeFilmRender> {
  const job = compileOrThrow(film.contract, shotId);
  const active = await codeFilmRenderRepository.findActiveByShot(film.id, shotId);
  if (active !== null) {
    if (enqueuedThisProcess.has(active.id)) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `镜头 ${shotId} 已有渲染在进行（${active.id} · ${active.status}），等它结束或先取消`,
      });
    }
    /* 遗留行（上一次进程的 PENDING/RUNNING）：本进程没有执行者，标中断后放行本次触发。 */
    await codeFilmRenderRepository.finishIfRunning(active.id, {
      error: "渲染进程已重启，上一次渲染中断；请重新触发",
      status: "FAILED",
    });
  }
  const contractHash = createHash("sha256").update(JSON.stringify(job)).digest("hex").slice(0, 16);
  const row = await codeFilmRenderRepository.createRender({
    backend: "blender",
    contractHash,
    filmId: film.id,
    shotId,
  });
  enqueuedThisProcess.add(row.id);
  queue = queue
    .then(() => runOne(row, job, deps))
    .catch((error: unknown) => {
      /* 运行器自身异常（非渲染失败）也必须留痕：行状态已由 runOne 的 finally 收口，
       * 这里只记日志，不让链断掉。 */
      log.error("代码成片运行器异常", { error: errorText(error, "运行器异常"), renderId: row.id });
    })
    .finally(() => {
      enqueuedThisProcess.delete(row.id);
    });
  return row;
}

/** 取消一次渲染：排队中的直接标记 CANCELLED（执行时领取失败即跳过）；
 *  运行中的先中止（整树回收，运行器随后不再覆盖终态）。 */
export async function cancelShotRender(userId: string, renderId: string): Promise<boolean> {
  const row = await codeFilmRenderRepository.findByIdForUser(userId, renderId);
  if (row === null) {
    throw new TRPCError({ code: "NOT_FOUND", message: "渲染记录不存在" });
  }
  if (!isActiveRenderStatus(row.status)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `该渲染已结束（${row.status}），不能取消`,
    });
  }
  controllers.get(renderId)?.abort();
  return codeFilmRenderRepository.cancelIfActive(renderId);
}

/** 串行链上的一次执行：领取 → 渲染（进度写行）→ 终态回写。 */
async function runOne(row: CodeFilmRender, job: BlenderJob, deps: RenderRunnerDeps): Promise<void> {
  const claimed = await codeFilmRenderRepository.markRunning(row.id, new Date());
  if (!claimed) {
    /* 排队期间被取消（或已被别处改写终态）：不渲染、不覆盖。 */
    return;
  }
  const controller = new AbortController();
  controllers.set(row.id, controller);
  const onProgress = (done: number, total: number): void => {
    if (total <= 0) {
      return;
    }
    /* 阶段口径：驱动写帧占 5–95，编码 95→100 由终态写完成。 */
    const percent = Math.min(95, 5 + Math.round((done / total) * 90));
    void codeFilmRenderRepository.patchProgress(row.id, percent);
  };
  try {
    const result = await (deps.render ?? renderBlender)(job, row.id, {
      blenderBin: deps.blenderBin ?? defaultBlenderBin,
      onProgress,
      signal: controller.signal,
    });
    await codeFilmRenderRepository.finishIfRunning(row.id, {
      durationMs: result.durationMs,
      outputUrl: result.clipUrl,
      progress: 100,
      status: "DONE",
    });
  } catch (error) {
    if (error instanceof RenderCancelledError) {
      await codeFilmRenderRepository.finishIfRunning(row.id, {
        error: "已取消",
        status: "CANCELLED",
      });
      return;
    }
    const message = errorText(error, "渲染失败");
    log.warn("代码成片渲染失败", {
      error: message,
      renderId: row.id,
      shotId: row.shotId,
    });
    await codeFilmRenderRepository.finishIfRunning(row.id, {
      error: message,
      logs: [message],
      status: "FAILED",
    });
  } finally {
    controllers.delete(row.id);
  }
}
