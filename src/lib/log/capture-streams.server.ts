/* ── 捕获进程输出流 → 应用日志面板（Node-only）──────────────────────────
 *
 * 面板「什么也没有」的三种成因里，最要命的一种是：**应用服务（Next dev
 * server）自己吐出的报错不在任何被轮询的日志文件里**。
 *
 * 首屏的编译错误、路由表失效、`FATAL: An unexpected Turbopack error`、未捕获的
 * 服务端异常、pino 的 ERROR 行——它们都只落在 `log/nextjs/nextjs-stderr-*.log`
 * 或 stdout（`nextjs-stdout-*.log`），而「应用日志」面板只轮询 launcher /
 * dev-launcher / app-runtime 三路。于是一个「应用服务没起来 / 起来了但页面拿不到
 * 数据」的现场，用户打开面板看到的是一片空白——面板反而比没有更难排查。
 *
 * 这里把两路输出接进面板可见的通道：
 *   1. **进程级**：把 `process.stdout/stderr` 的每一 chunk 原样转录进
 *      `log/nextjs/nextjs-panel-<bootId>.log`（开发期 Next dev server 的完整输出，
 *      含 pino 行）。文件按进程启动标识命名——`dev-launcher.ps1` 每次启动都会
 *      清掉历史 `nextjs-stdout-*`，这里沿用同一条命名，既对齐既有清理规则，也
 *      保证「面板只显示本次运行」的会话边界（见 log-session-scope）。
 *   2. **模块级**：把 `console.error` / `console.warn` 中「值得上报」的部分
 *      结构化补记进 app-runtime（这是给生产构建 standlone 用的，那里没有
 *      dev-launcher 的 redirect 文件）。
 *
 * **启动段回填（ISSUE #4681）**：capture 的安装是懒的——dev 下 instrumentation
 * `register()` 在 `✓ Ready` 之后的首个请求才触发，服务启动段（dev.mjs 的端口行、
 * 命令回显、Next 横幅、`✓ Ready in …`）全都写在安装之前，转录里永远没有它们。
 * 安装时把 stdout 重定向文件（`nextjs-stdout-*.log`）**截至此刻**的快照搬进转录
 * （`serviceStartupBackfillText`），面板「应用服务」一路才看得到完整启动日志。
 *
 * 硬约束：
 *   - 本模块是 Node-only（`fs` / `process`），**禁止**被客户端图 import
 *     （见 07 §7.12 与 tests/client-bundle-node-builtins.test.ts）。
 *   - 转录**不是** console 包装：`process.stdout.write` 直接写 fd 1，不经过
 *     被 LogProvider 包装过的 console，因此不会与浏览器侧面板集成冲突，
 *     也不会改变任何既有输出行为（终端看到的输出一个字不变）。
 *   - 写入失败静默（日志子系统绝不阻塞业务主流程）。
 *
 * **体量护栏与自激循环（ISSUE #4948）**：一次 EPIPE 自激循环曾把单份转录刷到
 * 4.5GB 撑爆磁盘。两道防线都在本模块：① 写出口对 EPIPE 同步降级 + 给流挂空
 * error 监听，断管后错误不再能打进 uncaughtException 通道（循环切不断的那条
 * 路没有了）；② 转录按大小轮转（单段 64MiB，超出换 `<boot>.<n>.log`），单文件
 * 不再可能无界增长。
 */

import fs from "node:fs";
import path from "node:path";

import {
  NEXTJS_LOG_DIR,
  NEXTJS_PANEL_LOG_PREFIX,
  NEXTJS_STDOUT_LOG_PREFIX,
} from "~/lib/log/log-paths";

/** 转录文件的绝对路径（单例，模块仅执行一次）。 */
let target: string | null = null;

/** 面板读取本次运行转录文件的路径（服务端路由用）。 */
export function panelCaptureLogPath(): string {
  /* 转录文件路径是拼出来的绝对路径，空串不可能出现 */
  if (target !== null) {
    return target;
  }
  let boot = "unknown";
  try {
    // 进程启动标识：与 log-store 的会话边界配合，文件按次命名不覆盖旧的。
    boot = `${process.pid}-${Date.now()}`;
  } catch {
    /* catch-ignore: 极端环境下取不到也照写，文件名退化为固定值 */
  }
  target = path.join(NEXTJS_LOG_DIR, `${NEXTJS_PANEL_LOG_PREFIX}${boot}.log`);
  return target;
}

