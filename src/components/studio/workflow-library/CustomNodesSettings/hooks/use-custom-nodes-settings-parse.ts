"use client";

/**
 * 自定义节点设置的「解析控制台」子 hook（use-custom-nodes-settings 的拆分件）：
 * 持有日志 / 滚动容器 / 解析忙碌位与中止句柄，组合 createParseActions 的三个入口，
 * 并在日志或忙碌态变化时把控制台滚到正确位置。
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { errorText } from "~/lib/error-message";
import { offsetWithin } from "~/lib/dom-rect";
import { tailWindowAppend } from "~/lib/page-window";
import { onNextFrame } from "~/lib/next-frame";
import { useBusyAction } from "~/components/ui/use-busy-action";
import { refreshCustomNodes } from "~/config/custom-nodes";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";
import { omitKey } from "~/lib/omit-key";
import type { DiscoveredSubpkg, ParseLogEntry, ParseReport } from "../types";
import { consumeParseStream } from "./custom-nodes-stream";
import { createParseActions } from "./use-parse-actions";

/** 解析控制台日志的内存上限（规范 §2.1）：流式解析可能一次性吐出成百上千行，
 * 无上限会泄漏内存并让面板重渲染变贵。 */
const PARSE_LOG_MAX = 2000;

type CustomNodesSettingsParseDeps = {
  discoveredByParent: Record<string, Array<DiscoveredSubpkg>>;
  reloadFromServer: () => Promise<void>;
  /** 当前报告：变化时（单包解析完成）把日志区滚进视口。 */
  report: ParseReport | null;
  savedPaths: Array<string>;
  setReport: (report: ParseReport | null) => void;
  setSaveError: (msg: string | null) => void;
};

type CustomNodesSettingsParse = {
  consoleRef: RefObject<HTMLDivElement | null>;
  logs: Array<ParseLogEntry>;
  logsRef: RefObject<HTMLDivElement | null>;
  onParseAll: () => Promise<void>;
  onParseAllParent: (parent: string) => Promise<void>;
  onParseSingle: (pkgPath: string) => Promise<void>;
  parsing: boolean;
  perPkgParsing: Record<string, boolean>;
};

