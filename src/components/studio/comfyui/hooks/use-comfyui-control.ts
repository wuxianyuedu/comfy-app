"use client";

/**
 * 侧栏「ComfyUI」页业务逻辑层（规范 17 §17.2 第②层）：本机后端现在什么状态、开/关/打开看看。
 * 由设置页「创作后端」分区搬来（ISSUE #1900）—— 那一侧只留配置（路径/解释器/端口/启动参数/自动拉起），
 * 运行态与启动日志归本页；运行时整块交接、不复制实现，避免两份状态漂移。
 * 启动不再「先保存草稿再拉起」：本页无草稿，服务端按库里那一行拉起；视图写出将按哪条路径启动（instance）。 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import { fireAndForget, runAsyncAction } from "~/lib/async-action";
import { errorText } from "~/lib/error-message";
import { useShellTabs } from "~/lib/shell/shell-tabs-store";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import { openComfyTab, type OpenComfyTabResult } from "~/lib/comfy/comfy-tab-client";
import { shouldUseBrowserTab } from "~/lib/comfy/comfy-embed";
import { useTRPC } from "~/trpc/react";

import { useExternalAction } from "~/components/ui/use-external-action";
import { useViewTabActive } from "~/components/ui/view-tab-active";
import { useComfyQueue } from "~/components/studio/hooks/use-comfy-queue";
import { useToast } from "~/components/studio/ToastProvider";
import { useRuntimeLogSource } from "~/components/studio/logs/use-runtime-log-source";
import { useComfyStateEvents } from "./use-comfy-state-events";

/** 事件通道之外兜底轮询节奏（毫秒）。留它是因长轮询断开/服务重启/事件丢失时界面不能停在旧结论；
 * 30s 而非 5s：主角是事件，这条只是「万一主通道坏了」的后备 —— 节奏按「多久发现通道坏了」定。 */
const COMFY_STATUS_FALLBACK_MS = 30_000;

/**
 * 「给定地址开页签」的共用出口（ISSUE #5053）：桌面壳里复用稳定 id `comfyui`
 * 的页签（同 id 只刷新 url，不叠重复页签），可嵌时加载传入的完整 url（可带
 * `#rootId` 深链），不可嵌时仍留在页签里给可读说明。
 * 浏览器形态的 `window.open` 由调用方在 await 之前同步执行（弹窗拦截器口径），
 * 这里只负责页签那一半 —— 「打开查看」与 App Mode 深链共用本函数，避免两份
 * 页签参数漂移。
 */
export async function openComfyAtUrl(args: {
  /** 运行中的 ComfyUI base（内嵌判决与 blockedUrl 都用它） */
  base: string;
  /** 应用自身的 origin */
  origin: string;
  /** 要加载的完整地址（App Mode 深链时带 `#rootId`） */
  url: string;
}): Promise<OpenComfyTabResult> {
  const decision = await openComfyTab(args.base, args.origin);
  useShellTabs.getState().openTab({
    id: "comfyui",
    label: "ComfyUI",
    url: decision.target === "embed" ? args.url : decision.embedUrl,
    closable: true,
    blockedReason: decision.target === "blocked" ? decision.detail : null,
    /* 不可嵌时把地址一并带进说明：用户能复制到浏览器自查，也能判断
     * 是外壳拦的还是 ComfyUI 自己拦的（ISSUE #310）。 */
    blockedUrl: decision.target === "blocked" ? decision.base : null,
  });
  return decision;
}

