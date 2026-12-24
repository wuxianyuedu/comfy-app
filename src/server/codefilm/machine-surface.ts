/* sequential-await: 逐镜入队与有界轮询须按顺序推进，后一步依赖前一步状态 */
/** 代码成片的机器面服务函数（MCP / CLI / tRPC 共用）。
 *
 * 只做薄编排，不另建执行栈：合同保存 / 读取走 `codeFilmRepository`，逐镜渲染
 * 走 `startShotRender` / `cancelShotRender`，成片合成走 `composeCodeFilm`。
 * 长任务语义：start 立即返回影片与逐镜句柄；status 可带等待，到点未完成回
 * pending + timedOut，真实失败回 ok:false + outcome:"failed"，两者分开。 */
import "server-only";

import { TRPCError } from "@trpc/server";

import { clamp } from "~/lib/clamp";
import { isActiveRenderStatus } from "~/lib/codefilm/render-status";
import { codeFilmRenderRepository, codeFilmRepository } from "~/lib/core/repository-codefilm";
import { createLogger } from "~/lib/core/logger";
import type { CodeFilm } from "~/server/db/schema";
import type {
  CodeFilmAdoptedVersion,
  CodeFilmCancelInput,
  CodeFilmCancelResult,
  CodeFilmResult,
  CodeFilmResultInput,
  CodeFilmStartInput,
  CodeFilmStartResult,
  CodeFilmStatusInput,
  CodeFilmStatusResult,
} from "~/server/mcp/codefilm-executor";
import { composeCodeFilm } from "./compose-codefilm";
import {
  activeFor,
  adoptedFor,
  contractPathFor,
  describeError,
  doneFor,
  latestForShot,
  parseContractOrThrow,
  parseFilmContract,
  shotStatusOf,
} from "./machine-helpers";
import { cancelShotRender, startShotRender } from "./render-runner";

const log = createLogger("codefilm:machine-surface");
const POLL_INTERVAL_MS = 1000;
const DEFAULT_WAIT_SECONDS = 50;
const MAX_WAIT_SECONDS = 60;

async function sleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function readStatusSnapshot(userId: string, filmId: string): Promise<CodeFilmStatusResult> {
  const film = await codeFilmRepository.findByIdForUser(userId, filmId);
  if (film === null) {
    throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
  }
  const contract = parseFilmContract(film);
  const renders = await codeFilmRenderRepository.listByFilm(film.id);
  const perShot = contract.shots.map((shot) => shotStatusOf(shot.id, renders));
  const shots = perShot.map((item) => item.shot);
  const hasActive = perShot.some((item) => item.active);
  const failedShot = shots.find((shot) => shot.status === "failed") ?? null;
  const cancelledShot = shots.find((shot) => shot.status === "cancelled") ?? null;
  const base = {
    filmId: film.id,
    finalVideo: film.finalVideo,
    path: contractPathFor(film),
    shots,
    title: film.title,
  };
  if (failedShot !== null) {
    return {
      ...base,
      error: `镜头 ${failedShot.shotId} 渲染失败：${failedShot.error ?? "未知原因"}`,
      issues: [],
      ok: false,
      outcome: "failed",
      pending: false,
      status: "failed",
      timedOut: false,
    };
  }
  if (cancelledShot !== null) {
    return {
      ...base,
      ok: true,
      outcome: "cancelled",
      pending: false,
      status: "cancelled",
      timedOut: false,
    };
  }
  const allSucceeded = shots.every((shot) => shot.status === "succeeded");
  if (!allSucceeded || hasActive) {
    return {
      ...base,
      ok: true,
      outcome: "pending",
      pending: true,
      status: "pending",
      timedOut: false,
    };
  }
  if (film.finalVideo === null) {
    try {
      const composed = await composeCodeFilm(film);
      await codeFilmRepository.setFinalVideo(film.id, composed.outputUrl);
      return {
        ...base,
        finalVideo: composed.outputUrl,
        ok: true,
        outcome: "succeeded",
        path: composed.path,
        pending: false,
        status: "succeeded",
        timedOut: false,
      };
    } catch (error) {
      return {
        ...base,
        error: `成片合成失败：${describeError(error)}`,
        issues: [],
        ok: false,
        outcome: "failed",
        pending: false,
        status: "failed",
        timedOut: false,
      };
    }
  }
  return {
    ...base,
    ok: true,
    outcome: "succeeded",
    pending: false,
    status: "succeeded",
    timedOut: false,
  };
}

