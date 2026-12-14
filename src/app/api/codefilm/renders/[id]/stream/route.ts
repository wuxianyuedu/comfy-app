import type { NextRequest } from "next/server";

import { requireRequestUser } from "~/server/auth/request-user";
import { NotFoundError } from "~/lib/core/errors";
import { codeFilmRenderRepository } from "~/lib/core/repository-codefilm";
import {
  isTerminalRenderStatus,
  RENDER_STREAM_STATUS_NOT_FOUND,
} from "~/lib/codefilm/render-status";
import { createSseResponse } from "~/app/api/sse-stream";
import { errorResponse, unauthorizedResponse } from "~/server/lib/error-response";

/** 轮询间隔：渲染阶段按驱动写帧推进（progress.json 每 5 帧一次），1.5s 足够跟手。 */
const POLL_MS = 1500;

/**
 * `GET /api/codefilm/renders/[id]/stream` —— 一次逐镜渲染的进度流。
 *
 * 与 task 流同一条纪律：**先鉴权、再判归属**（越权与不存在同形，避免探 id 存在性）；
 * 事件源只有一个 —— DB 轮询（不建进程内 emitter，渲染运行器与 SSE 未必同进程）。
 * 帧形状：`{ type: "state", status, progress, error, outputUrl, shotId }`；
 * 行被删连续两拍后发一帧 `NOT_FOUND` 并收口。
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const params = await ctx.params;
  const id = params.id;

  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }
  const owned = await codeFilmRenderRepository.findByIdForUser(user.id, id);
  if (!owned) {
    return errorResponse(new NotFoundError("渲染记录不存在"));
  }

  return createSseResponse((channel) => {
    let closed = false;
    let notFoundStreak = 0;
    let timer: ReturnType<typeof setInterval> | null = null;
    let last: { outputUrl: string | null; progress: number; status: string } = {
      outputUrl: null,
      progress: -1,
      status: "",
    };

    const cleanup = (): void => {
      if (closed) {
        return;
      }
      closed = true;
      if (timer !== null) {
        clearInterval(timer);
      }
    };
    channel.onClose(cleanup);

    const tick = (): void => {
      void codeFilmRenderRepository
        .findByIdForUser(user.id, id)
        .then((cur) => {
          if (closed) {
            return;
          }
          if (cur === null) {
            notFoundStreak += 1;
            if (notFoundStreak >= 2) {
              channel.send({
                type: "state",
                status: RENDER_STREAM_STATUS_NOT_FOUND,
                progress: 0,
                error: "渲染记录不存在或已被删除",
              });
              cleanup();
            }
            return;
          }
          notFoundStreak = 0;
          if (
            cur.status !== last.status ||
            cur.progress !== last.progress ||
            cur.outputUrl !== last.outputUrl
          ) {
            last = { outputUrl: cur.outputUrl, progress: cur.progress, status: cur.status };
            channel.send({
              type: "state",
              status: cur.status,
              progress: cur.progress,
              error: cur.error,
              outputUrl: cur.outputUrl,
              shotId: cur.shotId,
            });
          }
          if (isTerminalRenderStatus(cur.status)) {
            cleanup();
          }
        })
        .catch(() => {
          /* 数据库抖了一下 —— 下一个 tick 再试。 */
        });
    };

    tick();
    timer = setInterval(tick, POLL_MS);
  });
}
