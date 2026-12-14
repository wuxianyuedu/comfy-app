"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import {
  refreshCustomNodes,
  getCustomNodesManifest,
  type ManifestNodeRaw,
} from "~/config/custom-nodes";
import { useBusyAction } from "~/components/ui/use-busy-action";

/* 三个解析入口（全部 / 单条子包 / 单个父目录）：见 use-parse-actions.ts 头注。 */
import { createParseActions } from "./use-parse-actions";
import { errorText } from "~/lib/error-message";
import { offsetWithin } from "~/lib/dom-rect";
import { tailWindowAppend } from "~/lib/page-window";
import { onNextFrame } from "~/lib/next-frame";
import { useExpansionSet, type ExpansionSet } from "~/components/ui/expansion-set";
import type {
  DiscoveredSubpkg,
  ParseLogEntry,
  ParseProgress,
  ParseReport,
  SettingsResp,
  SummaryPkg,
} from "../types";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";
import { omitKey } from "~/lib/omit-key";

import { deriveParentBlocks, deriveTotals, type ParentBlock } from "./custom-nodes-blocks";
import { consumeParseStream, consumeSettingsStream } from "./custom-nodes-stream";
import { isSettingsResp, parseSettingsBlob } from "./custom-nodes-stream-guards";

export type { ParentBlock } from "./custom-nodes-blocks";
export { consumeParseStream } from "./custom-nodes-stream";

/** 解析控制台日志的内存上限（规范 §2.1）：流式解析可能一次性吐出成百上千行，
 * 无上限会泄漏内存并让面板重渲染变贵。 */
const PARSE_LOG_MAX = 2000;

/** 自定义节点 / 本地工作流对话框的全部状态、派生数据与操作。
 *  容器与视图组件只消费这个 controller，不自己持有任何逻辑。 */
export type CustomNodesSettingsController = {
  byPath: Record<string, SummaryPkg>;
  consoleRef: RefObject<HTMLDivElement | null>;
  discoveredByParent: Record<string, Array<DiscoveredSubpkg>>;
  loading: boolean;
  logs: Array<ParseLogEntry>;
  logsRef: RefObject<HTMLDivElement | null>;
  manifestByNode: Record<string, ManifestNodeRaw>;
  /** 节点预览卡展开集合。 */
  nodeCardExpansion: ExpansionSet;
  /** 子包「节点清单」展开集合。 */
  nodeListExpansion: ExpansionSet;
  onParseAll: () => Promise<void>;
  onParseAllParent: (parent: string) => Promise<void>;
  onParseSingle: (pkgPath: string) => Promise<void>;
  open: boolean;
  parentBlocks: Array<ParentBlock>;
  /** 父目录展开集合（`~/components/ui/expansion-set`，规范 16 §16.2.4.17）。 */
  parentExpansion: ExpansionSet;
  parsing: boolean;
  perPkgParsing: Record<string, boolean>;
  progress: ParseProgress;
  report: ParseReport | null;
  savedPaths: Array<string>;
  /** 目录配置相关错误（如 ComfyUI 路径未配置）。 */
  saveErr: string | null;
  setOpen: Dispatch<SetStateAction<boolean>>;
  summary: SettingsResp["summary"];
  totalAcrossParents: {
    loaded: number;
    outdated: number;
    total: number;
    unimported: number;
  };
};

/** 延迟一拍 fire-and-forget 地拉一次数据，返回清定时器的 cleanup（三处 useEffect 共用）。
 *  cleanup 时同时 abort 在途请求（ISSUE #4288）：卸载/依赖变化后，响应不再写回界面。 */
function scheduleDeferredRefresh(run: (signal: AbortSignal) => Promise<unknown>): () => void {
  const abort = new AbortController();
  const timer = setTimeout(() => {
    void run(abort.signal);
  }, 0);
  return () => {
    clearTimeout(timer);
    abort.abort();
  };
}