/**
 * 目录里按**写入时刻**最新的那份应用服务转录文件；取不到返回 null。
 *
 * 文件名（`nextjs-panel-<pid>-<毫秒>.log`）**不能按字面排序取最新**：`pid` 是
 * 变长十进制，字典序比较的是字符而不是数值，`…-9876-…` 会排在 `…-12345-…`
 * 之后。于是「取最后一份」实际取到的是**某次更早运行**留下的文件——它的行时刻
 * 早于本次会话起点，被 `dropStaleEntries` 整批裁掉，面板「应用服务」一路读到
 * 的就是一个恒为空的来源（用户报的正是「应用服务一条也不显示」）。
 * 与启动器侧 `scripts/launcher-core/orchestrator.mjs` 的 `latestPanelTranscript`
 * 同一口径（那边一直按 mtime 取），只是它服务于失败诊断、这边服务于面板。
 *
 * 本函数是「最新一份转录文件」在**服务端进程内**的唯一事实来源：读（路由）问它。
 * 轮转那一侧（`pruneOldFiles`）按同一条「前缀 + `.log`」判据**自己扫目录**，
 * 并没有调用本函数（原话「读与轮转都问它」与代码不符，按实读改掉 —— 两份筛选
 * 各写一遍是漂移位，已另立一条单，不在本轮改）。
 *
 * 异步（ISSUE #2193）：调用它的那条路由在面板**每 2s 轮询链**上，而同步
 * `readdir` + 每份一次 `stat` 占住的是事件循环线程（转录目录里的份数随保留
 * 策略增长，代价也跟着长）。逐份 `stat` 的语义一字未改：读不到就跳过
 * （正在被轮转删掉那一格），全部读不到才回 null。
 */
export async function latestPanelLogFile(dir = NEXTJS_LOG_DIR): Promise<string | null> {
  let best: { file: string; mtimeMs: number } | null = null;
  let names: Array<string>;
  try {
    names = await fs.promises.readdir(/*turbopackIgnore: true*/ dir);
  } catch {
    return null; // 目录还不存在（应用服务从未启动过）——不是错误
  }
  for (const name of names) {
    if (!name.startsWith(NEXTJS_PANEL_LOG_PREFIX) || !name.endsWith(".log")) {
      continue;
    }
    const file = path.join(dir, name);
    let mtimeMs: number;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 顺序依赖：后一步要用前一步的结果（既有串行路径）
      const stat = await fs.promises.stat(/*turbopackIgnore: true*/ file);
      mtimeMs = stat.mtimeMs;
    } catch {
      continue; // 正在被轮转删掉
    }
    if (!best || mtimeMs > best.mtimeMs) {
      best = { file, mtimeMs };
    }
  }
  return best?.file ?? null;
}

/**
 * 服务 stdout 重定向文件（dev-launcher 侧写入的 `nextjs-stdout-<时刻>.log`）里
 * 按 mtime 最新的那一份；取不到返回 null。同步：调用点（capture 安装）一生一次，
 * 且必须赶在输出钩子装上**之前**完成快照。
 */
function latestServiceStdoutLogFile(dir: string): string | null {
  let best: { file: string; mtimeMs: number } | null = null;
  let names: Array<string>;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return null; // 目录还不存在（无启动编排链路，如 standalone）
  }
  for (const name of names) {
    if (!name.startsWith(NEXTJS_STDOUT_LOG_PREFIX) || !name.endsWith(".log")) {
      continue;
    }
    const file = path.join(dir, name);
    let mtimeMs: number;
    try {
      mtimeMs = fs.statSync(file).mtimeMs;
    } catch {
      continue; // 正在被清理删掉
    }
    if (!best || mtimeMs > best.mtimeMs) {
      best = { file, mtimeMs };
    }
  }
  return best?.file ?? null;
}

/** 回填进面板转录的最大字节数（与读侧首屏窗口的 1MB 同量级）。 */
const BACKFILL_MAX_BYTES = 1024 * 1024;