export function useComfyuiControl() {
  const trpc = useTRPC();
  /* 反馈通道走 toast：这一页是工作区里的普通视图（不是设置页那种「一页到底」的
   * 表单文档），动作结果是**这一刻**的事，留在屏幕上不占版面。 */
  const toast = useToast();
  /* 关闭 / 卸载的破坏面提示（#5818）：ComfyUI 自身队列在跑 / 排队的条数。 */
  const comfyQueue = useComfyQueue();

  const [comfyStarting, setComfyStarting] = useState(false);
  const [comfyStopping, setComfyStopping] = useState(false);
  const [comfyOpening, setComfyOpening] = useState(false);
  const [comfyFreeing, setComfyFreeing] = useState(false);
  const [lastActionError, setLastActionError] = useState<{
    action: "start" | "stop" | "unload" | "unloadCache";
    message: string;
  } | null>(null);

  /* 页签隐藏时不轮询、不挂长轮询（ISSUE #4598）：disabled 期间查询不发请求，
   * refetchInterval 停摆，SSE 一起摘下；切回当前页时 enabled 翻真、数据过
   * staleTime 自动补拉（动作里的 refetch 不受 enabled 影响，照常可用）。 */
  const isTabActive = useViewTabActive();

  const comfyStartM = useMutation(trpc.setting.comfyStart.mutationOptions());
  const comfyStopM = useMutation(trpc.setting.comfyStop.mutationOptions());
  const comfyOpenM = useMutation(trpc.setting.comfyOpen.mutationOptions());
  const comfyFreeM = useMutation(trpc.setting.comfyFree.mutationOptions());

  /* 安装形态：fs-only 的毫秒级判据 —— 不进状态轮询，与首屏同批发出。
   * 本页读它只为一件事：说清「将按哪个安装形态启动」，以及路径没配时给出口。 */
  const comfyInstanceQ = useQuery(
    trpc.setting.comfyInstance.queryOptions(undefined, { enabled: isTabActive }),
  );

  /* 状态查询：**事件驱动为主、低频轮询兜底**（与搬迁前同一口径 —— 5s 那一拍
   * 的原话是「外部拉起的实例要被及时认出来」，而这件事现在有更直接的答案：
   * 服务端一认出变化就经 `/api/comfy/state` 推过来，变化一到立刻重问一次）。 */
  const comfyStatusQ = useQuery(
    trpc.setting.comfyStatus.queryOptions(undefined, {
      refetchInterval: COMFY_STATUS_FALLBACK_MS,
      refetchIntervalInBackground: false,
      enabled: isTabActive,
    }),
  );

  /* 服务端「运行态变了」的订阅：变化一到就重问一次状态。四条门控都与
   * 「此刻重问有没有意义」对齐（见 `use-comfy-state-events`）。
   * `refetch` 不走 `void`：`fireAndForget` 是库里唯一允许悬空 Promise 的出口。 */
  useComfyStateEvents({
    paused: comfyOpening || comfyStarting || !isTabActive,
    /* 刻意不另开日志：这条失败（重问状态没成）自己就有可见出口 —— 状态行留在
     * 上一次的结论上、30s 兜底轮询随后再试一次，用户看得到结果；而它最常见的
     * 成因（服务正在重启）每重启一次打一行只是噪声。 */
    onChange: () => {
      fireAndForget(comfyStatusQ.refetch(), () => undefined);
    },
  });

  /* ── 启动 / 关闭 ───────────────────────────────────────── */
  const startComfy = useCallback(async () => {
    setComfyStarting(true);
    try {
      await runAsyncAction(
        async () => {
          const result = await comfyStartM.mutateAsync({});
          await comfyStatusQ.refetch();
          // 启动后形态可能变（用户刚在设置页改了路径）：重判一次，页上的
          // 「按哪个形态启动」不会停在旧结论上。
          await comfyInstanceQ.refetch();
          /* 端点返回 `{ ok, detail }` 的信封（服务端自己探过启动结果），
           * 交给出口按同一口径读 —— 调用处不再写 `result.ok ? "ok" : "err"`。 */
          return result;
        },
        {
          report: (kind, text) => {
            if (kind === "ok") {
              setLastActionError(null);
              toast.success(text);
              return;
            }
            setLastActionError({ action: "start", message: text });
            toast.error(text);
          },
          failureText: "启动 ComfyUI 失败",
        },
      );
    } finally {
      setComfyStarting(false);
    }
  }, [comfyStartM, comfyStatusQ, comfyInstanceQ, toast]);

  const stopComfy = useCallback(
    async (options: { force?: boolean } = {}) => {
      setComfyStopping(true);
      try {
        await runAsyncAction(
          async () => {
            const result = await comfyStopM.mutateAsync(options);
            await comfyStatusQ.refetch();
            return result;
          },
          {
            report: (kind, text) => {
              if (kind === "ok") {
                setLastActionError(null);
                toast.success(text);
                return;
              }
              setLastActionError({ action: "stop", message: text });
              toast.error(text);
            },
            failureText: "关闭 ComfyUI 失败",
          },
        );
      } finally {
        setComfyStopping(false);
      }
    },
    [comfyStopM, comfyStatusQ, toast],
  );

  /* ── 卸载模型 / 卸载模型和执行缓存（ISSUE #4637）────────────────
   * 同一个端点（ComfyUI `POST /free`）的两档力度：`freeMemory=false` 只卸
   * 显存里的模型权重；`true` 连执行缓存 / 非图像内存一起释放。共用一个
   * busy 态 —— 两颗按钮互斥按下，避免并发发两份卸载请求。 */
  const freeMemory = useCallback(
    async (alsoClearCache: boolean) => {
      setComfyFreeing(true);
      try {
        await runAsyncAction(
          async () => {
            const result = await comfyFreeM.mutateAsync({ freeMemory: alsoClearCache });
            /* 卸载会改显存 / 内存占用：底部状态栏那一路统计随下一次轮询自会刷新，
             * 这里只需把服务端给的结论交给提示条（信封 detail 优先于手写文案）。 */
            return result;
          },
          {
            report: (kind, text) => {
              if (kind === "ok") {
                setLastActionError(null);
                toast.success(text);
                return;
              }
              setLastActionError({
                action: alsoClearCache ? "unloadCache" : "unload",
                message: text,
              });
              toast.error(text);
            },
            failureText: alsoClearCache ? "卸载模型和执行缓存失败" : "卸载模型失败",
          },
        );
      } finally {
        setComfyFreeing(false);
      }
    },
    [comfyFreeM, toast],
  );

  const unloadModels = useCallback(() => freeMemory(false), [freeMemory]);
  const unloadModelsWithCache = useCallback(() => freeMemory(true), [freeMemory]);

  /* ── 打开（页签内嵌 / 浏览器）───────────────────────────── */
  const openComfy = useCallback(async () => {
    /* 浏览器 / dev 形态：不内嵌、不占应用内页签栏，直接把 ComfyUI 交给新浏览器
     * 页签。window.open 必须在任何 await 之前同步调用才不被弹窗拦截器拦下，所以
     * 这条分支放在 refetch 之前，用状态轮询已缓存的 base（浏览器里轮询很勤，基本
     * 是新鲜的）；拿不到缓存才退回 refetch（冷启动罕见路径）。见 comfy-embed.ts
     * `shouldUseBrowserTab` 的形态说明。 */
    if (shouldUseBrowserTab(isDesktopShell())) {
      const cached = comfyStatusQ.data?.base ?? null;
      if (cached !== null && cached !== "") {
        window.open(cached, "_blank", "noopener,noreferrer");
        toast.success(`已在新浏览器页签打开 ComfyUI（${cached}）`);
        return;
      }
      setComfyOpening(true);
      try {
        const fresh = await comfyStatusQ.refetch();
        const base = fresh.data?.base ?? null;
        if (base === null || base === "") {
          toast.error("ComfyUI 未在运行，请先点「启动 ComfyUI」再打开查看");
          return;
        }
        window.open(base, "_blank", "noopener,noreferrer");
        toast.success(`已在新浏览器页签打开 ComfyUI（${base}）`);
      } finally {
        setComfyOpening(false);
      }
      return;
    }

    setComfyOpening(true);
    try {
      await runAsyncAction(
        async () => {
          /* 点「打开查看」前先要一份新鲜状态：用户此刻的意图就是「打开我在运行的
           * 实例」，拿几秒前的旧结论会直接报「未在运行」并把按钮禁用掉（ISSUE #339
           * 里「外部已经启动了，界面却打不开」的观感来源）。 */
          const fresh = await comfyStatusQ.refetch();
          const base = fresh.data?.base ?? comfyStatusQ.data?.base ?? null;
          if (base === null || base === "") {
            return {
              ok: false,
              detail: "ComfyUI 未在运行，请先点「启动 ComfyUI」再打开查看",
            };
          }
          /* 桌面壳：打开方式由服务端探测结论决定（ISSUE #310）——目标是**只有多页签**、
           * 不弹第二个窗口。正常情况下 ComfyUI 由本应用拉起、启动参数带了
           * `--enable-cors-header`，跨源不会被 origin-only 中间件拦 403，直接内嵌；
           * 万一判到不可嵌（外部实例不受本应用参数控制等），页签照常打开、里面渲染
           * 可读说明 —— 仍留在同一个窗口里，不另开窗口。 */
          /* 用稳定 id 打开 / 复用同一页签；页签参数只在这一处写（#5053 抽出）。 */
          const decision = await openComfyAtUrl({
            url: base,
            base,
            origin: window.location.origin,
          });
          return {
            ok: decision.target === "embed",
            detail: decision.detail,
          };
        },
        {
          report: (kind, text) => (kind === "ok" ? toast.success(text) : toast.error(text)),
          failureText: "打开 ComfyUI 失败",
        },
      );
    } finally {
      setComfyOpening(false);
      // 无论成败都刷新状态行，修正探测抖动（如进程查询超时）造成的「未运行」显示。
      await comfyStatusQ.refetch();
    }
  }, [comfyStatusQ, toast]);

  /* 「在浏览器打开」＝把 ComfyUI 交给系统默认浏览器，与页签内嵌是并列出口，不改变页签行为。
   * 端点用 comfyOpen 而非 openExternal：地址由服务端先 probe，不采信前端旧 base
   *（用户点按钮时可能已隔很久、端口已变，旧地址会打开空白页）。
   * 与 openComfy 一样先 refetch 一次状态，避免用几秒前的旧结论误报「未运行」。 */
  const openComfyInBrowserAction = useExternalAction({
    target: "browser",
    report: (kind, text) => (kind === "ok" ? toast.success(text) : toast.error(text)),
  });
  const openComfyInBrowser = useCallback(async () => {
    await openComfyInBrowserAction.run(async () => {
      await comfyStatusQ.refetch();
      return comfyOpenM.mutateAsync();
    });
  }, [openComfyInBrowserAction, comfyOpenM, comfyStatusQ]);

  /* ── 启动日志 ────────────────────────────────────────────
   * 追加不轮转的文件（多次启动的行混在一起），服务端按会话横幅切分后回
   * 「会话列表 + 选中会话正文」。`active` = 正在启动 → 每秒跟随本次启动；
   * 否则挂载 / 刷新时取一次。 */
  const comfyLogActive = comfyStarting || comfyStatusQ.data?.starting === true;
  const comfyLog = useRuntimeLogSource({
    source: "comfyui-runtime",
    active: comfyLogActive,
  });

  const status = comfyStatusQ.data;
  const prevUpRef = useRef<boolean | null>(null);
  useEffect(() => {
    const up = status?.up ?? null;
    if (prevUpRef.current !== null && up !== prevUpRef.current) {
      setLastActionError(null);
    }
    prevUpRef.current = up;
  }, [status?.up]);

  const retryLastAction = useCallback(async () => {
    if (!lastActionError) {
      return;
    }
    if (lastActionError.action === "start") {
      await startComfy();
      return;
    }
    if (lastActionError.action === "stop") {
      await stopComfy();
      return;
    }
    if (lastActionError.action === "unload") {
      await unloadModels();
      return;
    }
    await unloadModelsWithCache();
  }, [lastActionError, startComfy, stopComfy, unloadModels, unloadModelsWithCache]);

  /* #6096：状态查询本身失败（服务端没答 / 连接断）且没有可用旧数据时，不能断言
   * 「未运行」——那是把「读不到」说成「没在跑」。这里在 `return` 之前算好，避免在对象
   * 字面量里对 `comfyStatusQ` 做控制流收窄。 */
  const statusError =
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    status === undefined || status === null
      ? comfyStatusQ.isError
        ? errorText(comfyStatusQ.error, "ComfyUI 状态读取失败")
        : null
      : null;

  return {
    /** 状态查询本身失败的可读原因（#6096：读失败 ≠ ComfyUI 未运行）。null = 有答复 / 还在首帧。 */
    statusError,
    /** 运行态（四态投影见 `comfyui-control-config`）。 */
    status: status
      ? {
          up: !!status.up,
          starting: !!status.starting,
          probing: !!status.probing,
          stopping: !!status.stopping,
          base: status.base ?? null,
          port: status.port,
          via: status.via ?? null,
          commandLine: status.commandLine ?? null,
          /* 库里已保存的路径（服务端 `comfyStatus` 一直有这一格，此前视图没收）：
           * 它是启动动作**实际会用的那一条**，写在页上让「改了没保存」当场可见。 */
          path: status.path,
        }
      : null,
    /** 安装形态（路径没配时为 null，视图据此给「去设置」出口）。 */
    instance: comfyInstanceQ.data ?? null,
    starting: comfyStarting,
    stopping: comfyStopping,
    opening: comfyOpening,
    browserOpening: openComfyInBrowserAction.busy,
    /** 卸载动作进行中（两档共享，互斥禁用）。 */
    freeing: comfyFreeing,
    /** 最近一次启动/关闭/卸载失败（#5939）：常驻在状态卡里，不只靠 toast。 */
    lastActionError,
    /** ComfyUI 队列里正在执行 / 等待的任务数（确认弹窗的后果文案读它）。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    queuePending: comfyQueue.comfy.pending ?? 0,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    queueRunning: comfyQueue.comfy.running ?? 0,
    startComfy,
    stopComfy,
    /** 卸载已加载的模型（ComfyUI `POST /free`，`free_memory=false`）。 */
    unloadModels,
    /** 卸载模型并连执行缓存一起释放（`free_memory=true`，更彻底）。 */
    unloadModelsWithCache,
    openComfy,
    openComfyInBrowser,
    retryLastAction,
    /** 「立刻再问一次」—— 状态本身事件驱动，这颗是「我不信刚才那一拍」的出口。 */
    refreshStatus: async () => {
      await comfyStatusQ.refetch();
    },
    /* `active` = 「正在跟随本次启动」，由本 hook 的判据给（RuntimeLogBox 用它
     * 显示「跟随中」并决定刷新按钮的语义）。 */
    log: { ...comfyLog, active: comfyLogActive },
  };
}

export type ComfyuiControlController = ReturnType<typeof useComfyuiControl>;
