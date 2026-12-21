/**
 * 应用服务输出转录（ISSUE #360）的契约测试。
 *
 * 背景：首屏编译错误、Turbopack FATAL、未捕获的服务端异常此前只落在
 * `log/nextjs/nextjs-stderr-*.log`，而「应用日志」面板不读它——应用服务起不来时
 * 面板一片空白，比没有面板更难排查。本模块把 stdout / stderr 额外转录一份到
 * `log/nextjs/nextjs-panel-<boot>.log`，面板经 `source=app` 轮询它。
 *
 * 钉住三条契约：
 *   1. 转录文件落在 log/nextjs/ 下且带 nextjs-panel- 前缀（与 dev-launcher 的
 *      清理规则同口径）；
 *   2. 写入 stdout / stderr 的内容会出现在该文件里；
 *   3. **原输出行为不变**——转录是额外落一份，不是接管输出。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/* 临时目录必须与实现同源构造：实现用 path.join(NEXTJS_LOG_DIR, …)（Windows 拼
 * 反斜杠），若这里用 `/tmp` 这类 POSIX 字符串当 mock 目录，startsWith 前缀比对
 * 必因分隔符不一致而假失败。os.tmpdir() + realpath 归一化后两边同为真实绝对路径。 */
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "capture-streams-")));

vi.mock("~/lib/log/log-paths", async () => {
  const actual = await vi.importActual("~/lib/log/log-paths");
  return {
    /* SAFETY: 类型断言已复核 */
    ...(actual as Record<string, unknown>),
    NEXTJS_LOG_DIR: tmp,
    SERVICES_LOG_DIR: tmp,
  };
});

/** 每个用例都在独立的模块实例上测：install 是模块级幂等的。 */
async function freshInstall() {
  vi.resetModules();
  const mod = await import("./capture-streams.server");
  mod.installStreamCapture();
  return mod;
}

