/**
 * ComfyUI 的**状态派生与探测**（`lifecycle` 的拆分件）。
 *
 * 一条链：`probeComfyUi`（按次探测）→ `computeComfyUiStatus`（进程快照 + 探测
 * 事实）→ `deriveAndLatch`（判决并落标记）→ `getComfyUiStatus`（带 TTL 缓存 +
 * 瞬时态覆盖）。纯派生在 `./lifecycle-derive`，本文件只做事实收集与落标记。
 */

import { probeComfyAtPort, probeComfyBase } from "./client";
import { getComfyRuntimeSnapshot, type ComfyRuntimeSnapshot } from "./status";
import { deriveComfyUiStatus } from "./lifecycle-derive";
import type { ComfyUiStatus } from "./lifecycle-types";
import {
  clearComfyDownLatch,
  COMFY_STATUS_TTL_MS,
  isComfyNotRunningHeld,
  isComfyStarting,
  isComfyStartingWindow,
  isComfyStopping,
  markComfyNotRunningProven,
  st,
  statusCache,
} from "./lifecycle-state";

/** 探测 ComfyUI 是否可达；成功返回实际可用的 base（可能带端口偏移）。
 *
 * 走 `probeComfyBase()`（按次探测）而不是 `resolveComfyBase()`：后者是带会话
 * 粘性的结论，一次「进程在、端口还没绑定」的探测会把配置地址缓存住，
 * ComfyUI 随后就绪时这里仍然返回 null —— 设置页的状态行就永远停在「正在启动…」
 * 翻不成「运行中」（ISSUE #344）。本函数只回答「此刻能不能用」，不该改会话结论。
 *
 * 超时统一由 `probeComfyBase()` 的 1.5s 决定（环回地址上真实监听的 ComfyUI
 * 应答是毫秒级，够用且能压住「未运行」时反复空扫的开销）；调用方传的
 * `timeoutMs` 保留在签名里只因多处按「探测预算」语义在传，不再单独生效。 */
export async function probeComfyUi(_timeoutMs = 2500): Promise<string | null> {
  return probeComfyBase();
}

/**
 * 关闭 ComfyUI：杀整棵进程树。
 * Windows 走 `taskkill /PID <pid> /T /F`（cmd 外壳死了不杀子进程会留下
 * python 孤儿锁住端口与日志文件）；POSIX 由 `killProcessTree` 向进程组
 * 发信号（拿不到组时单杀兜底），两条路径都收在 `~/lib/process/kill-process-tree`。
 *
 * 两种来源都能关：
 *   - bound（默认）：本进程持着子进程句柄 st.child，直接以其 PID 杀树；
 *   - keepAlive / 重启后接管：本进程没有 st.child（保活实例是 Start-Process
 *     中介拉起的孙进程 / 上一会话遗留的孤儿），改按配置路径的 main.py 在
 *     OS 进程表里定位 PID 再杀树——否则用户点「关闭」只会得到
 *     「不是本应用启动的」而永远关不掉上一会话保活下来的 ComfyUI（ISSUE #100）。
 */

export async function getComfyUiStatus(opts: { force?: boolean } = {}): Promise<ComfyUiStatus> {
  /* TTL 缓存 + 在途去重：状态行按秒轮询，每次轮询都重付一遍
   * 「PowerShell 进程表查询 + HTTP 探测」在本机要十几秒（ISSUE #346 的
   * `setting.comfyStatus 10457ms` 就是它），既让状态行刷新慢到看不出变化，
   * 也让每次慢查询都在日志面板留一条 warn 刷屏。
   *
   * 缓存的是**合并后的结论**而不是某一路事实：状态行显示的就是这条结论，
   * 缓存它就等于「同一个 TTL 窗口内只做一次判定」。
   * 启动 / 关闭 / 手动刷新等「事实即将或已经变化」的动作会先
   * `resetComfyUiStatus()`，不会读到旧结论。 */
  const cs = statusCache();
  const cached = cs.entry;
  if (opts.force !== true && cached !== undefined && Date.now() - cached.at < COMFY_STATUS_TTL_MS) {
    /* `starting` / `stopping` **不缓存**：它们是进程内计时器（启动单飞锁、
     * 关闭窗口）驱动的**瞬时**态，会独立于探测结果变化。把「启动中」缓存
     * 十几秒，设置页会在 ComfyUI 已经起来之后仍显示「启动中…」——这正是
     * ISSUE #344 的现象。缓存只覆盖探测出来的那部分事实。 */
    return withTransientFlags(cached.status);
  }
  /* 在途去重：并发查询（tRPC 批处理 / 连点刷新）共享同一次判定，
   * force 也一样——「强制」的语义是「不吃已有结论」，不是「再起一次重复探测」。 */
  if (cs.inflight) {
    return cs.inflight;
  }
  const task = computeComfyUiStatus().then((status) => {
    cs.entry = { at: Date.now(), status };
    cs.inflight = undefined;
    return status;
  });
  cs.inflight = task;
  return task;
}

