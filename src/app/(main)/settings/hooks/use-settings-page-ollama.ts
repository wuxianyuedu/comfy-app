"use client";

/**
 * 设置页「Ollama 本地模型服务」分区 sub-hook：状态行、探测、拉起、关闭；返回形状与主 hook 逐字段一致（§12.18）。
 * 拉起后按 `OLLAMA_READY` 退避轮询等就绪（冷启动远不止 2s，固定睡 2s 会让用户连点拉起多个 serve 抢端口）。
 * 两段进行态各配 ref（`startingRef` / `stoppingRef`）：轮询与关闭跨事件循环，state 判不出，进行期间探测不得覆盖状态行。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { runAsyncAction, type ActionReport } from "~/lib/async-action";
import { ollamaBaseUrl } from "~/lib/endpoints";
import { parseOllamaLogText } from "~/lib/log/log-ansi";
import {
  probeOllama as probeOllamaClient,
  startOllama as startOllamaClient,
  stopOllama as stopOllamaClient,
  type OllamaModel,
} from "~/lib/llm/ollama-client";
import { OLLAMA_READY } from "~/lib/retry-policy";
import { sleep } from "~/lib/with-timeout";
import {
  useRuntimeLogSource,
  type RuntimeLogController,
} from "~/components/studio/logs/use-runtime-log-source";
import type { OllamaStatus } from "./use-settings-page-types";

/** 拉起后轮询的次数与间隔：直接沿用 `OLLAMA_READY` 的退避表（同 retry-policy 一处口径）。 */
const OLLAMA_START_POLL_TIMES = OLLAMA_READY.maxAttempts;
const OLLAMA_START_POLL_INTERVAL_MS = OLLAMA_READY.baseMs;

export type UseSettingsOllama = {
  ollamaLog: RuntimeLogController & { active: boolean };
  ollamaModels: Array<OllamaModel>;
  ollamaStarting: boolean;
  ollamaStatus: OllamaStatus;
  ollamaStopping: boolean;
  startOllama: () => Promise<void>;
  stopOllama: () => Promise<void>;
  /** 连接测试（#5820）：用当前草稿里的 Base URL 探测，不依赖「由本应用启动」。 */
  testConnection: (baseUrl: string) => Promise<void>;
};

