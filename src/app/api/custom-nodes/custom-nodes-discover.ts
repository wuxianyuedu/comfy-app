/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/**
 * `/api/custom-nodes` 的**子包发现**两条通道（路由的拆分件）。
 *
 * `runDiscover` 是一次性调用（聚合结果直接返回），`runDiscoverStreaming` 是流式
 * 版本（`PROGRESS::` 行转成进度事件、收尾给 discover_done）。两者共用同一个
 * 短缓存：界面上一改路径就会调它，不起缓存等于每次都 spawn 一个 Python。
 *
 * 候选解释器与顺序**不在这里写**（台账 A14）：字面量表一旦落在调用点，`py` 就少一个
 * `-3`，而 Windows 上的第一候选也不是 `python3`。见 `~/lib/process/python-run`。
 */
import { spawn } from "node:child_process";

import { createStreamChildGuard, spawnCapture } from "./python-child";
import { readDiscoveredPackages } from "./parse-guards";
import { errorText } from "~/lib/error-message";
import { parseJsonUnknown } from "~/lib/core/json-parse";
import {
  forEachOutputLine,
  isInterpreterMiss,
  missingInterpreterMessage,
  pythonAttempts,
} from "~/lib/process/python-run";
import type { DiscoveredSubpkg, SettingsStreamEvent } from "~/lib/comfyui/custom-nodes-stream";

/* 对一组父目录跑只读的 `discover` 模式并返回子包。
 * 做短暂缓存，因为界面上路径输入一变就会调它。 */
export const discoverCache = new Map<string, { at: number; result: Array<DiscoveredSubpkg> }>();

/* 缓存容量上限。必须设：键由请求体里的父目录列表拼成（外部可控），而 TTL 只在
 * 读的时候判 —— 过期的条目本身会一直留在表里，不设界就是无上限增长。 */
const DISCOVER_CACHE_MAX = 32;

/** 写缓存并把容量压回上限：超出时淘汰最早插入的键（Map 的插入序）。 */
function rememberDiscover(key: string, result: Array<DiscoveredSubpkg>): void {
  discoverCache.delete(key);
  discoverCache.set(key, { at: Date.now(), result });
  while (discoverCache.size > DISCOVER_CACHE_MAX) {
    const oldest = discoverCache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    discoverCache.delete(oldest);
  }
}

/* 在飞的探测任务（键 = 父目录）：同一父目录的并发请求**共享同一次扫描**，不各起
 * 一组 Python 子进程。冷路径（缓存未命中）正是最贵的那一拍，而「缓存冷」的时刻
 * 恰恰也是并发请求最容易撞在一起、各自都判成「冷」的时刻 —— 只靠 5s 缓存挡不住它。
 * 与 RPC 单飞同一条纪律：只共享「时序与结果」，进程的取消仍由发起方的 signal 负责。 */
const discoverInFlight = new Map<string, Promise<Array<DiscoveredSubpkg>>>();

/* 在飞探测的事件订阅者：发起方与跟随方都在里面，扫描发出的进度 / 收尾事件
 * 广播给所有订阅者，跟随方的 ndjson 事件序列与发起方同形（不再停住无进度）。 */
const discoverSubscribers = new Map<string, Set<(ev: SettingsStreamEvent) => void>>();

/** 同一 key 的在飞任务共享一次；落定后即摘除，下一拍该重建就重建（不缓存错误）。 */
async function shareInFlight(
  key: string,
  run: () => Promise<Array<DiscoveredSubpkg>>,
): Promise<Array<DiscoveredSubpkg>> {
  const running = discoverInFlight.get(key);
  if (running) {
    return running;
  }
  const task = run().finally(() => {
    discoverInFlight.delete(key);
  });
  discoverInFlight.set(key, task);
  return task;
}

