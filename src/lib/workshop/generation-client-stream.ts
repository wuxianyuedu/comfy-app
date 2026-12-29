"use client";

/* ── 任务 SSE 观察（`generation-client` 的拆分件）──
 *
 * 本份装订阅那一半：`watchTask` 逐帧收窄 SSE 载荷（log / progress / output /
 * settled），`observeTaskUntilSettled` 加上看门狗（连续无帧就拉一次快照对账）。
 * 诊断日志唯一通道在这里（`console.info` → `LogProvider` 拦进应用日志面板，
 * 规范 07 §7.6）—— 所以本份必须继续标 `"use client"`：服务端不可达，直写
 * console 才不是绕过脱敏与 ERROR 镜像的那条路。
 */

import { fireAndForget } from "~/lib/async/async-action";
import { isRecord } from "~/lib/is-record";
import { clampPct } from "~/lib/progress";
import { isFailedTaskStreamStatus } from "~/lib/task-state";
import { extractSavedOutputs, type SavedOutput } from "./api-channel-shared";
import { fetchTaskSnapshot, type TaskSnapshot } from "./generation-client-task";
import type { TaskLogEntry } from "./task-log-progress";

export type TaskProgressNode = {
  id: string;
  label?: string;
  max: number;
  value: number;
};

export type { TaskLogEntry };

export type TaskWatchHandlers = {
  /** 每条执行步骤日志（SSE `log` 帧）。供调用方累积展示。 */
  onLog?: (entry: TaskLogEntry) => void;
  /* 任务完成过程中，每落盘一个产物文件就回调一次。 */
  onOutput?: (output: SavedOutput) => void;
  onProgress?: (progress: number, node?: TaskProgressNode) => void;
  /* 任务到达终态时**恰好**回调一次。 */
  onSettled: (result: { message?: string; ok: boolean }) => void;
};

/* 把 SSE `log` 帧的 unknown 载荷收窄成 TaskLogEntry；收窄不了则为 null。 */
function narrowLogEntry(raw: unknown): TaskLogEntry | null {
  if (!isRecord(raw)) {
    return null;
  }
  const t = raw["t"];
  const level = raw["level"];
  const msg = raw["msg"];
  if (typeof t !== "number" || typeof msg !== "string") {
    return null;
  }
  /* SAFETY: 类型断言已复核 */
  const validLevels = ["info", "progress", "warn", "error", "success"] as const;
  const lv = validLevels.find((v) => v === level) ?? null;
  if (!lv) {
    return null;
  }
  return {
    t,
    level: lv,
    msg,
    ...(typeof raw["src"] === "string" && raw["src"] ? { src: raw["src"] } : {}),
  };
}

/* `progress` 帧里可选的「当前节点」信息（id / 类别名 / 步数）→ `TaskProgressNode`。
 * 形状不合法就当成没有 —— 进度照常上报，只是不带节点级读数。 */
function progressNodeOf(rawNode: unknown): TaskProgressNode | undefined {
  if (!isRecord(rawNode)) {
    return undefined;
  }
  const id: unknown = rawNode["id"];
  const value: unknown = rawNode["value"];
  const max: unknown = rawNode["max"];
  const label: unknown = rawNode["label"];
  if (typeof id !== "string" || typeof value !== "number" || typeof max !== "number") {
    return undefined;
  }
  return {
    id,
    value,
    max,
    ...(typeof label === "string" && label ? { label } : {}),
  };
}

/**
 * 订阅某任务的 SSE 流（`/api/tasks/:id/stream`），直到它尘埃落定。
 * 返回一个 closer，用于提前断掉连接（取消 / 组件卸载）。
 */