/**
 * 「启动段回填」（ISSUE #4681）：输出转录在 instrumentation `register()` 里才
 * 安装，而 dev 下它是**懒编译**——`✓ Ready` 之后的首个请求才触发。服务启动段
 * （dev.mjs 的端口行、命令回显、Next 横幅、`✓ Ready in …`）全都写在安装之前，
 * 转录里永远没有它们 ⇒ 面板「应用服务」一路看不到启动日志。
 *
 * 这里在安装钩子**之前**，把 stdout 重定向文件**截至此刻**的内容搬进转录：快照
 * 严格先于钩子安装，与实时转录不重叠（安装后的输出走钩子，两边不会同写一行）。
 * standalone（无启动编排、无重定向文件）回退空串，行为与今日一致。
 *
 * 只取尾部 `BACKFILL_MAX_BYTES`（1 MiB，模块内常量不进 API 文档，故不写成
 * 文档链接）并按行对齐（窗口第一个半行丢弃，与读侧
 * `alignToLineStart` 同一口径）：异常场景下重定向文件可能已经很大，回填不把
 * 整份读进内存；被裁掉的更早部分与今日行为一致（本来也看不见）。
 *
 * 返回回填文本（可能为空串）；任何一步读不到都返回空串 —— 日志子系统绝不阻塞
 * 业务主流程。
 */
export function serviceStartupBackfillText(dir: string = NEXTJS_LOG_DIR): string {
  const file = latestServiceStdoutLogFile(dir);
  if (file === null) {
    return "";
  }
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return "";
  }
  if (size <= 0) {
    return "";
  }
  const start = Math.max(0, size - BACKFILL_MAX_BYTES);
  const length = size - start;
  const buf = Buffer.alloc(length);
  try {
    const handle = fs.openSync(file, "r");
    try {
      fs.readSync(handle, buf, 0, length, start);
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return "";
  }
  let body = buf;
  if (start > 0) {
    const nl = buf.indexOf(0x0a);
    body = nl === -1 ? Buffer.alloc(0) : buf.subarray(nl + 1);
  }
  return body.toString("utf8");
}

/** 保留最近 N 份转录文件（与 dev-launcher 清理 nextjs-stdout/stderr 的口径一致）。 */
const KEEP_FILES = 5;

/**
 * 轮转历史转录文件：按 mtime 保留最新 `KEEP_FILES` 份（**含本次这一份**）。
 *
 * 调用点在「本次文件刚建出来之前」，所以保留数取 `KEEP_FILES - 1`：加上马上要写
 * 的这份正好是 5。若按 `KEEP_FILES` 保留旧文件，长期跑下来目录里会稳定多出 1 份。
 *
 * 「按 bootId 前缀找同族」是错的：`bootId` 每次都不同，前缀永远只匹配到**自己
 * 这一份**，于是一份也删不掉——文件在每次启动后无限累积，而旧文件越多，
 * 「取错最新一份」的机会就越大（见 `latestPanelLogFile`）。
 */
function pruneOldFiles(): void {
  let entries: Array<{ file: string; mtimeMs: number }>;
  try {
    entries = fs
      .readdirSync(/*turbopackIgnore: true*/ NEXTJS_LOG_DIR)
      .filter((name) => name.startsWith(NEXTJS_PANEL_LOG_PREFIX) && name.endsWith(".log"))
      .flatMap((name) => {
        const file = path.join(NEXTJS_LOG_DIR, name);
        try {
          return [
            {
              file,
              mtimeMs: fs.statSync(/*turbopackIgnore: true*/ file).mtimeMs,
            },
          ];
        } catch {
          return [];
        }
      });
  } catch {
    return; // 目录尚不存在等情形直接跳过
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const { file } of entries.slice(KEEP_FILES - 1)) {
    try {
      fs.unlinkSync(/*turbopackIgnore: true*/ file);
    } catch {
      /* catch-ignore: 目录被占用或已删除都不影响日志写入 */
    }
  }
}

function safeAppend(filePath: string, text: string): void {
  try {
    fs.appendFileSync(/*turbopackIgnore: true*/ filePath, text, "utf8");
  } catch {
    /* catch-ignore: 面板日志写失败绝不影响应用 */
  }
}