/** 把瞬时态（starting / stopping）换成「此刻」的值，其余沿用缓存的探测结论。 */
function withTransientFlags(status: ComfyUiStatus): ComfyUiStatus {
  const starting = isComfyStarting();
  const stopping = isComfyStopping();
  if (status.starting === starting && status.stopping === stopping) {
    return status;
  }
  return { ...status, starting, stopping };
}

/* 状态判定 = 快照（进程在不在）+ HTTP 探测（接口通不通），但**先快照后探测**，
 * 且快照命中端口时不再走那条「重问一遍进程表」的通用探测。
 *
 * 为什么这个顺序是关键的（ISSUE #339 的残留延迟）：`probeComfyUi()` 底下要
 * `resolveComfyBase()`，而后者在配置了路径时会**再查一遍进程表**才决定探哪个
 * 地址——它不认快照刚拿到的事实，于是同一件事被问两遍，第二遍还是最贵的那个
 * （PowerShell 枚举 `Win32_Process`，本机 ~2.5s，超时 10s）。串起来就是
 * 「ComfyUI 明明已经在跑，打开设置页还要等一会才显示运行中」。
 *
 * 现在的路径：
 *   · 快照命中「进程 + 端口」→ 直接探那个端口（一条 HTTP，毫秒级）。
 *     这是「外部已经启动 ComfyUI」的主场景，也是用户抱怨的那条。
 *   · 快照拿不到端口（进程没找到 / 端口未绑定 / 只有 bound 判定）→ 才退回
 *     通用探测；那条路要负责「配置端口 / 环境变量 / 偏移端口」的发现，是
 *     快照覆盖不到的场景。
 *
 * 不把通用探测与快照**强行并发**：它自己也要查进程表，与快照的候选查询并发
 * 会在冷启动高负载的机器上同时拉起更多 PowerShell 枚举——那正是当初「进程表
 * 查询超时」的成因。快照内部已经把「同一件事的几种问法」并发了（见 status.ts），
 * 那批并发是必要且有界的，这里不再叠一层。 */

async function computeComfyUiStatus(): Promise<ComfyUiStatus> {
  /* 「启动中」窗口与「探明没在跑」的黏滞标记都在判定结束时按结论落位
   * （见 deriveAndLatch），所以判定入口**先采样**、不能等 await 回来再读。 */
  const starting = isComfyStarting();
  const stopping = isComfyStopping();
  const startingWindow = isComfyStartingWindow();
  const notRunningHeld = isComfyNotRunningHeld();
  const snap = await getComfyRuntimeSnapshot();
  /* 快照已定位到实例的监听端口 → 直连它，不再绕 `resolveComfyBase()`。
   * 探不通（实例刚起、/system_stats 还没就绪）时退回通用探测的结论——那可能
   * 从「配置端口 / 偏移端口」上发现同一个实例（快照的端口是 PID 的监听端口，
   * 正常情况下两者一致，退回只是兜底）。 */
  const probe =
    snap.running && snap.port !== null
      ? ((await probeComfyAtPort(snap.port)) ?? (await probeComfyUi(1500)))
      : await probeComfyUi(1500);
  /* 「启动中」是唯一会自动翻页的结论（进程在、端口还没绑定 → 下一秒端口就出来了），
   * 所以它是唯一必须**当场复核**的结论：拿到的快照说还在启动、HTTP 也没通时，
   * 丢掉这份（可能刚过期的）快照重新取一次事实再判，避免把 5s 轮询里的两次
   * 采样都押在同一份陈旧快照上、让状态行停在「ComfyUI 正在启动…」（ISSUE #344）。 */
  if (probe === null && snap.running && snap.port === null) {
    const [refreshed, reprobe] = await Promise.all([
      getComfyRuntimeSnapshot({ force: true }),
      probeComfyUi(1500),
    ]);
    return deriveAndLatch({
      starting,
      stopping,
      startingWindow,
      notRunningHeld,
      snap: refreshed,
      probe: reprobe,
    });
  }
  return deriveAndLatch({
    starting,
    stopping,
    startingWindow,
    notRunningHeld,
    snap,
    probe,
  });
}