export function useCustomNodesSettings(): CustomNodesSettingsController {
  const [open, setOpen] = useState(false);
  const [savedPaths, setSavedPaths] = useState<Array<string>>([]);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 进度分两阶段，均用「包数」而非「文件数」表达（shape/字段文档见 ./types.ts 的
  // ParseProgress）：scan 阶段 discovered 增长、total 未知；hash 阶段 done/total
  // 为已处理包数。进度条在 scan 期间用 CSS 动画（indeterminate），scan 宣布
  // total=M 时切换为确定的百分比。
  const [progress, setProgress] = useState<ParseProgress>({
    phase: "",
    done: 0,
    total: 0,
    discovered: 0,
    parent: "",
    msg: "",
  });
  /* 忙碌位走唯一出口（规范 16 §16.2.4.71）。 */
  const parseBusy = useBusyAction();
  const [perPkgParsing, setPerPkgParsing] = useState<Record<string, boolean>>({});
  const [report, setReport] = useState<ParseReport | null>(null);
  const [summary, setSummary] = useState<SettingsResp["summary"]>(null);
  const [discoveredByParent, setDiscoveredByParent] = useState<
    Record<string, Array<DiscoveredSubpkg>>
  >({});
  const [byPath, setByPath] = useState<Record<string, SummaryPkg>>({});
  const parentExpansion = useExpansionSet();
  /* 只取 `seedDefaults` 出来用在 `useCallback` 里：它的引用是稳定的
   * （`useExpansionSet` 里用 `useCallback([])` 给出），而 `parentExpansion`
   * 整个对象每次渲染都换引用（它带 `map`）—— 依赖整个对象会让这个
   * `useCallback` 每轮重建，那正是它此前 `[]` 想避免的事。 */
  const { seedDefaults: seedParentDefaults } = parentExpansion;

  const [logs, setLogs] = useState<Array<ParseLogEntry>>([]);
  /* 日志行的稳定序号：尾部窗口滚动时旧行被移出，每行靠 id 做 key 才能让
   * memo 行组件跳过重渲（ISSUE #4470）。ref 避免把序号塞进 state 触发额外渲染。 */
  const logSeqRef = useRef(0);
  const consoleRef = useRef<HTMLDivElement>(null);
  const logsRef = useRef<HTMLDivElement>(null);
  /* 卸载标记：见 fetchSettings 的 finally —— 那里有一个「让完成后提示停留
   * 800ms」的 setTimeout，它同样是一条脱离组件生命周期的链路。卸载后触发会
   * 落到已拆除的环境上（test 里表现为 React 读 window 抛
   * `ReferenceError: window is not defined`，`pnpm test` 因此随机非零退出，
   * 而用例层面全绿）。ISSUE #489。 */
  const progressHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* 在途解析的中止句柄（ISSUE #4470）：runParse 每次开始新建 controller 写进来，
   * 卸载时 abort —— 之后的 read() 判活失败、reader.cancel()、收尾请求不再发。
   * 与 progressHideTimerRef 同一条「脱离组件生命周期的链路」清理出口。 */
  const parseAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      if (progressHideTimerRef.current) {
        clearTimeout(progressHideTimerRef.current);
      }
      parseAbortRef.current?.abort();
    };
  }, []);

  // 原始 manifest（classType → 完整 spec），独立于 refreshCustomNodes() 填充的
  // 注册表：即使对话框刚打开、尚无消费者调用 refresh，也能渲染预览卡片。每次解析
  // 后重新拉取，使新导入的包无需硬刷新即可显示节点。
  const [manifestByNode, setManifestByNode] = useState<Record<string, ManifestNodeRaw>>({});
  // 每个子包：内联节点列表是否展开？
  // 子包内联节点清单是否展开？
  const nodeListExpansion = useExpansionSet();
  // 每个 classType：节点预览卡是否展开显示端口+控件？默认折叠 —— 一个 146 节点的
  // 包会产生海量叶子，全展开会过度膨胀。
  const nodeCardExpansion = useExpansionSet();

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

  /** 从服务端拉取设置并写入本地 state。首个 await 之前不做同步 setState，因此可直接
   *  从 effect 调用（React 19 规则：effect 内不 set-state）。想要重置 spinner 的调用方
   *  用 `reloadFromServer`。`signal`：卸载判活（ISSUE #4288）——调用方（deferred
   *  refresh 的 effect）在卸载时 abort，await 之后的写入据此不再落进已卸载的界面。
   *  用 signal 而不是读 ref：本函数经 `runParse` 在 render 期被传给
   *  `createParseActions`，react(refs) 禁止这条链上出现 ref 读取。 */
  const fetchSettings = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetchWithTimeout("/api/custom-nodes");
        const ct = res.headers.get("content-type") ?? "";
        const isStream = ct.includes("ndjson");

        if (!isStream) {
          // 缓存预热路径：服务端返回单个 JSON blob。
          const data: unknown = await res.json();
          if (!isSettingsResp(data)) {
            throw new Error(`读取配置失败（HTTP ${res.status}）`);
          }
          const parsed = parseSettingsBlob(data, res.status);
          if (signal?.aborted) {
            return;
          }
          setSavedPaths(parsed.paths);
          setSummary(parsed.summary);
          setReport(parsed.lastReport);
          setDiscoveredByParent(parsed.discoveredByParent);
          setByPath(parsed.byPath);
          seedParentDefaults(parsed.paths);
          return;
        }

        // 冷路径：读取 ndjson 进度事件流（消费器拆到模块级，见其说明）。
        const acc = await consumeSettingsStream(res, { setProgress, setSaveErr });
        if (signal?.aborted) {
          return;
        }
        setSavedPaths(acc.paths);
        setSummary(acc.summary);
        setReport(acc.lastReport);
        setDiscoveredByParent(acc.discoveredByParent);
        setByPath(acc.byPath);
        seedParentDefaults(acc.paths);
      } catch (error) {
        if (!signal?.aborted) {
          setSaveErr(errorText(error, "读取配置失败"));
        }
      } finally {
        /* 卸载后不再碰任何 state。原写法在 finally 里 `return` —— 那会吞掉
         * try/catch 抛出的任何异常（no-unsafe-finally 拦的正是这个形态）。 */
        if (!signal?.aborted) {
          setLoading(false);
          // 保留最终进度行短暂可见，让用户看到「完成」再消失；下次重置时清除。
          if (progressHideTimerRef.current) {
            clearTimeout(progressHideTimerRef.current);
          }
          progressHideTimerRef.current = setTimeout(() => {
            if (signal?.aborted) {
              return;
            }
            setProgress({
              phase: "",
              done: 0,
              total: 0,
              discovered: 0,
              parent: "",
              msg: "",
            });
          }, 800);
        }
      }
    },
    [seedParentDefaults],
  );

  /** 重置 spinner/状态再拉取。仅从事件处理器或异步回调调用（绝不在 effect 内同步调用）。 */
  const reloadFromServer = useCallback(() => {
    setLoading(true);
    setSaveErr(null);
    setProgress({
      phase: "",
      done: 0,
      total: 0,
      discovered: 0,
      parent: "",
      msg: "",
    });
    return fetchSettings();
  }, [fetchSettings]);

  useEffect(() => {
    if (!open) {
      return;
    }
    return scheduleDeferredRefresh(fetchSettings);
  }, [open, fetchSettings]);

  // 打开时 + 每次解析后（report state 在解析完成事件落地时更新）拉取原始 manifest。
  // 文件已在磁盘上、响应是小 JSON，开销低。
  const fetchManifest = useCallback(async () => {
    const manifest = await getCustomNodesManifest();
    if (manifest) {
      /* `nodes` 在 `ManifestResp` 里是必有字段（服务端总是给空表），不是可选。 */
      setManifestByNode(manifest.nodes);
    }
  }, []);
  useEffect(() => {
    if (!open) {
      return;
    }
    return scheduleDeferredRefresh(fetchManifest);
  }, [open, fetchManifest]);
  useEffect(() => {
    if (!report) {
      return;
    }
    return scheduleDeferredRefresh(fetchManifest);
  }, [report, fetchManifest]);

  const setSaveError = useCallback((msg: string | null) => {
    setSaveErr(msg);
  }, []);

  /** 解析流 done 事件的收尾：落报告、刷新注册表、以服务端状态回填。
   *  抽成独立 useCallback 既让 runParse 回到函数长度硬闸内（§12.13），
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
    [reloadFromServer],
  );

  /** 「跑一轮解析并收尾」——三处入口（全部 / 单个父目录 / 单个子包）共用。
   *
   *  AbortSignal 贯穿 fetch 与流消费（ISSUE #4470）：每次开始新建 controller 存进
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

  // 跨所有已配置父目录的扁平子包列表。一个顶层包（如 Anima-Artist-Mixer）即便用户
  // 输入的是父 custom_nodes 路径也只显示一次 —— 不渲染父卡片本身。
  // 按父目录分组，使用户能独立折叠/展开每个源目录。每个子行通过对接到 manifest 的
  // byPath 映射携带自己的 state（loaded / outdated / unimported / error / missing）。
  const parentBlocks = useMemo(
    () => deriveParentBlocks(savedPaths, discoveredByParent, byPath),
    [savedPaths, discoveredByParent, byPath],
  );

  const totalAcrossParents = useMemo(() => deriveTotals(parentBlocks), [parentBlocks]);

  return {
    open,
    setOpen,
    savedPaths,
    saveErr,
    loading,
    progress,
    parsing: parseBusy.busy,
    perPkgParsing,
    report,
    summary,
    discoveredByParent,
    byPath,
    parentExpansion,
    logs,
    consoleRef,
    logsRef,
    manifestByNode,
    nodeListExpansion,
    nodeCardExpansion,
    onParseAll,
    onParseSingle,
    onParseAllParent,
    parentBlocks,
    totalAcrossParents,
  };
}