/* ── 转录的体量上限与轮转（ISSUE #4948）────────────────────────────
 * 单份转录文件曾随一次 EPIPE 自激循环膨胀到 4.5GB 撑爆磁盘。除了在写入出口
 * 切断循环（见下方 wrap 的 EPIPE 降级与 error 监听），这里再补一道**体量护栏**：
 * 单段转录超过 `MAX_TRANSCRIPT_BYTES` 即轮转出新段（`<boot>.<n>.log`，仍在
 * `nextjs-panel-` 前缀家族里——读侧按 mtime 取最新即命中活动段，轮转清理仍按
 * 同一前缀归族）。单段有界 + 保留份数有界 ⇒ 目录占用有上界，单文件不再可能
 * 无界增长。 */
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;

/** 当前活动段已写入的字节数（含安装时的横幅与启动段回填）。 */
let transcriptBytes = 0;

/** 轮转段号（0 = 首段，名字不带序号；其后 `<boot>.1.log`、`<boot>.2.log`…）。 */
let transcriptPart = 0;

/** 轮转出新段：段号 +1，写一段轮转标记，活动段（`target`）切过去。
 *  基名 = 活动段名剥掉历史段号（首段无序号，其后 `<boot>.<n>.log`）。 */
function rotateTranscriptPart(): void {
  const base = (target ?? panelCaptureLogPath()).replace(/\.\d+\.log$/, ".log");
  transcriptPart += 1;
  const next = base.replace(/\.log$/, `.${transcriptPart}.log`);
  const marker = `----- 转录轮转：前一段已达 ${MAX_TRANSCRIPT_BYTES} 字节上限（#4948）-----\n`;
  transcriptBytes = Buffer.byteLength(marker, "utf8");
  target = next;
  safeAppend(next, marker);
}

/** 转录追加的唯一入口：先判轮转，再落盘，并记下体量。 */
function appendTranscript(text: string): void {
  if (transcriptBytes >= MAX_TRANSCRIPT_BYTES) {
    rotateTranscriptPart();
  }
  const file = panelCaptureLogPath();
  safeAppend(file, text);
  transcriptBytes += Buffer.byteLength(text, "utf8");
}

/* ── 转录缓冲 ─────────────────────────────────────────────
 * 转录挂在 `process.stdout.write` 上，每条 chunk 都过这里：每条一次
 * `appendFileSync` 等于把 open/write/close 三个系统调用乘上每一行输出 ——
 * 高频日志（pino、Turbopack 编译进度）下事件循环被大量小写入占满。
 * 攒进内存缓冲，满 `FLUSH_BYTES` 或到 `FLUSH_INTERVAL_MS` 再一次落盘。
 * 进程退出时最多丢一份未满的缓冲，对「面板转录」这份用途可以接受；
 * 顺序不受影响（单缓冲 FIFO，flush 是整段 append）。 */
const FLUSH_BYTES = 64 * 1024;
const FLUSH_INTERVAL_MS = 1000;

let buffer = "";
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flushBuffer(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!buffer) {
    return;
  }
  const text = buffer;
  buffer = "";
  appendTranscript(text);
}

function bufferedAppend(text: string): void {
  buffer += text;
  if (buffer.length >= FLUSH_BYTES) {
    flushBuffer();
    return;
  }
  if (flushTimer === null) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushBuffer();
    }, FLUSH_INTERVAL_MS);
    /* 转录定时器是后台刷盘，不该单独把进程吊住；退出时尽力刷一次。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    flushTimer.unref?.();
  }
}

let installed = false;

/**
 * 开始把本进程的 stdout / stderr 转录进面板可见日志文件。
 *
 * 只做「额外落一份文件」这一件事：原有 write 行为（终端 / dev-launcher 的
 * redirect 文件 / 上一轮包装器）原样保留。重复调用幂等。
 */
