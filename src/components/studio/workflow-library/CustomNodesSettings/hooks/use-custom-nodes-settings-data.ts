"use client";

/**
 * 自定义节点设置的「服务端数据」子 hook（use-custom-nodes-settings 的拆分件）：
 * 持有配置快照与原始 manifest，负责拉取（含冷路径 ndjson 进度流）。
 * 日志 / 解析流收尾 / 三处解析入口在 use-custom-nodes-settings-parse.ts。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { getCustomNodesManifest, type ManifestNodeRaw } from "~/config/custom-nodes";
import { errorText } from "~/lib/error-message";
import type {
  DiscoveredSubpkg,
  ParseProgress,
  ParseReport,
  SettingsResp,
  SummaryPkg,
} from "../types";
import { fetchWithTimeout } from "~/lib/network/fetch-with-timeout";

import { consumeSettingsStream } from "./custom-nodes-stream";
import { isSettingsResp, parseSettingsBlob } from "./custom-nodes-stream-guards";

/** 延迟一拍 fire-and-forget 地拉一次数据，返回清定时器的 cleanup（三处 useEffect 共用）。
 *  cleanup 时同时 abort 在途请求：卸载/依赖变化后，响应不再写回界面。 */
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

type CustomNodesSettingsDataDeps = {
  open: boolean;
  /** 父目录展开集合的 `seedDefaults`（引用稳定，可直接进 useCallback 依赖）。 */
  seedParentDefaults: (keys: ReadonlyArray<string>) => void;
};

type CustomNodesSettingsData = {
  byPath: Record<string, SummaryPkg>;
  discoveredByParent: Record<string, Array<DiscoveredSubpkg>>;
  loading: boolean;
  manifestByNode: Record<string, ManifestNodeRaw>;
  progress: ParseProgress;
  reloadFromServer: () => Promise<void>;
  report: ParseReport | null;
  savedPaths: Array<string>;
  saveErr: string | null;
  setReport: (report: ParseReport | null) => void;
  setSaveError: (msg: string | null) => void;
  summary: SettingsResp["summary"];
};

export function useCustomNodesSettingsData({
  open,
  seedParentDefaults,
}: CustomNodesSettingsDataDeps): CustomNodesSettingsData {
  const [savedPaths, setSavedPaths] = useState<Array<string>>([]);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 进度分两阶段（包数计数），字段含义见 ./types.ts 的 ParseProgress。
  const [progress, setProgress] = useState<ParseProgress>({
    phase: "",
    done: 0,
    total: 0,
    discovered: 0,
    parent: "",
    msg: "",
  });
  const [report, setReport] = useState<ParseReport | null>(null);
  const [summary, setSummary] = useState<SettingsResp["summary"]>(null);
  const [discoveredByParent, setDiscoveredByParent] = useState<
    Record<string, Array<DiscoveredSubpkg>>
  >({});
  const [byPath, setByPath] = useState<Record<string, SummaryPkg>>({});
  /* 卸载标记：fetchSettings 的 finally 里那个 800ms 的 setTimeout 同样是一条
   * 脱离组件生命周期的链路，卸载后必须清掉才不会落到已拆除的环境上。 */
  const progressHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (progressHideTimerRef.current) {
        clearTimeout(progressHideTimerRef.current);
      }
    };
  }, []);

  /** 从服务端拉取设置并写入本地 state。首个 await 之前不做同步 setState，因此可直接
   *  从 effect 调用（React 19 规则：effect 内不 set-state）。想要重置 spinner 的调用方
   *  用 `reloadFromServer`。`signal`：卸载判活 ——调用方（deferred refresh 的 effect）
   *  在卸载时 abort，await 之后的写入据此不再落进已卸载的界面。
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
        /* catch-ignore: 失败原因已写入配置读取错误提示，不重抛 */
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

  // 原始 manifest（classType → 完整 spec），独立于 refreshCustomNodes() 填充的
  // 注册表：即使对话框刚打开、尚无消费者调用 refresh，也能渲染预览卡片。每次解析
  // 后重新拉取，使新导入的包无需硬刷新即可显示节点。
  const [manifestByNode, setManifestByNode] = useState<Record<string, ManifestNodeRaw>>({});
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

  return {
    savedPaths,
    saveErr,
    loading,
    progress,
    report,
    summary,
    discoveredByParent,
    byPath,
    manifestByNode,
    setReport,
    setSaveError,
    reloadFromServer,
  };
}
