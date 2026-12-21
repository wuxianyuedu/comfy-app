import { type NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "~/server/auth/request-user";
import { NotFoundError } from "~/lib/core/errors";
import { taskRepository } from "~/lib/core/repository";
import { getLogs } from "~/lib/comfyui/enqueue";
import { parseValidationErrors } from "~/lib/comfyui/validation";
import { isTerminalTaskStatus, TASK_STREAM_STATUS_NOT_FOUND } from "~/lib/task-state";
import { errorResponse, unauthorizedResponse } from "~/server/lib/error-response";

/** 回放行的 seq 读取（旧 `task.logs` 列里的历史行没有 seq → 0）：游标按它比大小，
 *  不对 unknown 做类型断言。 */
function replaySeq(entry: unknown): number {
  if (
    typeof entry === "object" &&
    entry !== null &&
    "seq" in entry &&
    typeof entry.seq === "number"
  ) {
    return entry.seq;
  }
  return 0;
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const params = await ctx.params;
  const id = params.id;

  // 原生 Route Handler —— 取代了旧的 `defineRoute` 包装器。
  // 鉴权走 REST 面唯一入口 `requireRequestUser`：今天无会话一律回落演示用户（恒有值），
  // 下一行只是形状上的兜底（未登录时回结构化的 401 信封）。
  const user = await requireRequestUser();
  if (!user) {
    return unauthorizedResponse();
  }

  /* 归属校验（越权修复，与 tRPC task.detail/cancel 同判据）：任意登录主体不得凭
   * 他人 taskId 建立执行日志/进度流——这条流会吐出提示词、执行日志与产物清单。
   * 不命中按 NOT_FOUND 处理（与 tRPC 一致，不区分「不存在」与「不是你的」，避免
   * 借状态码探得他人任务 id 的存在性）。连接建立前判一次即可，轮询期不必逐拍复核。 */
  const owned = await taskRepository.findByIdForUser(user.id, id);
  if (!owned) {
    return errorResponse(new NotFoundError("任务不存在"));
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      /* 两条退出路径 —— 轮询读到终态、客户端 abort —— 必须收进同一个 cleanup。 */
      const handles: {
        heartbeat?: ReturnType<typeof setInterval>;
        poll?: ReturnType<typeof setInterval>;
      } = {};
      let closed = false;
      const cleanup = () => {
        if (closed) {
          return;
        }
        closed = true;
        if (handles.heartbeat !== undefined) {
          clearInterval(handles.heartbeat);
        }
        if (handles.poll !== undefined) {
          clearInterval(handles.poll);
        }
        try {
          controller.close();
        } catch {
          /* catch-ignore: 流已经关闭，忽略写帧失败不影响业务 */
        }
      };
      const send = (obj: unknown) => {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          /* 流已关/客户端已断开：统一走 cleanup，避免轮询与心跳残留。 */
          cleanup();
        }
      };

      /* 下面「初始回放」与「数据库轮询」两处共用同一组游标。
       * `lastSent`：已发出的状态快照（相同则不重发 state 帧）。
       * `sentLogSeq`：已发出的日志最大行号——日志按 `(taskId, seq)` 增量落库
       * （#4605），轮询按它从 `taskLog` 表取尾段发 log 帧（P3 §5 ADR §13-3C：
       * SSE 单源化，log/state 都以 DB 为准；初始回放读内存是为了接住 persistLogs
       * 200ms 防抖窗口）。 */
      const lastSent: { nodeKey: string; progress: number; status: string } = {
        status: "",
        progress: 0,
        nodeKey: "",
      };
      let sentLogSeq = 0;

      /* 数据库轮询 = SSE 的唯一事件源（P3 §5 ADR §13-3C，D2 定 3s）。
       * 进程内 emitter 只覆盖 inline 一半流量（host 执行到不了），两模式契约曾分裂；
       * log 增量与节点进度统一走 DB：单一来源、inline/host 同一观感（代价 ≤3s 延迟 + 200ms 落库防抖）。
       * `findSseSnapshot` 是窄投影（不含 workflowSnapshot 大列）；同时最多一次轮询在途。 */
      let polling = false;
      /* 任务消失的连击计数（#4453）：任务被删除（task.delete 是在册用户动作）或
       * id 从未存在时，快照永远读不到——原先直接 return，轮询与心跳随连接期泄漏，
       * EventSource 自动重连还会再起一套。连续两拍读不到（避开删除瞬间与 DB 抖动
       * 的单拍误判）就发一帧 NOT_FOUND 终态并收口；客户端 onerror 本就 close 不
       * 重连，流到此确定终止。 */
      let notFoundStreak = 0;
      const pollTick = () => {
        if (polling) {
          return;
        }
        polling = true;
        taskRepository
          .findSseSnapshot(id)
          .then(async (cur) => {
            if (!cur) {
              notFoundStreak += 1;
              if (notFoundStreak >= 2) {
                send({
                  type: "state",
                  /* 帧值取共享表（#4606）：客户端的终态判据读同一份出处，
                   * 服务端再加终态值时不会再出现「发得出、认不得」的漂移。 */
                  status: TASK_STREAM_STATUS_NOT_FOUND,
                  progress: 0,
                  error: "任务不存在或已被删除",
                });
                cleanup();
              }
              return;
            }
            notFoundStreak = 0;
            const nodeKey = JSON.stringify(cur.progressNode ?? null);
            const changed =
              cur.status !== lastSent.status ||
              cur.progress !== lastSent.progress ||
              nodeKey !== lastSent.nodeKey;
            try {
              /* 日志增量（#4605）：按 seq 游标从 `taskLog` 表取尾段，不再每 3s
               * 整列读回 `task.logs`（单列 MB 级，BUSY 竞争的主要读放大源）。
               * 行只增不删（重跑清场后新行 seq 续大），游标不需要旧形态的
               * 「变短归正」护栏。 */
              const newLogs = await taskRepository.readLogsSince(id, sentLogSeq);
              for (const entry of newLogs) {
                send({ type: "log", entry });
                if (entry.seq > sentLogSeq) {
                  sentLogSeq = entry.seq;
                }
              }
              if (changed) {
                lastSent.status = cur.status;
                lastSent.progress = cur.progress;
                lastSent.nodeKey = nodeKey;
                send({
                  type: "state",
                  status: cur.status,
                  progress: cur.progress,
                  error: cur.error,
                  validationErrors: parseValidationErrors(cur.validationErrors),
                  workflowName: cur.workflowName,
                  node: cur.progressNode,
                  /* 只在终态附带产出清单（与初始回放的 state 帧同形）：
                   * host 执行的任务没有进程内 done 帧，客户端靠这份 images
                   * 收口成功态（#1151）；非终态不带上，轮询帧保持轻量。 */
                  ...(isTerminalTaskStatus(cur.status) ? { images: cur.resultImages } : {}),
                });
              }
            } catch {
              /* `send` 抛 = 流已关、连接已死：abort 事件未必能触发
               * （反向代理缓冲 / keep-alive 提前断开），这是定时器残留
               * 的最后一条漏网路径，必须走 cleanup。 */
              cleanup();
              return;
            }
            if (isTerminalTaskStatus(cur.status)) {
              cleanup();
            }
          })
          .catch(() => {
            /* 数据库抖了一下 —— 下一个 tick 再试 */
          })
          .finally(() => {
            polling = false;
          });
      };
      /* 轮询在**回放落定后**才起（ISSUE #3896）：轮询若先于回放启动，回放耗时
       * 超过一个 tick（SQLite 繁忙 / 冷启动）时，首个 tick 会以 sentLogCount=0
       * 全量推一遍、回放完成后再全量重发。迟到起跑不漏状态 —— 回放已把当前
       * 快照发出、游标也已对齐。客户端 abort 先到（closed）就不再起。 */
      const startPolling = () => {
        if (!closed && handles.poll === undefined) {
          handles.poll = setInterval(pollTick, 3000);
        }
      };

      // 初始状态（覆盖「订阅之前任务就已经结束」的情形）。
      taskRepository
        .findById(id)
        .then(async (task) => {
          if (!task || closed) {
            return;
          }
          try {
            // logs 是任务表的 JSON 列(运行时为 LogEntry[];send 收 unknown,无需断言)。
            const existing: Array<unknown> = Array.isArray(task.logs) ? task.logs : [];
            // 优先回放 runner 内存日志（getLogs），恒为 DB 日志超集：提交与领取在 EventSource
            // 订阅前就会输出「已从队列领取」「输入参数」等行，而落库走 200ms 防抖，
            // SSE 在防抖窗口内连接时只读 DB 会漏掉它们（ISSUE #1206）。
            // 内存为空（服务器重启 / host 模式）时读 `taskLog` 增量表；仍为空
            //（迁移前的旧任务）再回落 `task.logs` 列。三者同源，不会矛盾。
            const inMemory = getLogs(id);
            let replaySrc: Array<unknown> = inMemory;
            if (replaySrc.length === 0) {
              replaySrc = await taskRepository.readAllLogs(id);
            }
            if (replaySrc.length === 0) {
              replaySrc = existing;
            }
            // 回放顺序必须「先日志、后终态 state」：前端 watchTask 在处理 state 的
            // 终态（FAILED/CANCELLED/ERROR）分支时会立即 settle 并关闭 EventSource，
            // 若把 state 排在日志前面，后续 log 帧会被丢弃，用户只看到「等待日志…」
            // 而看不到失败原因（任务在 SSE 建立前就已终态时必现）。
            replaySrc.forEach((entry) => {
              send({ type: "log", entry });
            });
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
            if (closed) {
              return;
            }
            /* 游标按「已回放的最大 seq」记（旧列里的行没有 seq，按 0 计）：轮询只发
             * 比它大的行，防抖窗内先从内存回放、随后才落库的行不会重发。 */
            for (const entry of replaySrc) {
              const seq = replaySeq(entry);
              if (seq > sentLogSeq) {
                sentLogSeq = seq;
              }
            }
            // 把结构化校验错误透出去，好让消费方（CreatePanel）
            // 渲染出精确到字段的列表，而不是 `error` 里那句英文摘要。
            send({
              type: "state",
              status: task.status,
              progress: task.progress,
              error: task.error,
              validationErrors: parseValidationErrors(task.validationErrors),
              /* 把 workflowName 透出去，好让 GlobalStepLogPanel 的任务切换器
               * 用「<名称> · 状态」给条目打标签，而不是一个光秃秃的 14 字符 id。 */
              workflowName: task.workflowName,
              // 当前执行节点（3-C D1：画布「当前节点+步数」随快照走 DB）
              node: task.progressNode,
              /*  成功终态必须带产出清单：客户端拿这一份 images 收口成功态
               * （P3 §5 ADR §13-3B1 手工端到端抓到的「完成不落定」）。done 帧
               * 那条进程内通道已随 §14 D1 退役，inline 与 host 因此同形。 */
              images: task.resultImages,
            });
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
            if (closed) {
              return;
            }
            lastSent.status = task.status;
            lastSent.progress = task.progress;
            lastSent.nodeKey = JSON.stringify(task.progressNode ?? null);

            /*  回放之前任务就已终态：轮询那条「与上次发出的快照不同才动作」的判据
             * 刚被这次回放喂成了恒假，于是再没有别的退出路径 —— 只能在这里收口
             * （日志与终态 state 都已回放完毕，此时关闭不丢数据）。 */
            if (isTerminalTaskStatus(task.status)) {
              cleanup();
            }
          } catch {
            /* 回放中途流已断开：收口避免轮询/心跳残留。 */
            cleanup();
          }
        })
        .catch(() => {
          /* 初始回放失败可忽略 — 订阅与轮询随后仍会推送状态 */
        })
        .finally(() => {
          if (!closed) {
            startPolling();
          }
        });

      /* SSE 心跳：空闲 30–60s 后 OS/代理会悄悄掐掉 socket，EventSource 自动重连会刷屏。
       * 注释行 `: hb\n\n` 对 onmessage 不可见但能刷新 TCP 空闲计时器；
       * 15s 远小于多数代理空闲超时。abort 时清除。 */
      handles.heartbeat = setInterval(() => {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(`: hb ${Date.now()}\n\n`));
        } catch {
          /* controller 已关闭：走完整 cleanup，避免轮询残留。 */
          cleanup();
        }
      }, 15_000);

      req.signal.addEventListener("abort", () => {
        cleanup();
      });
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      /* 与公共 SSE 边缘（sse-stream.ts 的 SSE_HEADERS）同一形状（#4047）：
       * 反代按它关缓冲，否则帧会攒到连接关闭才到客户端。 */
      "X-Accel-Buffering": "no",
    },
  });
}