export function installStreamCapture(): void {
  if (installed) {
    return;
  }
  installed = true;

  const filePath = panelCaptureLogPath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) {
      fs.mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    }
    pruneOldFiles();
    appendTranscript("----- 应用服务输出（本次运行）-----\n");
    /* 启动段回填（ISSUE #4681）：横幅之后、钩子安装之前，把 stdout 重定向文件
     * 里**截至此刻**的服务启动输出搬进转录 —— 安装是懒的（首个请求才触发），
     * 不回填的话启动段永远赶不上转录。快照先于钩子安装，与实时转录不重叠。 */
    appendTranscript(serviceStartupBackfillText(NEXTJS_LOG_DIR));
    /* app-runtime 的会话横幅**已随一次启动一份文件撤销**（ISSUE #1326）：日志
     * 句柄由 `app-runtime-log.ts` 在首次写入时按 <时刻> 命名建文件，一份文件
     * 就是一个进程的一次启动，不再需要横幅划边界。这里不再写它 —— 写了也没人
     * 读（读侧不再按横幅切分），而「没人读的写法」正是要被清掉的那一类。 */
  } catch {
    /* catch-ignore: 目录建不出来就不再转录（退化为原行为，不影响应用） */
  }

  /* 退出时尽力刷掉未满缓冲：只能做同步写，避免把关闭路径变成异步竞态。 */
  process.once("exit", () => {
    flushBuffer();
  });

  type WriteFn = NodeJS.WriteStream["write"];

  const wrap = (stream: NodeJS.WriteStream, original: WriteFn) => {
    /* 管道断裂后「写一次就永远失败」：对端（dev-launcher 的日志采集侧）被强杀后，
     * fd 上的每一次 write 都同步抛 EPIPE。异常从本 patched 冒出去就成了
     * uncaughtException，而 Next 的默认处理器自己又经 console.error 写 stderr
     * → 再过 patched → 再抛 —— 进程进入「活着但不服务」的未捕获异常循环
     * （ISSUE #3534 现场：端口在监听、请求全部超时，面板日志无限刷同一帧栈）。
     * 所以这里对 EPIPE 单独降级：标记流已断（对端不会再读，重试没有意义），
     * 之后跳过原写、只保留转录 —— 面板仍能看到输出，这正是本模块存在的理由；
     * 其余异常不掩盖，那是真正的程序缺陷。 */
    let pipeBroken = false;
    /* 断流的**异步抵达路径**也要封死（ISSUE #4948）：socket 上的 EPIPE 常在
     * write 返回之后才以 'error' 事件冒出来，无人监听同样是 uncaughtException，
     * 兜底打印再经本 patched 转录 —— 自激循环换条路再犯。stdout/stderr 的
     * error 恒为基础设施层故障（断管 / 重定向文件写满），挂空监听把「进程被
     * 日志管道炸掉」这条路封死；输出内容仍由转录保全。只挂一次：测试里模块
     * 会反复装，全局流上的监听不随模块重置，按现值判重避免越积越多。 */
    if (stream.listenerCount("error") === 0) {
      stream.on("error", () => undefined);
    }
    /* 与原签名同形：chunk + 可选 encoding / callback。真实调用方（console、
     * Next 的日志器、库）走的是这两个重载，覆盖它们即可全量转录。 */
    const patched: WriteFn = function patchedWrite(
      chunk: string | Uint8Array,
      encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void,
    ): boolean {
      try {
        const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
        bufferedAppend(text);
      } catch {
        /* catch-ignore: 转录失败仅少一段日志，不影响原始输出 */
      }
      const done =
        typeof cb === "function"
          ? cb
          : typeof encodingOrCb === "function"
            ? encodingOrCb
            : undefined;
      if (pipeBroken) {
        /* 断流后照常推进调用方的簿记（console 的 flush 回调靠它走），但不给
         * 错误形状 —— 把错误交给流机制会变成无人监听的 error 事件，等于把
         * 僵尸循环从「同步抛」换到「异步事件」那条路上再犯一次。 */
        done?.();
        return false;
      }
      let written: unknown;
      try {
        written = Reflect.apply(original, stream, [chunk, encodingOrCb, cb]);
      } catch (error) {
        /* Node 的写错误带 `code`（EPIPE / ERR_STREAM_*）；`in` 收窄后 `code` 是
         * unknown，与字面量直比即可，不需要类型断言（no-unsafe-type-assertion）。 */
        if (
          typeof error !== "object" ||
          error === null ||
          !("code" in error) ||
          error.code !== "EPIPE"
        ) {
          throw error;
        }
        pipeBroken = true;
        done?.();
        return false;
      }
      return written === true;
    };
    stream.write = patched;
  };

  wrap(process.stdout, process.stdout.write.bind(process.stdout));
  wrap(process.stderr, process.stderr.write.bind(process.stderr));
}