/** 判定一条状态结论，并按结论维护两把「结论黏滞」标记。
 *
 *  为什么黏滞要挂在**状态判定**这层、而不是各自散在调用方：状态行就是这条
 *  结论的出口，结论跳变来自「同一台实例被相邻两次判定给出相反答案」，
 *  只有判定层知道上一句说了什么（ISSUE #442 的来回跳）。
 *
 *  两条标记的落位规则：
 *    · 结论是「未运行」且**这次真的查过进程表、且没有任何查询失败**（探明，
 *      不是探针抖动）→ 记一笔，接下来 COMFY_NOT_RUNNING_HOLD_MS 内不因更弱的
 *      证据改口；
 *    · 结论是「运行中」→ 一切都已确认活着，两把标记都清掉；
 *    · 「进程在、端口未绑定」→ 这就是「真的还在启动」：窗口跟着续期（好让紧随
 *      其后的探针抖动不打回「未运行」），「未运行」标记不动。 */

function deriveAndLatch(facts: {
  notRunningHeld: boolean;
  probe: string | null;
  snap: ComfyRuntimeSnapshot;
  starting: boolean;
  startingWindow: boolean;
  stopping: boolean;
}): ComfyUiStatus {
  const { snap, probe } = facts;
  const status = deriveComfyUiStatus({
    starting: facts.starting,
    stopping: facts.stopping,
    probe,
    snap,
    startingWindow: facts.startingWindow,
    notRunningHeld: facts.notRunningHeld,
  });
  if (status.up) {
    clearComfyDownLatch();
  } else if (status.probing) {
    /* 「检测中…」= 事实不可信：既不能坐实「未运行」，也不该让上一笔「探明没在跑」
     * 提前过期（那正是相邻两轮结论相反的来源）。 */
  } else if (snap.running || facts.starting) {
    /* 续期只认「真的还在启动」这两条证据：**快照探到活着的进程**（端口还没
     * 绑定 = 正在启动），或**拉起流程在进行**（`facts.starting` = 启动单飞锁）。
     *
     * **不认本轮结论里的 `starting`**：那个布尔的来源之一正是「启动窗口本身」
     * （见 deriveComfyUiStatus 第 4 步），拿它续期等于让窗口给自己续命 ——
     * 5s 轮询每次都把 12s 窗口推后一轮，于是启动失败（保活拉起后进程未出现 /
     * 进程秒退）之后，日志里已经写了失败，状态行却永久停在「ComfyUI 正在
     * 启动…」，连「启动 ComfyUI」按钮都跟着一起锁死。窗口是给「拉起动作 →
     * 就绪」那段空窗的缓冲，它的寿命只由真实时间与这两条证据决定。 */
    st.startingAt = Date.now();
  } else if (snap.didQueryProcTable && !snap.unverified) {
    markComfyNotRunningProven();
  }
  return status;
}

/**
 * 确保 ComfyUI 可用：可达则直接返回；不可达且配置了路径 + 自动启动时，
 * 拉起进程并轮询等待就绪。单飞锁保证并发任务/WS 重连只触发一次启动。
 *
 * 等待时长：`opts.timeoutMs` 缺省（undefined / null）= **不设硬超时**，一直
 * 等到就绪或进程退出——冷加载（重安装 / CUDA 初始化）慢起来没有准数，固定
 * 上限会在 ComfyUI 随后就绪时误报「启动超时」。设置页手动启动走无限等待
 * （实时日志可见、可随时手动关闭中止）；任务自动启动路径必须显式传
 * `COMFYUI_AUTOSTART_TIMEOUT_MS`，否则 reaper 的启动窗口会被无限拉长。
 */
