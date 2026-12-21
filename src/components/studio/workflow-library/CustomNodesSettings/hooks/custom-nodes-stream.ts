/**
 * 自定义节点设置的两条 ndjson 流的**读取器**（`use-custom-nodes-settings` 的拆分件）。
 *
 * 两条流（配置快照 / 解析日志）结构相同、语义不同：逐行 `JSON.parse`（坏行跳过），
 * 经 sinks 交回调用方，`signal` 贯穿每一拍。纯函数、不读 ref、不碰 React state，
 * 中止时序可以直接单测。
 */
import type {
  DiscoveredSubpkg,
  ParseProgress,
  ParseReport,
  ParseStreamEvent,
  SettingsResp,
  SettingsStreamEvent,
  SummaryPkg,
} from "../types";
import type { Dispatch, SetStateAction } from "react";

import { isParseStreamEvent, isSettingsStreamEvent } from "./custom-nodes-stream-guards";

export async function consumeSettingsStream(
  res: Response,
  sinks: {
    setProgress: Dispatch<SetStateAction<ParseProgress>>;
    setSaveErr: (msg: string) => void;
  },
): Promise<{
  byPath: Record<string, SummaryPkg>;
  discoveredByParent: Record<string, Array<DiscoveredSubpkg>>;
  lastReport: ParseReport | null;
  paths: Array<string>;
  summary: SettingsResp["summary"];
}> {
  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error("服务器未返回流式响应");
  }
  const decoder = new TextDecoder();
  let buf = "";
  let summary: SettingsResp["summary"] = null;
  let lastReport: ParseReport | null = null;
  let byPath: Record<string, SummaryPkg> = {};
  const discoveredByParent: Record<string, Array<DiscoveredSubpkg>> = {};
  const paths: Array<string> = [];

  while (true) {
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) {
        continue;
      }
      // 设置流的 ndjson 事件 —— 仅本对话框消费的字段；坏行直接跳过。
      let ev: SettingsStreamEvent;
      try {
        const payload: unknown = JSON.parse(line);
        if (!isSettingsStreamEvent(payload)) {
          continue;
        }
        ev = payload;
      } catch {
        continue;
      }
      if (ev.type === "discover_start") {
        paths.push(...(ev.parents ?? []));
        sinks.setProgress({
          phase: "queue",
          done: 0,
          total: 0,
          discovered: 0,
          parent: "",
          msg: "准备扫描…",
        });
      } else if (ev.type === "progress") {
        sinks.setProgress((progress) => {
          // 用最新事件告知的值。total/done/discovered 仅当事件确实携带时才更新
          // （解析器每个有意义的 tick 都会发）；只带 msg 的事件不会重置计数器。
          // 空串 parent 须保留上一值。
          const evParent = ev.parent ?? "";
          const next = {
            ...progress,
            parent: evParent.length > 0 ? evParent : progress.parent,
          };
          if (ev.phase) {
            next.phase = ev.phase;
          }
          if (ev.msg !== undefined && ev.msg !== "") {
            next.msg = ev.msg;
          }
          if (ev.discovered !== undefined) {
            next.discovered = ev.discovered;
          }
          if (ev.total !== undefined) {
            next.total = ev.total;
          }
          if (ev.done !== undefined) {
            next.done = ev.done;
          }
          return next;
        });
      } else if (ev.type === "discover_done") {
        if (ev.parent !== undefined) {
          discoveredByParent[ev.parent] = ev.packages ?? [];
        }
        // 这里不动包计数器 —— 解析器在 JSON 行之前已发出自己的最终 tick
        // （✔ ... done=M|total=M）。我们只刷新 header 里展示的 parent。
        sinks.setProgress((progress) => ({
          ...progress,
          parent: ev.parent ?? progress.parent,
          msg: `✔ ${ev.parent ?? ""}`,
        }));
      } else if (ev.type === "summary") {
        summary = ev.summary ?? null;
        lastReport = ev.lastReport ?? null;
        byPath = ev.byPath ?? {};
      } else if (ev.type === "error") {
        const message = ev.message !== undefined && ev.message.length > 0 ? ev.message : "未知错误";
        sinks.setSaveErr(`扫描失败：${message}`);
      }
    }
  }

  return { paths, summary, lastReport, byPath, discoveredByParent };
}

