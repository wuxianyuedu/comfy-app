/**
 * `/api/custom-nodes` 的**流式解析响应**（路由的拆分件）。
 *
 * 先透出实时日志再给报告，整体 NDJSON；`onlyPkgs` 表示子集 / 合并解析。
 * 子进程的整树回收走 `createStreamChildGuard`（看门狗 + cancel 兜底），
 * 本文件只负责把进程输出翻译成事件。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";

import { REPORT } from "./custom-nodes-paths";
import { MANIFEST } from "./manifest-summary";
import { isParseReport } from "./parse-guards";
import { createStreamChildGuard } from "./python-child";
import { errorText } from "~/lib/error-message";
import {
  forEachOutputLine,
  isInterpreterMiss,
  missingInterpreterMessage,
  pythonAttempts,
} from "~/lib/process/python-run";
import type { ParseReport, ParseStreamEvent } from "~/lib/comfyui/custom-nodes-stream";

/* 构建流式响应：先透出实时日志再给报告；`onlyPkgs` 表示子集/合并解析。 */
export function streamParse(
  paths: Array<string>,
  onlyPkgs?: Array<string>,
  signal?: AbortSignal,
): Response {
  const encoder = new TextEncoder();
  /* 收尾标志放函数级：看门狗的 onGiveUp 与 cancel 都要判它（先声明后引用）。 */
  /* 收尾标志放一个对象里而不是裸 `let`：它在 start / cancel 两处回调里跨闭包读写，
   * 而 `let state.closed = false` 会被 TS 一路收窄成「恒假」（`no-unnecessary-condition`），
   * 加 `: boolean` 又撞 `no-inferrable-types` —— 对象属性两头都不触发。 */
  const state = { closed: false };
  /* 看门狗在 start 里装配（要拿 controller）；cancel 走这个引用兜底。 */
  let guard: ReturnType<typeof createStreamChildGuard> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const safeClose = () => {
        if (state.closed) {
          return;
        }
        state.closed = true;
        try {
          controller.close();
        } catch {
          /* catch-ignore: 流已被关闭或取消，帧写不出去属正常路径 */
        }
      };
      const send = (ev: ParseStreamEvent) => {
        if (state.closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`));
        } catch {
          state.closed = true;
        }
      };
      guard = createStreamChildGuard({
        label: "自定义节点解析",
        ...(signal === undefined ? {} : { signal }),
        onGiveUp: (reason) => {
          if (state.closed) {
            return;
          }
          try {
            controller.enqueue(
              encoder.encode(
                `${JSON.stringify({ type: "log", level: "error", msg: reason } satisfies ParseStreamEvent)}\n`,
              ),
            );
            controller.enqueue(
              encoder.encode(
                `${JSON.stringify({ type: "done", ok: false, report: null, stderr: reason, exitCode: null } satisfies ParseStreamEvent)}\n`,
              ),
            );
            controller.close();
          } catch {
            /* catch-ignore: 流已被取消 / 关闭：子进程回收本身已完成，帧发不出去就算了。 */
          } finally {
            state.closed = true;
          }
        },
      });

      const scriptArgs = [
        "-u",
        "scripts/parse_custom_nodes.py",
        "--out",
        MANIFEST,
        "--report-out",
        REPORT,
      ];
      if (onlyPkgs !== undefined && onlyPkgs.length > 0) {
        scriptArgs.push("--only-pkgs", onlyPkgs.join(","));
      } else {
        scriptArgs.push("--paths", paths.join(","));
      }
      /* 退避链整体取自判据（台账 A14）：本文件此前在这里第三度自写候选表，
       * 于是 Windows 上从 `python3` 起、且命中 `py` 那一档不带 `-3`。 */
      const attempts = pythonAttempts(scriptArgs);
      let i = 0;

      const tryRun = () => {
        /* 同 `runDiscoverStreaming`：`.at()` 越界即 `undefined`，
         * 取候选与「有没有候选」判据合成一处。 */
        const attempt = attempts.at(i);
        if (!attempt) {
          guard?.settle();
          send({
            type: "log",
            level: "error",
            msg: missingInterpreterMessage(),
          });
          send({
            type: "done",
            ok: false,
            report: null,
            stderr: "no python interpreter",
            exitCode: null,
          });
          safeClose();
          return;
        }
        /* 见 `runDiscoverStreaming` 里那段同名的守卫：真机上缺解释器是 `error` 之后
         * **还会再来一次 `close`**，那一趟不许把「没有报告」定成最终答案。 */
        let handedOff = false;
        const cp = spawn(/*turbopackIgnore: true*/ attempt.command, attempt.args, {
          cwd: process.cwd(),
          env: process.env,
        });
        /* 句柄登记进看门狗：退避链换档时覆盖为当前子进程。 */
        guard?.track(cp);

        cp.on("error", (e: NodeJS.ErrnoException) => {
          if (handedOff || state.closed) {
            return;
          }
          if (isInterpreterMiss({ errno: e.code })) {
            handedOff = true;
            i += 1;
            tryRun();
            return;
          }
          /* 不再逐次判 `state.closed`：本函数体开头那句 `handedOff || state.closed` 已经返回过，
           * 这一支只可能在 `state.closed === false` 时走到（同一同步段内不会再被置真）。 */
          guard?.settle();
          send({
            type: "log",
            level: "error",
            msg: errorText(e, "启动解析进程失败"),
          });
          send({
            type: "done",
            ok: false,
            report: null,
            stderr: e.message,
            exitCode: null,
          });
          safeClose();
        });

        /* 按行切分交给内核（与探测口同一份行切分语义）。 */
        const pipeLogs = (s: NodeJS.ReadableStream, defaultLevel: "info" | "error" = "info") => {
          forEachOutputLine(s, (line) => {
            send({ type: "log", level: defaultLevel, msg: line });
          });
        };
        // stdout 为进度(info)，stderr 为错误(error)，便于界面区分渲染。
        pipeLogs(cp.stdout, "info");
        pipeLogs(cp.stderr, "error");

        cp.on("close", (code) => {
          if (state.closed || handedOff) {
            return;
          }
          /* 这一处有两个顺序要紧：
           *   · 退避**不写数字边界**（与上面 `error` 那一支同一条判据、同一个理由）；
           *   · 收尾标志只能在「本次真要收尾」这一支里置 —— 压在退避判断之前，
           *     换档之后下一档进程的 `close` 就会在第一行守卫处返回，
           *     报告与 `done` 一个都发不出来，流一直挂着（没有超时那一档兜它）。 */
          if (isInterpreterMiss({ exitCode: code })) {
            handedOff = true;
            i += 1;
            tryRun();
            return;
          }
          guard?.settle();
          let report: ParseReport | null = null;
          try {
            if (fs.existsSync(REPORT)) {
              const parsed: unknown = JSON.parse(fs.readFileSync(REPORT, "utf8"));
              report = isParseReport(parsed) ? parsed : null;
            }
          } catch {
            report = null;
          }
          send({
            type: "done",
            ok: report !== null,
            report,
            stderr: "",
            exitCode: code,
          });
          safeClose();
        });
      };

      tryRun();
    },
    cancel() {
      /* 消费方中途弃流：把还挂着的解析子进程一并回收（#4004；客户端断开在 Next 里
       * 主要走 req.signal abort，这里兜住其余取消路径）。 */
      guard?.killNow("解析流被取消，回收解析子进程");
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