export function watchTask(taskId: string, h: TaskWatchHandlers): () => void {
  /* ── 订阅层的诊断日志 ────────────────────────────────────────────────
   *
   * 为什么要有：任务「在 ComfyUI 那边已经生成好了，界面却一直卡在生成中」
   * 这类现场，服务端日志是完整的（一路到「✓ 全部完成」），但**客户端收到
   * 了哪些帧、为什么还没落定**此前一行都没有 —— 只能靠猜。历史上真实咬过
   * 一口的缺口就是 `state` 帧的成功终态（SUCCEEDED）曾被静默跳过、只认
   * done 帧；host 执行（P3 §5 Phase 3-B1）没有进程内 done，该分支已补上
   * （见下方 state 处理的 SUCCEEDED 分支），诊断日志保留以便再出现别的
   * 「收到了却没落定」的形态时能直接指认。
   *
   * 这里只记**决策点**（订阅建立 / 收到终态帧 / 落定判定与原因 / 连接中断），
   * 不记心跳与逐帧进度，避免把面板刷屏。日志经 `LogProvider` 的 console
   * 拦截进客户端日志面板，因此只在浏览器端产生副作用，服务端不受影响。 */
  const tag = `[watchTask ${taskId.slice(0, 8)}]`;
  /* 诊断走**两条**通道：
   *   · `console.info` → `LogProvider` 的拦截把它写进应用日志面板；
   *   · `h.onLog` → 工作流库的「执行日志」弹窗时间线（`workflow-run-store`）。
   * 两个面板读的不是同一份数据，只写其一都会让用户「在看的那个面板」里
   * 恰好看不到 —— 这次卡住的现场就是执行日志弹窗里只有服务端行、客户端
   * 一行没有。`src` 标记来源，好把客户端行与服务端行分开看。 */
  const note = (msg: string) => {
    const line = `${tag} ${msg}`;
    // oxlint-disable-next-line no-console -- 客户端日志口：console 由 LogProvider 拦截进应用日志面板（规范 07 §7.6）
    console.info(line);
    h.onLog?.({ t: Date.now(), level: "info", msg: line, src: "client" });
  };

  const es = new EventSource(`/api/tasks/${encodeURIComponent(taskId)}/stream`);
  note("已订阅 SSE");
  let settled = false;
  /* `state` 帧会在每次进度变化时重复到达，同一个 status 只记一次，
   * 否则面板会被「status=RUNNING」刷屏。 */
  let lastStateStatus = "";
  const settle = (ok: boolean, message?: string) => {
    if (settled) {
      note(`重复落定被忽略（ok=${ok}）：${message ?? "无原因"}`);
      return;
    }
    settled = true;
    es.close();
    note(ok ? "落定：成功，已关闭流" : `落定：失败，已关闭流（原因：${message ?? "未提供"}）`);
    h.onSettled(message === undefined ? { ok } : { ok, message });
  };
  const handleSucceededState = (msg: Record<string, unknown>) => {
    /*  成功收口走这条：终态 state 帧带 DB 的产出清单（与 TaskImage 同源，
     * 见 executor-finalize 的 `saved`）。inline 与 host 执行的任务到这里
     * 完全同形——进程内 done 帧已随 ADR §14 D1 退役，不存在「另一种宿主
     * 收不到成功」的那半边流量了。
     * 已落定时整帧跳过：产出回调不许重发（同一终态可能被轮询发两次）。 */
    if (settled) {
      return;
    }
    const outputs = extractSavedOutputs(msg["images"]);
    if (outputs.length === 0) {
      note("收到 state 帧 status=SUCCEEDED 但无产出，按失败落定");
      settle(false, "任务完成但没有产出文件");
      return;
    }
    note("收到 state 帧 status=SUCCEEDED，按成功落定");
    outputs.forEach((out) => h.onOutput?.(out));
    settle(true);
  };

  const handleStateFrame = (msg: Record<string, unknown>) => {
    const p: unknown = msg["progress"];
    if (typeof p === "number" && Number.isFinite(p)) {
      // 节点级信息（可选）：progress 消息里带的当前节点 id / 类别名 / 步数
      h.onProgress?.(clampPct(p), progressNodeOf(msg["node"]));
    }
    // 数据库侧的实情轮询会把发射器漏掉的终态结论补发一次。
    // 终态集合（含 NOT_FOUND）读 ~/lib/task-state 的共享判据：
    // 服务端新增终态帧值时这里不会再漏 —— 漏掉的表现是帧被丢弃、
    // 流关闭重连 404，用户看到误导性的「任务连接中断」。
    const st: unknown = msg["status"];
    if (isFailedTaskStreamStatus(st)) {
      const err: unknown = msg["error"];
      note(`收到 state 帧 status=${String(st)}，按失败落定`);
      settle(false, typeof err === "string" && err.trim() ? err : `任务 ${String(st)}`);
      return;
    }
    if (st === "SUCCEEDED") {
      handleSucceededState(msg);
      return;
    }
    /* 非终态（QUEUED/RUNNING）与无 status 的 state 帧只刷进度、
     * 不落定；同一 status 只记一行诊断，防刷屏。 */
    const stStr = typeof st === "string" ? st : "";
    if (stStr !== lastStateStatus) {
      lastStateStatus = stStr;
      note(
        stStr ? `收到 state 帧 status=${stStr}，非终态不落定` : "收到无 status 的 state 帧，跳过",
      );
    }
  };

  const handleMessage = (msg: Record<string, unknown>) => {
    const type: unknown = msg["type"];
    if (type === "state") {
      handleStateFrame(msg);
      return;
    }
    if (type === "log") {
      const entry = narrowLogEntry(msg["entry"]);
      if (entry) {
        h.onLog?.(entry);
      }
    }
    /*  这里过去还分两条分支收口 `done` / `error` 帧：那是 SSE 直接转发进程内
     *  EventEmitter 的年代（P3 §5 ADR §13-3C 之前）。流路由现在只发 `log` 与
     *  `state` 两种帧，终态一律由上面的 status 判回收口，两宿主同形。 */
  };

  es.onmessage = (ev: MessageEvent<string>) => {
    try {
      const msg: unknown = JSON.parse(ev.data);
      if (!isRecord(msg)) {
        return;
      }
      handleMessage(msg);
    } catch {
      /* catch-ignore: SSE 帧格式错误 —— 忽略这一条消息 */
    }
  };
  es.onerror = () => {
    /* 诊断：连接异常此前只有「彻底关闭才落定」这一条出口，中间过程不可见。
     *  EventSource 的 readyState 有三态，分别对应「重连中 / 已关闭」。 */
    note(
      es.readyState === EventSource.CLOSED ? "SSE 连接已关闭" : "SSE 连接中断，浏览器将自动重连",
    );
    // 短暂断开会自动重连；只有流真正彻底关闭才算终态。
    if (es.readyState === EventSource.CLOSED) {
      settle(false, "任务连接中断");
    }
  };
  return () => {
    if (!settled) {
      note("订阅被主动关闭（组件卸载 / 取消），未落定");
      settled = true;
    }
    es.close();
  };
}