export function useCustomNodesSettingsParse({
  discoveredByParent,
  report,
  reloadFromServer,
  savedPaths,
  setReport,
  setSaveError,
}: CustomNodesSettingsParseDeps): CustomNodesSettingsParse {
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const parseBusy = useBusyAction();
  const [perPkgParsing, setPerPkgParsing] = useState<Record<string, boolean>>({});
  const [logs, setLogs] = useState<Array<ParseLogEntry>>([]);
  /* 日志行的稳定序号：尾部窗口滚动时旧行被移出，每行靠 id 做 key 才能让
   * memo 行组件跳过重渲。ref 避免把序号塞进 state 触发额外渲染。 */
  const logSeqRef = useRef(0);
  const consoleRef = useRef<HTMLDivElement>(null);
  const logsRef = useRef<HTMLDivElement>(null);
  /* 在途解析的中止句柄：runParse 每次开始新建 controller 写进来，
   * 卸载时 abort —— 之后的 read() 判活失败、reader.cancel()、收尾请求不再发。
   * 与 progressHideTimerRef 同一条「脱离组件生命周期的链路」清理出口。 */
  const parseAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      parseAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const stillParsing = parseBusy.busy || Object.values(perPkgParsing).some(Boolean);
    if (stillParsing) {
      if (consoleRef.current) {
        consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
      }
    } else if (logs.some((log) => log.level === "error" || log.msg.includes("✗"))) {
      const idx = logs.findIndex((log) => log.level === "error" || log.msg.includes("✗"));
      return onNextFrame(() => {
        const consoleBox = consoleRef.current;
        if (!consoleBox) {
          return;
        }
        const row = consoleBox.querySelectorAll<HTMLDivElement>("[data-log-row]");
        const target = row[idx];
        if (!target) {
          return;
        }
        /* 相对面板自身的位置收在 `~/lib/dom-rect` 的 `offsetWithin`
         * （规范 16 §16.2.4.41）：`target.offsetTop` 量的是最近定位祖先，
         * 而本面板没有 `position:relative`，会回退到更高层的 `fixed` 包装，
         * 得到乱值 —— 正确的算式（两个 rect 相减 + 面板自身滚动偏移 + 8px
         * 留白）此前就地写在这一个文件里。 */
        const targetTop = offsetWithin(target, consoleBox);
        if (targetTop === null) {
          return;
        }
        consoleBox.scrollTop = Math.max(0, consoleBox.scrollTop + targetTop - 8);
      });
    }
    return undefined;
  }, [logs, parseBusy.busy, perPkgParsing]);

  // 解析开始或结束时，把对话框滚到日志控制台 —— 否则高个子包列表把日志推到折叠线
  // 以下，用户得手动折叠父级才能看到。
  useEffect(() => {
    if (parseBusy.busy || Object.values(perPkgParsing).some(Boolean)) {
      return onNextFrame(() => {
        logsRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      });
    }
    return undefined;
  }, [parseBusy.busy, perPkgParsing, logs.length]);
  // 单包解析完成时也滚到日志：此刻新 report 追加、reloadFromServer() 重新填充列表。
  useEffect(() => {
    if (report && !parseBusy.busy && !Object.values(perPkgParsing).some(Boolean)) {
      return onNextFrame(() => {
        logsRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
      });
    }
    return undefined;
  }, [report, parseBusy.busy, perPkgParsing]);

  /** 解析流 done 事件的收尾：落报告、刷新注册表、以服务端状态回填。
   *  抽成独立 useCallback 既让 runParse 留在函数长度标准内，
   *  也让「收尾前判活」只在一处表达（abort 后不再发 reload 请求）。 */
  const finalizeParse = useCallback(
    async (record: ParseReport | null, ok: boolean, signal: AbortSignal) => {
      if (signal.aborted) {
        return;
      }
      if (ok && record) {
        setReport(record);
        await refreshCustomNodes();
      }
      /* 再判一次活：`signal` 是外部对象的属性，类型感知判据在同一函数体里
       * 会按「上面已判过」收窄成恒假 —— 读一次进函数，语义不变而判据看得见。 */
      const aborted = (): boolean => signal.aborted;
      if (!aborted()) {
        await reloadFromServer();
      }
    },
    [reloadFromServer, setReport],
  );

  /** 「跑一轮解析并收尾」——三处入口（全部 / 单个父目录 / 单个子包）共用。
   *
   *  AbortSignal 贯穿 fetch 与流消费：每次开始新建 controller 存进
   *  `parseAbortRef`，卸载时 effect abort 它；`consumeParseStream` 每拍判活、中止
   *  cancel reader 且不再回调。catch 里识别 abort 不当成「解析失败」写回界面。
   *  忙碌位的复位绑在 `createParseActions` 的忙碌位出口上（规范 16 §16.2.4.71），
   *  「解析中」不会因为中止 / 抛错永远留在界面上。 */
  /* useCallback 包裹：runParse 被传给 createParseActions（render 期），体内读
   * ref 必须落在 useCallback 里才过 react(refs) 规则 —— 与同文件 fetchSettings
   * 用 signal 参数规避同类告警是同一条约束。 */
  const runParse = useCallback(
    async (packages?: Array<string>) => {
      const abort = new AbortController();
      parseAbortRef.current = abort;
      const signal = abort.signal;
      setSaveError(null);
      setLogs([]);
      try {
        const res = await fetchWithTimeout(
          "/api/custom-nodes",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(packages ? { action: "parse", packages } : { action: "parse" }),
            signal,
          },
          // 解析是最长的一条链路（服务端遍历整个 custom_nodes 目录），15s 默认超时会
          // 误杀大包；显式放宽预算。真正的中途退出由上面的 AbortSignal 负责。
          120_000,
        );
        await consumeParseStream(res, signal, {
          onDone: (record, ok) => finalizeParse(record, ok, signal),
          onError: (msg) => {
            if (!signal.aborted) {
              setSaveError(msg);
            }
          },
          onLog: (level, msg) => {
            if (signal.aborted) {
              return;
            }
            // id 在 updater 外生成：setLogs 的 updater 在严格模式下可能被重放，
            // 把 ++ 放进 updater 会产生重复 / 跳号的 key。
            const id = ++logSeqRef.current;
            setLogs((prev) => tailWindowAppend(prev, { id, level, msg }, PARSE_LOG_MAX));
          },
        });
      } catch (error) {
        /* catch-ignore: 失败原因已写入解析错误提示，中止时不写回 */
        // 中止是正常退场（卸载 / 新一轮解析），不写「解析失败」——卸载后写回只会落到
        // 已拆除的环境上。
        if (!signal.aborted) {
          setSaveError(errorText(error, "解析失败"));
        }
      } finally {
        // 只清自己这一轮的句柄：并发/重入时后一轮已覆盖了 ref，别误清它的 abort。
        if (parseAbortRef.current === abort) {
          parseAbortRef.current = null;
        }
      }
    },
    [finalizeParse, setSaveError],
  );

  /** 撤下单条子包的解析中标记（按子包维度的忙碌位，见 `use-parse-actions.ts` 的
   *  `onParseSingle`）。留在本 hook 里而不是搬过去：它是个 `setState` 包装，
   *  主 hook 的其它地方也用它，搬走会变成「两个模块互相递状态」。 */
  function clearPerPkgParsing(pkgPath: string) {
    setPerPkgParsing((parsing) => omitKey(parsing, pkgPath));
  }

  /* 三个解析入口（全部 / 单条子包 / 单个父目录）在 `use-parse-actions.ts`：
   * 它们只读已配路径与已发现子包、写进度与错误，与本 hook 的状态编排是两件事
   * （拆分前它们是内联在这里的四段函数，见那个文件头注）。 */
  /* oxlint-disable-next-line react/refs -- runParse/clearPerPkgParsing 体内读写 ref，但它们只在三个入口的事件回调里被调用（onParseAll 等由 onClick 触发），不在 render 期执行；与 use-cancel-task 的「ref 供异步回调读取」同一刻意模式。createParseActions 只在 render 期把它们收进返回对象，不调用。 */
  const { onParseAll, onParseSingle, onParseAllParent } = createParseActions({
    savedPaths,
    discoveredByParent,
    parseBusy,
    setError: setSaveError,
    setReport,
    setPerPkgParsing,
    runParse,
    clearPerPkgParsing,
  });

  return {
    parsing: parseBusy.busy,
    perPkgParsing,
    logs,
    consoleRef,
    logsRef,
    onParseAll,
    onParseSingle,
    onParseAllParent,
  };
}