function readCapture(file: string): string {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * 等到某段文本真的落盘再读。
 *
 * 转录走的是 `bufferedAppend`（攒进内存、满 64KB 或最多 1s 一次落盘 —— 高频
 * 日志下每行一次 `appendFileSync` 会把事件循环占满），所以**同步读只能看到安装
 * 时写的横幅**，看不到刚写进 stdout 的那行。轮询到出现为止：正常路径几乎立刻
 * 命中（比固定 sleep 快），超时就原样返回，于是「压根没落盘」仍会被断言读成红，
 * 不会被误当成「再等等就有」。
 */
async function readCaptureWhenFilled(
  filePath: string,
  needle: string,
  timeoutMs = 3000,
): Promise<string> {
  /* 轮询用 `expect.poll`（规范 §11.14）：读的是同一份文件，条件成立即返回。
   * 超时这一档**刻意不抛** —— 老版本的语义是「原样返回，让调用点的断言读成红」，
   * 于是「压根没落盘」的报错里带着文件当时的内容（比一句「等超时」有用得多）；
   * 所以这里包一层，把 poll 的失败还原成同一个返回值。 */
  try {
    await expect
      .poll(() => readCapture(filePath).includes(needle), {
        timeout: timeoutMs,
        interval: 25,
      })
      .toBe(true);
  } catch {
    /* catch-ignore: 超时：交给调用点断言，报错里就是文件当前的内容。 */
  }
  return readCapture(filePath);
}

let originalStdoutWrite: typeof process.stdout.write;
let originalStderrWrite: typeof process.stderr.write;

/** 用例自己写的那些样本文本（`stdout` / `stderr` 分开记）。 */
const written = { err: [] as Array<string>, out: [] as Array<string> };

/** 一条流换成「只记录、不外发」的桩。 */
function silentWrite(bucket: Array<string>): typeof process.stdout.write {
  return (chunk: string | Uint8Array) => {
    bucket.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
    return true;
  };
}

/** 两条流换成只记录、不外发的桩：样本里写着 `FATAL: An unexpected Turbopack error occurred`
 *  与一段 `AggregateError`，一写进真流就进跑批日志、留下没有异常的烂尾栈（且堵在
 *  「按行屏蔽」之外，规范 §13.6.4.2）。桩接的是包装前的基线流那份，与线上顺序一致。 */
function muteStreams(): void {
  process.stdout.write = silentWrite(written.out);
  process.stderr.write = silentWrite(written.err);
}

/** 上一次写进两条流的全部样本文本（按写入顺序）。 */
function writtenText(): string {
  return [...written.out, ...written.err].join("");
}

beforeEach(() => {
  originalStdoutWrite = process.stdout.write.bind(process.stdout);
  originalStderrWrite = process.stderr.write.bind(process.stderr);
  written.out.length = 0;
  written.err.length = 0;
  muteStreams();
});

afterEach(() => {
  // 还原流，避免污染后续用例（vitest 里 process.stdout 是全局单例）
  process.stdout.write = originalStdoutWrite;
  process.stderr.write = originalStderrWrite;
  for (const name of fs.readdirSync(tmp)) {
    fs.rmSync(`${tmp}/${name}`, { force: true });
  }
});

describe("installStreamCapture", () => {
  it("转录文件落在 log/nextjs/ 且带 nextjs-panel- 前缀", async () => {
    const mod = await freshInstall();
    const file = mod.panelCaptureLogPath();
    expect(file.startsWith(tmp)).toBe(true);
    expect(file).toContain("nextjs-panel-");
    expect(file.endsWith(".log")).toBe(true);
  });

  it("stdout / stderr 的内容都会出现在转录文件里", async () => {
    const mod = await freshInstall();
    const file = mod.panelCaptureLogPath();

    process.stdout.write("首屏编译错误：Module not found\n");
    process.stderr.write("FATAL: An unexpected Turbopack error occurred\n");

    const text = await readCaptureWhenFilled(file, "FATAL: An unexpected Turbopack error occurred");
    expect(text).toContain("首屏编译错误：Module not found");
    expect(text).toContain("FATAL: An unexpected Turbopack error occurred");
  });

  it("转录不再往 app-runtime 写会话横幅（一次启动一份文件之后没有它的位置）", async () => {
    /* 横幅当初存在是为了「一份文件里多次启动的行要能分清边界」（ISSUE #592）。
     * 四份 runtime 日志改成一次启动一份文件之后，边界就是文件名本身，因此这里
     * 不该再产出横幅 —— 产出也没人读（读侧不再按横幅切分），而「没人读的写法」
     * 正是要被清掉的那一类（ISSUE #1326）。
     *
     * 判据落在 `SERVICES_LOG_DIR`（= 本用例的 tmp）下**任何** app-runtime 文件
     * 上：写横幅会写成固定名 `app-runtime.log`，而新的命名规则产出的是
     * `app-runtime-<时刻>.log` —— 两者都不该由本模块产出（它只转录 nextjs
     * 面板那一份）。 */
    await freshInstall();
    expect(fs.readdirSync(tmp).filter((n) => n.startsWith("app-runtime"))).toEqual([]);
  });

  it("原输出行为不变（转录是额外落一份，不接管）", async () => {
    /* `beforeEach` 已经把两条流换成了「只记录、不外发」的桩 —— 这一条要验的正是
     * 「被包装之后，**接线时取自流上的那个 `original`** 仍然被调用过」，也就是
     * 「转录是额外落一份，不接管」。（换桩的位置从这条用例挪到 `beforeEach`：样本里
     * 那几行 `FATAL: …` / `AggregateError` 一写进真流就会进跑批日志，见 `muteStreams`。） */
    const mod = await freshInstall();
    process.stdout.write("业务输出");

    expect(writtenText()).toContain("业务输出");
    // 同时落了盘（走缓冲，要等到落盘再读）
    expect(await readCaptureWhenFilled(mod.panelCaptureLogPath(), "业务输出")).toContain(
      "业务输出",
    );
  });

  it("original 抛 EPIPE 时降级：不冒泡、转录继续、后续写不再打到死管道上（ISSUE #3534）", async () => {
    /* 现场复现（ISSUE #3534）：对端（dev-launcher 的日志采集侧）被强杀后，fd 上的
     * 每一次 write 都同步抛 EPIPE；异常从 patched 冒出去 = uncaughtException，而
     * Next 的默认处理器经 console.error 写 stderr → 再过 patched → 再抛，进程进入
     * 「活着但不服务」的僵尸循环。钉四件事：①第一次写不冒泡（返回 false，不抛）；
     * ②转录照常落盘（面板还能看到输出 —— 本模块存在的理由）；③死管道上的原写
     * 只发生一次（降级后跳过，不重试一个永远失败的调用）；④callback 以成功形态
     * 放行（console 的簿记靠它推进；错误形状会在流机制里变成无人监听的 error 事件，
     * 等于把僵尸循环换条路再犯）。 */
    let originalCalls = 0;
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE", errno: -4047 });
    /* 桩与实现文件的 `patched` 同款：显式参数类型 + 可选标记，免类型断言。 */
    type WriteFn = NodeJS.WriteStream["write"];
    const throwingWrite: WriteFn = function throwingWrite(
      _chunk: string | Uint8Array,
      encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void,
    ): boolean {
      originalCalls += 1;
      const done =
        typeof cb === "function"
          ? cb
          : typeof encodingOrCb === "function"
            ? encodingOrCb
            : undefined;
      done?.(epipe);
      throw epipe;
    };
    process.stdout.write = function capturedWrite(
      chunk: string | Uint8Array,
      encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void,
    ): boolean {
      written.out.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      /* 重载类型的直调在 TS 侧只按最后一个签名解析，与实现同一形态走 apply。 */
      const outcome: unknown = Reflect.apply(throwingWrite, process.stdout, [
        chunk,
        encodingOrCb,
        cb,
      ]);
      return outcome === true;
    };

    const mod = await freshInstall();
    const file = mod.panelCaptureLogPath();

    /* 第一次写：EPIPE 在 original 里抛 —— patched 必须接住，不让它冒出去。 */
    expect(() => process.stdout.write("第一次写\n", () => undefined)).not.toThrow();
    expect(originalCalls).toBe(1);
    /* 后续写：降级生效，死管道上的 original 不再被调用；callback 照常放行。 */
    const secondCb = vi.fn();
    expect(process.stdout.write("第二次写\n", secondCb)).toBe(false);
    expect(originalCalls).toBe(1);
    expect(secondCb).toHaveBeenCalledTimes(1);
    expect(secondCb).toHaveBeenCalledWith();

    /* 转录不随断流中断：两行都落在面板文件里（走缓冲，等到落盘再读）。 */
    const text = await readCaptureWhenFilled(file, "第二次写\n");
    expect(text).toContain("第一次写\n");
    expect(text).toContain("第二次写\n");
  });

  it("original 抛非 EPIPE 错误时不掩盖（那是真正的程序缺陷）", async () => {
    const boom = Object.assign(new Error("bad file descriptor"), { code: "EBADF" });
    type WriteFn = NodeJS.WriteStream["write"];
    const badFdWrite: WriteFn = function badFdWrite(
      _chunk: string | Uint8Array,
      _encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void,
    ): boolean {
      cb?.(boom);
      throw boom;
    };
    process.stdout.write = badFdWrite;

    await freshInstall();
    expect(() => process.stdout.write("走 EBADF\n")).toThrow(boom);
  });
});

/* ISSUE #1365：转录文件的「取最新一份」与「轮转」都曾按**文件名**判断，而文件名
 * 里的 `pid` 是变长十进制——字典序比较的是字符，`…-9876-…` 排在 `…-12345-…`
 * 之后。两个后果各自独立地让「应用服务」这一路变成恒空的来源：
 *
 *   1. 路由取「排序后最后一份」→ 读到某次更早运行的文件，它的行时刻早于本次
 *      会话起点，被 `dropStaleEntries` 整批裁掉；
 *   2. 轮转按 `bootId` 前缀找同族 → `bootId` 每次都不同，前缀只匹配到自己这一份，
 *      于是**一份也删不掉**，陈年文件无限累积（也让第 1 条更容易踩中）。
 */
describe("转录文件的取最新与轮转（ISSUE #1365）", () => {
  /** 往 nextjs 目录写一份指定 pid / mtime 的转录文件。 */
  function writePanel(pid: number, stamp: number, body: string): string {
    fs.mkdirSync(tmp, { recursive: true });
    const file = path.join(tmp, `nextjs-panel-${pid}-${stamp}.log`);
    fs.writeFileSync(file, body, "utf8");
    const at = stamp / 1000;
    fs.utimesSync(file, at, at);
    return file;
  }

  it("latestPanelLogFile 按 mtime 取，不按文件名字典序", async () => {
    const mod = await freshInstall();
    /* pid 更大的那份文件名字典序**更小**（"12345" < "9876"），而它才是最新的：
     * 这正是按名字取最后一份会读错的方向。
     *
     * ⚠️ **夹具必须在 install 之后「清场」再摆**，不能直接 `Date.now()` 起摆：
     * `installStreamCapture()` 自己就在 `tmp` 里建了本次运行那一份
     * （`nextjs-panel-<pid>-<时刻>.log`），它的 mtime 与 `Date.now()` 只差
     * **亚毫秒**。若用 `Date.now()` 当 newer 的 mtime，两者谁大取决于
     * `utimesSync` 取时刻与模块写文件谁先落地 —— 于是这条断言**串行也闪**
     * （实测：模块那份胜出时 `latestPanelLogFile` 返回它，pid 也不是夹具的
     * `12345`，报错里两个文件名只差 pid 那一段）。
     *
     * 摆法：先清掉模块自建那份，再把两份夹具按**明确的时间差**写进一个空目录，
     * 于是「谁是最新」由夹具自己决定，与调度无关。 */
    for (const name of fs.readdirSync(tmp)) {
      fs.rmSync(path.join(tmp, name), { force: true });
    }
    const base = Date.now();
    const older = writePanel(9876, base - 60_000, "上一次运行\n");
    const newer = writePanel(12_345, base, "本次运行\n");
    expect(await mod.latestPanelLogFile(tmp)).toBe(newer);
    expect(await mod.latestPanelLogFile(tmp)).not.toBe(older);
  });

  it("目录不存在时返回 null（不是抛错）", async () => {
    const mod = await freshInstall();
    expect(await mod.latestPanelLogFile(path.join(tmp, "no-such-dir"))).toBeNull();
  });

  it("轮转按 mtime 保留最近 5 份，跨 bootId 也算同族", async () => {
    /* 先摆 6 份历史，再安装（安装是模块级幂等的，必须在 install **之前**把夹具
     * 准备好，否则第二次调用直接 return、根本不会走轮转）。6 份的 bootId 各不同
     * ——这正是旧实现的漏洞：按 bootId 前缀找同族只会匹配到自己那一份，一份也
     * 删不掉，陈年文件无限累积。 */
    const now = Date.now();
    for (let i = 0; i < 6; i += 1) {
      writePanel(1000 + i, now - (6 - i) * 10_000, `第 ${i} 次运行\n`);
    }
    await freshInstall();
    const left = fs
      .readdirSync(tmp)
      .filter((n) => n.startsWith("nextjs-panel-"))
      .sort();
    expect(left).toHaveLength(5);
    /* 最老的那份（第 0 次）被删掉，最新的历史（第 5 次）还在。 */
    expect(left.some((n) => n.includes("-1000-"))).toBe(false);
    expect(left.some((n) => n.includes("-1005-"))).toBe(true);
  });
});

/* ISSUE #4681：输出转录的安装是懒的（dev 下 instrumentation register() 在
 * `✓ Ready` 之后的首个请求才触发），服务启动段（dev.mjs 的端口行、命令回显、
 * Next 横幅、`✓ Ready in …`）全都写在安装之前 —— 面板「应用服务」一路看不到
 * 启动日志。修复：安装时把 stdout 重定向文件（`nextjs-stdout-*.log`，启动编排
 * 链路的落点）截至此刻的快照回填进转录。 */
describe("启动段回填（ISSUE #4681）", () => {
  /** 往 nextjs 目录写一份指定时刻的服务 stdout 重定向文件（写入方是启动编排链路）。 */
  function writeServiceStdout(stamp: number, body: string): string {
    fs.mkdirSync(tmp, { recursive: true });
    const file = path.join(tmp, `nextjs-stdout-${stamp}.log`);
    fs.writeFileSync(file, body, "utf8");
    const at = stamp / 1000;
    fs.utimesSync(file, at, at);
    return file;
  }

  it("安装时把 stdout 重定向文件里的启动段回填进转录", async () => {
    writeServiceStdout(
      1,
      "[dev.mjs] COMFYAPP_PORT=3797 host=127.0.0.1（来源：命令行 --p/--port）\n" +
        "▲ Next.js 16.4.6 (Turbopack)\n" +
        "- Local: http://127.0.0.1:3797\n" +
        "✓ Ready in 849ms\n",
    );
    const mod = await freshInstall();
    const text = await readCaptureWhenFilled(mod.panelCaptureLogPath(), "✓ Ready in 849ms");
    expect(text).toContain("----- 应用服务输出（本次运行）-----");
    expect(text).toContain("[dev.mjs] COMFYAPP_PORT=3797 host=127.0.0.1");
    expect(text).toContain("▲ Next.js 16.4.6 (Turbopack)");
    expect(text).toContain("✓ Ready in 849ms");
  });

  it("多份重定向文件按 mtime 取最新（与转录取最新的口径同源）", async () => {
    const base = Date.now();
    writeServiceStdout(base - 60_000, "上一次运行的输出\n");
    writeServiceStdout(base, "本次运行的启动段\n");
    const mod = await freshInstall();
    const text = await readCaptureWhenFilled(mod.panelCaptureLogPath(), "本次运行的启动段");
    expect(text).toContain("本次运行的启动段");
    expect(text).not.toContain("上一次运行的输出");
  });

  it("没有重定向文件（standalone / 裸 dev）时不回填、也不报错", async () => {
    const mod = await freshInstall();
    const text = readCapture(mod.panelCaptureLogPath());
    expect(text).toContain("----- 应用服务输出（本次运行）-----");
    expect(text).not.toContain("Ready");
  });

  it("回填封顶：超过 1MB 只取尾部并按行对齐（窗口第一个半行丢弃）", async () => {
    /* 第一行是 1.2MB 的超长行：1MB 窗口必落在它中间，按行对齐后它整行出局，
     * 回填只剩 TAIL-MARKER —— 钉住「不把整份大文件读进内存 + 不出半行乱码」。 */
    writeServiceStdout(1, `HEAD-MARKER\n${"A".repeat(1200 * 1024)}\nTAIL-MARKER\n`);
    const mod = await freshInstall();
    const text = await readCaptureWhenFilled(mod.panelCaptureLogPath(), "TAIL-MARKER");
    expect(text).toContain("TAIL-MARKER");
    expect(text).not.toContain("HEAD-MARKER");
    expect(text).not.toContain("AAAAAAAA");
  });
});

/* ISSUE #4948：一次 EPIPE 自激循环把单份转录刷到 4.5GB 撑爆磁盘。两道防线
 * 各钉一条契约：① 断流降级切断「错误打印 → 再抛 EPIPE → 再打印」的循环
 * （original 只被打一次，反复打印不再产生新的 uncaughtException）；② 转录
 * 按大小轮转，单段有界，单文件不再可能无界增长。 */
describe("EPIPE 自激循环与转录体量上限（ISSUE #4948）", () => {
  it("断流后反复打印错误：循环被切断，死管道上的原写只发生一次", async () => {
    let originalCalls = 0;
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE", errno: -4047 });
    type WriteFn = NodeJS.WriteStream["write"];
    /* 两条流都换成「每次写都同步抛 EPIPE」的桩：这正是自激循环的现场 ——
     * 兜底打印（console.error → stderr）每过一次 patched 就抛一次。 */
    const throwingWrite: WriteFn = function throwingWrite(
      _chunk: string | Uint8Array,
      encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void,
    ): boolean {
      originalCalls += 1;
      const done =
        typeof cb === "function"
          ? cb
          : typeof encodingOrCb === "function"
            ? encodingOrCb
            : undefined;
      done?.(epipe);
      throw epipe;
    };
    process.stdout.write = throwingWrite;
    process.stderr.write = throwingWrite;

    await freshInstall();
    const line = "⨯ uncaughtException: Error: EPIPE: broken pipe, write\n";
    expect(() => {
      for (let i = 0; i < 500; i += 1) {
        process.stdout.write(line);
        process.stderr.write(line);
      }
    }).not.toThrow();
    /* 两条流各只打到死管道一次：首次即降级，其后 999 次打印全部跳过原写 ——
     * 循环被切断，不会越打越多。 */
    expect(originalCalls).toBe(2);
    /* 流上挂了空 error 监听：断流的异步抵达路径（'error' 事件）也不再能变成
     * uncaughtException。 */
    expect(process.stdout.listenerCount("error")).toBeGreaterThan(0);
    expect(process.stderr.listenerCount("error")).toBeGreaterThan(0);
  });

  it("转录超过单段上限即轮转：单段有界，活动段切到最新一份", async () => {
    /* 用不记录的桩当 original（轮转用例只关心转录侧，不必把 70MB 留在内存里）。 */
    process.stdout.write = () => true;
    const mod = await freshInstall();
    const firstPart = mod.panelCaptureLogPath();

    /* 写 70 个 ~1MB 的块（共 ~70MiB > 64MiB 上限）⇒ 中途必然轮转。 */
    for (let i = 0; i < 70; i += 1) {
      process.stdout.write(`CHUNK-${String(i).padStart(3, "0")} ${"x".repeat(1024 * 1024 - 16)}\n`);
    }

    const live = mod.panelCaptureLogPath();
    expect(live).not.toBe(firstPart); // 活动段已切到轮转后的新文件
    const parts = fs
      .readdirSync(tmp)
      .filter((name) => name.startsWith("nextjs-panel-") && name.endsWith(".log"));
    expect(parts.length).toBeGreaterThanOrEqual(2);
    /* 每一段都有界：上限 + 一个缓冲的余量（轮转以段为单位，不把半段截在行中间）。 */
    const capWithSlack = 64 * 1024 * 1024 + 2 * 1024 * 1024;
    for (const name of parts) {
      expect(fs.statSync(path.join(tmp, name)).size).toBeLessThanOrEqual(capWithSlack);
    }
    /* 首块落在第一段、末块落在活动段：轮转没丢内容、读侧取 mtime 最新即活动段。 */
    expect(readCapture(firstPart)).toContain("CHUNK-000");
    const liveText = await readCaptureWhenFilled(live, "CHUNK-069");
    expect(liveText).toContain("CHUNK-069");
  });
});