export async function runDiscover(parentDirs: ReadonlyArray<string>): Promise<Array<unknown>> {
  const key = parentDirs.join("|");
  const cached = discoverCache.get(key);
  if (cached && Date.now() - cached.at < 5000) {
    return cached.result;
  }
  return await shareInFlight(key, () => runDiscoverUncached(key, parentDirs));
}

/** 真正起进程的那一半（不经单飞：`shareInFlight` 已经保证同 key 只有一个在跑）。 */
async function runDiscoverUncached(
  key: string,
  parentDirs: ReadonlyArray<string>,
): Promise<Array<DiscoveredSubpkg>> {
  // spawn 的 args 需要 string[];调用点已把父目录收敛为 string[],这里直接透传。
  const args = [
    "-u",
    "scripts/parse_custom_nodes.py",
    ...parentDirs.flatMap((parentDir) => ["--discover-parent", parentDir]),
  ];
  /* 候选名与顺序**不在这里写**（台账 A14）：字面量表一旦落在调用点，`py` 就少一个 `-3`，
   * 而 Windows 上的第一候选也不是 `python3`。见 `~/lib/process/python-run`。 */
  for (const attempt of pythonAttempts(args)) {
    const stdout = await spawnCapture(attempt.command, attempt.args);
    if (stdout === null) {
      continue;
    }
    try {
      const parsed = parseJsonUnknown(stdout, "custom-nodes 发现脚本输出");
      const pkgs = readDiscoveredPackages(parsed);
      rememberDiscover(key, pkgs);
      return pkgs;
    } catch {
      /* catch-ignore: 输出不是 JSON —— 换下一个解释器再试 */
    }
  }
  return [];
}

/* `runDiscover` 的流式版本：只为一个父目录起解析器进程，PROGRESS:: 行转发成
 * `{type:"progress"}` 事件，最终 JSON 回来时以包列表 resolve；命中缓存直接短路。
 * 输出协议（ndjson）：progress（阶段 scan/hash，可带计数）+ 收尾 discover_done。 */

/** PROGRESS:: 行解析出的进度字段(msg + 可选计数,键由 kvRegex 决定)。 */
type DiscoverProgressFields = {
  discovered?: number;
  done?: number;
  msg: string;
  phase: "scan" | "hash";
  total?: number;
};

const DISCOVER_PHASES: ReadonlyArray<DiscoverProgressFields["phase"]> = ["scan", "hash"];

export async function runDiscoverStreaming(
  parent: string,
  send: (ev: SettingsStreamEvent) => void,
  signal?: AbortSignal,
): Promise<Array<unknown>> {
  const cached = discoverCache.get(parent);
  if (cached && Date.now() - cached.at < 5000) {
    send({
      type: "discover_done",
      parent,
      packages: cached.result,
      cached: true,
    });
    return Promise.resolve(cached.result);
  }

  /* 已有同一父目录的探测量在跑 ⇒ 不再起第二组进程：订阅这次扫描的事件广播
   * （进度 + 收尾与发起方同形），同时等它落定拿结果。 */
  const running = discoverInFlight.get(parent);
  if (running) {
    const subscribers = discoverSubscribers.get(parent);
    subscribers?.add(send);
    try {
      return await running;
    } finally {
      subscribers?.delete(send);
    }
  }

  const subscribers = new Set<(ev: SettingsStreamEvent) => void>([send]);
  discoverSubscribers.set(parent, subscribers);
  const broadcast = (ev: SettingsStreamEvent): void => {
    for (const listener of subscribers) {
      listener(ev);
    }
  };
  const task = spawnDiscoverStreaming(parent, broadcast, signal);
  discoverInFlight.set(parent, task);
  try {
    return await task;
  } finally {
    discoverInFlight.delete(parent);
    discoverSubscribers.delete(parent);
  }
}