export function useSettingsOllama({
  llmBaseUrl,
  providerIsLocal,
  showFlash,
}: {
  /** 从 llmDraft 里取出的 baseUrl；空串代表「未填」。 */
  llmBaseUrl: string;
  /** 当前 provider 是否是本地（远端 provider 下无需探测）。 */
  providerIsLocal: boolean;
  /** 整页提示条通道。 */
  showFlash: ActionReport;
}): UseSettingsOllama {
  const [status, setStatus] = useState<OllamaStatus>("checking");
  const [models, setModels] = useState<Array<OllamaModel>>([]);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  /* 启动 / 关闭流程期间状态行的持有权标记：期间挂载触发的探测不得覆盖。
   * 关闭动作（终止进程树 + 等端口释放）最长可挂 5s，其间探测会把状态行抢回
   * 「未运行」并重开「关闭 Ollama」按钮（#103「操作后状态被覆盖」族问题）。 */
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);

  /** 静默探测：不发「检测中」、不与其他探测互相覆盖状态。 */
  const probeOllamaSilent = useCallback(async (baseUrl: string) => {
    const result = await probeOllamaClient(baseUrl);
    if (startingRef.current || stoppingRef.current) {
      return;
    }
    if (result.up) {
      setModels(result.models);
      setStatus("up");
      return;
    }
    setModels([]);
    setStatus("down");
  }, []);

  /** 探测并把结果落到状态行。启动流程内部轮询禁用此函数（见 probeOllamaSilent）。 */
  const probeOllama = useCallback(
    async (baseUrl: string) => {
      if (startingRef.current || stoppingRef.current) {
        return;
      }
      setStatus("checking");
      await probeOllamaSilent(baseUrl);
    },
    [probeOllamaSilent],
  );

  // baseUrl 变化或本地 provider 切换时重新探测。
  // 只有「本地 provider + 已填 baseUrl」才有得探测；否则说明当前没有可探测的
  // Ollama（provider 是远端、或还没填地址），若仍停留在初始 / 遗留的 checking
  // 态，状态行会一直「检测 Ollama 服务…」转圈永不结束——这里落定为 down。
  useEffect(() => {
    if (!providerIsLocal || !llmBaseUrl) {
      const settle = setTimeout(() => {
        setStatus((prev) => (prev === "checking" ? "down" : prev));
      }, 0);
      return () => {
        clearTimeout(settle);
      };
    }
    const timer = setTimeout(() => {
      void probeOllama(llmBaseUrl);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [providerIsLocal, llmBaseUrl, probeOllama]);

  const testConnection = useCallback(
    async (baseUrl: string) => {
      const target = baseUrl.trim();
      if (target === "") {
        /* 示例地址从 `endpoints.ts` 取，不在文案里再写一遍（规范 §12.14：默认端口
         * 单点定义）。写死字面量（#6425）会在默认端口 / 回环地址改动后仍显示旧值，
         * 把用户往一个已不成立的示例地址上带。 */
        showFlash("err", `请先填写 Base URL（例如 ${ollamaBaseUrl()}）`);
        return;
      }
      setStatus("checking");
      const result = await probeOllamaClient(target);
      if (result.up) {
        setModels(result.models);
        setStatus("up");
        showFlash("ok", `连接成功：发现 ${String(result.models.length)} 个模型`);
        return;
      }
      setModels([]);
      setStatus("down");
      showFlash(
        "err",
        "连接失败：地址不可达或不是 Ollama（确认服务在运行、Base URL 含端口且返回 /api/tags）",
      );
    },
    [showFlash],
  );

  const startOllama = useCallback(async () => {
    setStarting(true);
    startingRef.current = true;
    setStatus("starting");
    /* 「拉起 → 轮询等就绪 → 超时抛错」整段交给出口报成败：失败路径的文案
     *（含超时那句自带可执行动作的说明）走 `errorMessage`，成功静默
     *（状态行自己会变成「已运行」，是这条账里唯一不需要额外说一句的落点）。 */
    const result = await (async () => {
      try {
        return await runAsyncAction(
          async () => {
            await startOllamaClient();
            // 轮询等就绪再交回控制权：期间保持「启动中…」按钮禁用。
            for (let i = 0; i < OLLAMA_START_POLL_TIMES; i++) {
              if (llmBaseUrl) {
                // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
                const probe = await probeOllamaClient(llmBaseUrl);
                if (probe.up) {
                  setModels(probe.models);
                  setStatus("up");
                  return;
                }
              }
              // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
              await sleep(OLLAMA_START_POLL_INTERVAL_MS);
            }
            throw new Error(
              "Ollama 启动超时：进程可能未成功运行，请确认已安装 Ollama 并可手动执行 ollama serve",
            );
          },
          { report: showFlash, failureText: "启动 Ollama 失败" },
        );
      } finally {
        setStarting(false);
        startingRef.current = false;
      }
    })();
    // 超时 / 失败后兜底探一次，让状态行和进程的真实情况对齐
    if (!result.ok && llmBaseUrl) {
      await probeOllamaSilent(llmBaseUrl);
    }
  }, [llmBaseUrl, probeOllamaSilent, showFlash]);

  const stopOllama = useCallback(async () => {
    setStopping(true);
    stoppingRef.current = true;
    /* 「停止 → 重新探测」两段都跑（无论成败状态行都要对齐），
     * 所以探测不进 `action` —— 它在 finally 的语义上，不在成功分支上。 */
    try {
      await runAsyncAction(() => stopOllamaClient(), {
        report: showFlash,
        failureText: "关闭 Ollama 失败",
        successText: "Ollama 已关闭",
      });
    } finally {
      setStopping(false);
      stoppingRef.current = false;
    }
    // 停止后重新探测，状态行回到「未运行」
    if (llmBaseUrl) {
      await probeOllama(llmBaseUrl);
    }
  }, [llmBaseUrl, probeOllama, showFlash]);

  const logActive = starting || status === "starting";
  const log = useRuntimeLogSource({
    source: "ollama-runtime",
    active: logActive,
    /* Ollama 落盘的是 logrus 纯文本（无 ANSI 码），按 level= 语义上色 */
    parse: parseOllamaLogText,
  });

  return {
    ollamaStatus: status,
    ollamaModels: models,
    ollamaStarting: starting,
    ollamaStopping: stopping,
    ollamaLog: { ...log, active: logActive },
    startOllama,
    stopOllama,
    testConnection,
  };
}