/** 观察一个本地任务直到落定，带「无响应看门狗 + 超时对账」（#4597）。
 *
 *  旧形态是 `withTimeoutResult(new Promise(…), LOCAL_TASK_TIMEOUT_MS, …)`：
 *  定时器从订阅那一刻起跑，判的是**总时长**——健康但跑得久的长任务（长视频
 *  渲染）会在仍有进展时被误判失败，而失败后没有任何对账出口（任务其实已
 *  SUCCEEDED、产物已落盘，也只能重新生成，重复占用唯一执行槽）。
 *  这里改成**无响应看门狗**：进度 / 日志 / 产物帧都算「有响应」并续期定时器，
 *  连续 `timeoutMs` 静默才触发；触发时先查任务真值（`fetchTaskSnapshot`）
 *  对账，把快照交给 `onIdleTimeout` —— 任务其实已成功就采纳产物，只有确认
 *  仍未终态才按失败收尾。返回值是清理函数（停看门狗 + 退订 SSE），调用方
 *  提前退场（组件卸载 / 批量取消）时调用。 */
export function observeTaskUntilSettled(opts: {
  /** 看门狗触发（连续 timeoutMs 无任何帧）：`snapshot` 是任务真值（查询失败
   *  为 null），采纳产物还是按失败收尾由调用方决定；SSE 已在本 helper 内退订。 */
  onIdleTimeout: (snapshot: TaskSnapshot | null) => void;
  onLog?: (entry: TaskLogEntry) => void;
  onOutput?: (output: SavedOutput) => void;
  onProgress?: (progress: number, node?: TaskProgressNode) => void;
  onSettled: (result: { message?: string; ok: boolean }) => void;
  taskId: string;
  timeoutMs: number;
}): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closeStream: () => void = () => undefined;
  const arm = () => {
    timer = setTimeout(() => {
      timer = null;
      closeStream();
      /* 对账失败已在 catch 里折成 null；onIdleTimeout 自身的异常也不冒泡——
       * 看门狗触发的收尾不该变成 unhandledRejection（fireAndForget 收口）。 */
      fireAndForget(
        fetchTaskSnapshot(opts.taskId)
          .catch(() => null)
          .then((snapshot) => {
            opts.onIdleTimeout(snapshot);
          }),
        () => undefined,
      );
    }, opts.timeoutMs);
  };
  const touch = () => {
    if (timer !== null) {
      clearTimeout(timer);
      arm();
    }
  };
  closeStream = watchTask(opts.taskId, {
    onLog: (entry) => {
      touch();
      opts.onLog?.(entry);
    },
    onOutput: (output) => {
      touch();
      opts.onOutput?.(output);
    },
    onProgress: (progress, node) => {
      touch();
      opts.onProgress?.(progress, node);
    },
    onSettled: (result) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      opts.onSettled(result);
    },
  });
  arm();
  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    closeStream();
  };
}