/** 启动一部代码成片的逐镜渲染：保存 / 更新合同并逐镜入队，立即返回影片 id 与句柄。 */
export async function startCodeFilmRender(
  input: CodeFilmStartInput & { userId: string },
): Promise<CodeFilmStartResult> {
  let film: CodeFilm;
  if (input.filmId === undefined) {
    if (input.contract === undefined) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "start needs contract or filmId",
      });
    }
    const contract = parseContractOrThrow(input.contract);
    const title = input.title ?? contract.meta.title;
    film = await codeFilmRepository.createForUser(input.userId, {
      contract,
      projectId: input.projectId ?? null,
      title,
    });
  } else {
    const existing = await codeFilmRepository.findByIdForUser(input.userId, input.filmId);
    if (existing === null) {
      throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
    }
    if (input.contract === undefined) {
      film = existing;
    } else {
      const contract = parseContractOrThrow(input.contract);
      film = await codeFilmRepository.saveForUser(input.userId, existing.id, {
        contract,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
        ...(input.title === undefined ? {} : { title: input.title }),
      });
    }
  }
  const contract = parseFilmContract(film);
  const renders = await codeFilmRenderRepository.listByFilm(film.id);
  const handles: Array<{ renderId: string; shotId: string; status: string }> = [];
  const startedIds: Array<string> = [];
  try {
    for (const shot of contract.shots) {
      const active = activeFor(latestForShot(renders, shot.id));
      if (active !== null) {
        handles.push({ renderId: active.id, shotId: shot.id, status: active.status });
        continue;
      }
      const row = await startShotRender(film, shot.id);
      startedIds.push(row.id);
      handles.push({ renderId: row.id, shotId: shot.id, status: row.status });
    }
  } catch (error) {
    for (const renderId of startedIds) {
      try {
        await cancelShotRender(input.userId, renderId);
      } catch (cancelError) {
        log.warn("代码成片入队失败后的补偿取消失败", {
          err: describeError(cancelError),
          renderId,
        });
      }
    }
    throw error;
  }
  return {
    filmId: film.id,
    ok: true,
    shots: handles,
    status: "pending",
    title: film.title,
  };
}

/** 查询成片进度；wait / waitSeconds 走有界轮询，到点未完成回 pending + timedOut。 */
export async function getCodeFilmStatus(
  input: CodeFilmStatusInput & { userId: string },
): Promise<CodeFilmStatusResult> {
  const wantsWait = input.wait === true || input.waitSeconds !== undefined;
  const waitSeconds = wantsWait
    ? clamp(input.waitSeconds ?? DEFAULT_WAIT_SECONDS, 1, MAX_WAIT_SECONDS)
    : 0;
  const deadline = Date.now() + waitSeconds * 1000;
  let snapshot = await readStatusSnapshot(input.userId, input.filmId);
  if (wantsWait) {
    while (snapshot.pending && Date.now() < deadline) {
      await sleep(POLL_INTERVAL_MS);
      snapshot = await readStatusSnapshot(input.userId, input.filmId);
    }
    if (snapshot.pending) {
      return { ...snapshot, timedOut: true };
    }
  }
  return snapshot;
}

/** 取消一次渲染或一部成片里全部进行中的渲染。 */
export async function cancelCodeFilmMachine(
  input: CodeFilmCancelInput & { userId: string },
): Promise<CodeFilmCancelResult> {
  if (input.renderId !== undefined && input.filmId !== undefined) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "cancel accepts filmId or renderId, not both",
    });
  }
  if (input.renderId !== undefined) {
    const cancelled = await cancelShotRender(input.userId, input.renderId);
    return {
      cancelled,
      cancelledRenderIds: cancelled ? [input.renderId] : [],
      ok: true,
    };
  }
  if (input.filmId === undefined) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "cancel needs filmId or renderId" });
  }
  const film = await codeFilmRepository.findByIdForUser(input.userId, input.filmId);
  if (film === null) {
    throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
  }
  const renders = await codeFilmRenderRepository.listByFilm(film.id);
  const ids: Array<string> = [];
  for (const row of renders) {
    if (!isActiveRenderStatus(row.status)) {
      continue;
    }
    const cancelled = await cancelShotRender(input.userId, row.id);
    if (cancelled) {
      ids.push(row.id);
    }
  }
  return { cancelled: ids.length > 0, cancelledRenderIds: ids, ok: true };
}

/** 取成片结果：成片地址 / 磁盘路径与各镜采用版本（无采用指针时回落最近成功）。 */
export async function getCodeFilmMachineResult(
  input: CodeFilmResultInput & { userId: string },
): Promise<CodeFilmResult> {
  const film = await codeFilmRepository.findByIdForUser(input.userId, input.filmId);
  if (film === null) {
    throw new TRPCError({ code: "NOT_FOUND", message: "代码成片不存在" });
  }
  const contract = parseFilmContract(film);
  const renders = await codeFilmRenderRepository.listByFilm(film.id);
  const shots: Array<CodeFilmAdoptedVersion> = contract.shots.map((shot) => {
    const rows = latestForShot(renders, shot.id);
    const adopted = adoptedFor(rows);
    const effective = adopted ?? doneFor(rows);
    if (effective === null) {
      return {
        adopted: false,
        adoptedAt: null,
        fallback: false,
        finishedAt: null,
        outputUrl: null,
        renderId: null,
        shotId: shot.id,
        status: null,
      };
    }
    return {
      adopted: adopted !== null,
      adoptedAt: adopted?.adoptedAt?.toISOString() ?? null,
      fallback: adopted === null,
      finishedAt: effective.finishedAt?.toISOString() ?? null,
      outputUrl: effective.outputUrl,
      renderId: effective.id,
      shotId: shot.id,
      status: effective.status,
    };
  });
  return {
    filmId: film.id,
    finalVideo: film.finalVideo,
    ok: true,
    path: contractPathFor(film),
    shots,
    title: film.title,
    updatedAt: film.updatedAt.toISOString(),
    version: film.version,
  };
}