/** 流式探测的正身（起进程 + 看门狗）；单飞由调用方包在外面。 */
async function spawnDiscoverStreaming(
  parent: string,
  send: (ev: SettingsStreamEvent) => void,
  signal?: AbortSignal,
): Promise<Array<DiscoveredSubpkg>> {
  return new Promise((resolve) => {
    /* 退避链整体取自判据（台账 A14）：顺序按平台给，`py` 那一档自动带 `-3`。 */
    const attempts = pythonAttempts([
      "-u",
      "scripts/parse_custom_nodes.py",
      "--discover-parent",
      parent,
    ]);
    let i = 0;
    let finalJson = "";
    /* 「整个父目录是否已有结论」收进对象而不是裸 `let`：它在 `spawn` 的 error /
     * close 两个回调里跨闭包读写，而 `let resolved = false` 会被 TS 一路收窄成
     * 「恒假」（`no-unnecessary-condition`），加 `: boolean` 又撞 `no-inferrable-types`
     * —— 对象属性两头都不触发，语义一字不变。 */
    const progress = { resolved: false };

    /* 看门狗 + 断开回收（#4004）：超时 / 客户端断开都杀整棵子进程树，本父目录按
     * 「0 个包」降级，后续父目录照常扫——此前进程卡住时整条流永久挂着。 */
    const guard = createStreamChildGuard({
      label: `自定义节点探测（${parent}）`,
      ...(signal === undefined ? {} : { signal }),
      onGiveUp: (reason) => {
        if (progress.resolved) {
          return;
        }
        progress.resolved = true;
        send({ type: "progress", parent, phase: "scan", msg: `⚠️ ${reason}` });
        resolve([]);
      },
    });

    const tryRun = () => {
      /* `.at()` 越界即 `undefined`：取候选与「有没有候选」判据合成一处。 */
      const attempt = attempts.at(i);
      if (!attempt) {
        if (!progress.resolved) {
          progress.resolved = true;
          guard.settle();
          send({
            type: "progress",
            parent,
            phase: "scan",
            msg: `⚠️ ${missingInterpreterMessage()}`,
          });
          resolve([]);
        }
        return;
      }
      /* 本档是否已把退避交给下一候选：真机上 `spawn` 失败会先报 `error`、随后再发一次
       * `close`，少了这个守卫，没起来的进程的 `close` 会把「空结果」定成最终答案，真跑成的
       * 那档被丢掉（Windows 第一候选缺位时「扫描到 0 个节点」，台账 A14）。
       * 收进对象同 `progress` 的理由：它在两个回调里跨闭包读写。 */
      const attemptFlag = { handedOff: false };
      const cp = spawn(/*turbopackIgnore: true*/ attempt.command, attempt.args, {
        cwd: process.cwd(),
        env: process.env,
      });
      /* 句柄登记进看门狗：退避链换档时覆盖为当前子进程。 */
      guard.track(cp);

      forEachOutputLine(cp.stdout, (line) => {
        if (line.startsWith("PROGRESS::")) {
          // 行格式是 PROGRESS::scan|msg=...|key=value|...，
          // 或 PROGRESS::hash|msg=...|done=K|total=M。
          // 其中 `msg=` 那段是在界面副标题里显示的人读文本；
          // 其它 key=value（discovered、done、total）用来驱动进度条填充，
          // 这样界面不必去解析中文文本。
          const m = /^PROGRESS::(?<phase>scan|hash)\|(?<rest>.*)$/.exec(line);
          if (!m) {
            return;
          }
          const phase = DISCOVER_PHASES.find((candidate) => candidate === m[1]);
          if (phase === undefined) {
            return;
          }
          /* 正则第二组可缺（行尾就是 `msg=` 之后的空串时组是 undefined），
           * 缺就按空串走 —— 与原 `!` 的非空断言在「组存在」这一侧等价。 */
          const rest = m[2] ?? "";
          // 取出 msg=...（若其中含 `|` 也没关系：我们把它之后
          // 直到下一个 `|key=` 或行尾的内容整体当作 msg）。
          // 向后兼容：没有 `|msg=` 的旧格式行，就把剩余部分整体当 msg。
          const fields: DiscoverProgressFields = { phase, msg: "" };
          const msgM = /\|?msg=(?<msg>[^|]*)/.exec(rest);
          if (msgM) {
            fields.msg = msgM.groups?.["msg"] ?? "";
          } else {
            fields.msg = rest;
          }
          const kvRegex = /\|?(?<key>discovered|done|total)=(?<value>\d+)/g;
          let kv: RegExpExecArray | null;
          while ((kv = kvRegex.exec(rest)) !== null) {
            const n = Number.parseInt(kv.groups?.["value"] ?? "", 10);
            const k = kv.groups?.["key"] ?? "";
            if (k === "discovered") {
              fields.discovered = n;
            } else if (k === "done") {
              fields.done = n;
            } else if (k === "total") {
              fields.total = n;
            }
          }
          send({ type: "progress", parent, ...fields });
        } else if (line.startsWith("{")) {
          // 以最后一行为准（解析器只在末尾打印一次结果）
          finalJson = line;
        } else {
          // 其它日志行 —— 也当作扫描进度透出去
          send({ type: "progress", parent, phase: "scan", msg: line });
        }
      });
      /* stderr 也按行切，与解析口那条链同形：整块一次透出会把两行警告挤成
       * 事件里一句带换行的文案，界面上只显示第一行。 */
      forEachOutputLine(cp.stderr, (line) => {
        send({
          type: "progress",
          parent,
          phase: "scan",
          msg: `⚠️ ${line}`,
        });
      });

      cp.on("error", (e: NodeJS.ErrnoException) => {
        if (attemptFlag.handedOff || progress.resolved) {
          return;
        }
        /* 退避**不写数字边界**：链的长度就是边界，越界由 `attempts.at(i)` 兜住。
         * 写成 `length - 1` 会让最后一个候选永远轮不到，那句「未找到 Python 解释器」
         * 因此不可达 —— 真机没装 Python 的表现就退化成「0 个节点、一句原因都没有」。 */
        if (isInterpreterMiss({ errno: e.code })) {
          attemptFlag.handedOff = true;
          i += 1;
          tryRun();
          return;
        }
        /* `resolved` 在本函数体开头已经判过（`resolved || handedOff` ⇒ return），
         * 走到这里必为 false —— 不再逐次判它，只把它置真并收口。 */
        progress.resolved = true;
        guard.settle();
        send({
          type: "progress",
          parent,
          phase: "scan",
          msg: errorText(e, "⚠️ 启动解析进程失败"),
        });
        resolve([]);
      });

      cp.on("close", (code) => {
        if (progress.resolved || attemptFlag.handedOff) {
          return;
        }
        /* 与上面 `error` 那一支**同因**（内核里就是同一条判据）：127 是「命令不存在」在
         * Windows 上的另一形状，它必须与 ENOENT 给出同一句原因，而不是悄悄回一个空列表。 */
        if (isInterpreterMiss({ exitCode: code })) {
          attemptFlag.handedOff = true;
          i += 1;
          tryRun();
          return;
        }
        /* 走到这就是最终收尾（成功或失败二选一）：拆掉看门狗，别让定时器空挂到点。 */
        guard.settle();
        try {
          const parsed: unknown = finalJson ? JSON.parse(finalJson) : { packages: [] };
          const pkgs = readDiscoveredPackages(parsed);
          rememberDiscover(parent, pkgs);
          progress.resolved = true;
          send({
            type: "discover_done",
            parent,
            packages: pkgs,
            cached: false,
          });
          resolve(pkgs);
        } catch {
          progress.resolved = true;
          send({
            type: "progress",
            parent,
            phase: "scan",
            msg: `⚠️ 解析失败，退出码 ${code}`,
          });
          resolve([]);
        }
      });
    };

    tryRun();
  });
}