/** 解析 NDJSON 日志流的可中止消费器（§12.13；ISSUE #4470）。
 *
 *  此前这段逻辑内联在 hook 的 `readNdjson` 里，`fetchWithTimeout` 不传 signal、
 *  循环不判活：离开页面后流会一直读到服务端结束，继续写 logs / 发收尾请求。
 *  现在把消费器提到模块级（与 `consumeSettingsStream` 同形），`signal` 贯穿每一拍：
 *   - 循环每次迭代开头、`read()` 之后、每行处理前都判 `signal.aborted`；
 *   - 中止时 `reader.cancel()` 主动关流，让服务端尽早停止产出；
 *   - 中止后不再回调任何 sink（logs / done / error）—— 卸载不再写回。
 *  纯函数、不读 ref / 不碰 React state，便于直接单测中止时序。 */
export type ParseStreamSinks = {
  onDone: (report: ParseReport | null, ok: boolean) => Promise<void> | void;
  onError: (msg: string) => void;
  onLog: (level: string, msg: string) => void;
};

/**
 * 一行 parse 事件的应用：`log` 直接转给 sinks；`done` 是终止事件（至多一次），
 * abort 之后不再发。
 *
 * 返回值 = 「这一行要求整个消费器立即停下」（abort 发生在收尾之前）。抽成函数
 * 只为把嵌套降下来（`max-depth`）：判据与文案逐字来自拆出前那段循环体。
 */
async function applyParseEvent(
  obj: ParseStreamEvent,
  sinks: ParseStreamSinks,
  abortNow: () => boolean,
): Promise<boolean> {
  if (obj.type === "log") {
    sinks.onLog(obj.level ?? "info", obj.msg ?? "");
    return false;
  }
  /* 收尾链（refresh + reload）可能很长，abort 后不许再发。 */
  if (abortNow()) {
    return true;
  }
  await sinks.onDone(obj.report ?? null, obj.ok === true);
  return false;
}

export async function consumeParseStream(
  res: Response,
  signal: AbortSignal,
  sinks: ParseStreamSinks,
): Promise<void> {
  if (!res.body) {
    sinks.onError("服务器未返回流式日志");
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const cancelReader = () => {
    // abort 后 read() 可能已 reject；cancel 也可能抛（流已关闭），一律吞掉 —— 中止路径不该冒泡。
    void reader.cancel().catch(() => undefined);
  };
  /* 「已中止 ⇒ 关流并答 true」。收进函数是为了让控制流分析不再把后续的
   * `signal.aborted` 判成恒假（同一个布尔属性在一条函数体里被读多次时，
   * 类型感知判据会按「上一次已经把它判掉」收窄）。 */
  const abortNow = (): boolean => {
    if (!signal.aborted) {
      return false;
    }
    cancelReader();
    return true;
  };
  while (true) {
    if (abortNow()) {
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
    const { done, value } = await reader.read();
    if (abortNow()) {
      return;
    }
    if (done) {
      break;
    }
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      if (abortNow()) {
        return;
      }
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) {
        continue;
      }
      try {
        const payload: unknown = JSON.parse(line);
        if (!isParseStreamEvent(payload)) {
          continue;
        }
        // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：done 的收尾必须在本条流消费完之前跑（ndjson 的 done 是终止事件，至多一次）
        if (await applyParseEvent(payload, sinks, abortNow)) {
          return;
        }
      } catch {
        /* catch-ignore: 非 JSON 行不是输出内容，跳过继续解析 */
      }
    }
  }
}
