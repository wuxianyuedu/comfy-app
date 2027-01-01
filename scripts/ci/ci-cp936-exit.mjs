#!/usr/bin/env node
/**
 * ci-cp936-exit.mjs — 子进程 CP936 出口包装器（入口与主流程）。
 * 纯辅助（解析/拆行/转码/失败格式化）在 ci-cp936-exit-support.mjs。
 */
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";

import { describeGlyphReplacements, normalizeCp936Glyphs } from "./ci-cp936-glyphs.mjs";

import {
  POST_EXIT_CLOSE_IDLE_MS,
  exitCodeFromTermination,
  formatSpawnFailure,
  parseInvocation,
  resolveShellInvocation,
  splitStreamChunk,
  writeCp936,
} from "./ci-cp936-exit-support.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

export * from "./ci-cp936-exit-support.mjs";

/**
 * 起命令、抓输出、以 CP936 重发、转出退出码 —— 编排那一层（文件尾的直接执行入口调它）。
 *
 * **退出码是这条 Promise 的唯一值**：入口里那句 `process.exit(code)` 是本文件唯一把
 * 结论转出去的地方（下游 stage 靠它判红绿）。
 *
 * `resolve` 的出参按**可缺**声明：它是**注入面**，用例会拿故意坏掉的形状喂进来
 * （下面那段校验就是为这些写的：`undefined` 悄悄流下去只会变成 `spawn(undefined, …)`
 * 的 `ERR_INVALID_ARG_TYPE`）。按「一定是好形状」声明会让那段校验被判成多余条件。
 *
 * @param {string[]} argv
 * @param {{platform?: NodeJS.Platform,
 *          env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
 *          spawnProc?: typeof spawn,
 *          write?: typeof writeCp936,
 *          resolve?: (cmd: string, args: string[], options?: {
 *            platform?: NodeJS.Platform,
 *            env?: NodeJS.ProcessEnv | Record<string, string | undefined>,
 *          }) => {command?: string, args?: string[], resolved?: boolean} | null | undefined,
 *          out?: (chunk: string) => void,
 *          postExitCloseIdleMs?: number}} [ports]
 * @returns {Promise<number>} 该转出去的退出码
 */
export async function runWithCp936Exit(
  argv,
  {
    platform = process.platform,
    env = process.env,
    spawnProc = spawn,
    write = writeCp936,
    resolve = resolveShellInvocation,
    out,
    postExitCloseIdleMs = POST_EXIT_CLOSE_IDLE_MS,
  } = {},
) {
  const { command, args, usage } = parseInvocation(argv);
  const emit = out ?? ((chunk) => writeStdout(chunk));
  if (!command) {
    emit(`${usage}\n`);
    return Promise.resolve(2);
  }
  /* 解析成「这台机器上真被执行的那条命令」——判据是**仓里那一份**（`resolve` 是它的
   * 注入面）。用的必须是**收名字**的那一层 `resolveCommandInvocation()`：它的兄弟
   * `commandInvocation()` 收的是**候选路径**，解析不出来时**原样退回候选** ——
   * 那个「回退」对一条盘上的路径是忠实的，对 `pnpm` 这种名字却是把 `spawn("pnpm")`
   * 扔给 Windows（ENOENT，见头注第三个坑）。 */
  /* 解析口自己就是那位执行者（默认值 `resolveShellInvocation`：名字查 PATH、路径过
   * 形态判据）。这里只负责把它交出的形状校验一遍。
   *
   * ⚠️ **只把 `env` 交下去，`platform` 刻意不交**。两条都是「注入面」，但只有一条是
   * 解析层的事实：`env` 决定**问哪张 PATH**（不交，用例造的自己那个假 PATH 根本不参与，
   * 于是「默认解析口接没接上」那条判据实际判的是这台机器上恰好装着什么 —— Windows 上
   * 它解析到 corepack 的 `pnpm.ps1`、经宿主起，`seen[0]` 成了 `pwsh.EXE`，实测红）。
   * 而 `platform` 交下去会**改掉另一批用例判的东西**：同一份文件里那两条
   * 「模拟非 Windows」的用例真起 `echo`，POSIX 的 `executableExts` 只剩无扩展名那一档，
   * Windows 的 PATH 上一个都找不到 ⇒ 它们从「判转码不转码」变成「判这台机器有没有
   * 一个叫 `echo` 的无扩展名文件」。那两条要模拟的是出口那一半，从来不是解析层。
   * 边界写在代码里而不是靠人记得，见 `resolveShellInvocation` 的那条 ⚠️。 */
  const invocation = resolve(command, args, { env });
  /* 解析口必须交出 `{command, args, resolved}`：`undefined` 悄悄流下去只会变成
   * `spawn(undefined, …)` 的 `ERR_INVALID_ARG_TYPE`（报错点离真因一整层）。
   * 生产路径另有护栏 —— `spawn` 传函数会抛，于是「拿 Promise resolve 当注入面」
   * 这条错法在**真跑一次**时就红，而不是等到 Windows 上才炸（见对应用例）。 */
  if (
    !invocation?.command ||
    !Array.isArray(invocation.args) ||
    typeof invocation.resolved !== "boolean"
  ) {
    throw new TypeError(
      "[cp936-exit] 命令解析口没有交出 {command, args, resolved} —— " +
        "它该是 resolveCommandInvocation 或一个同形状的注入面",
    );
  }
  /* PATH 上查无此命令 ⇒ **给出可读出口**（同一条处置：`resolved: false` 是「找不到」，
   * 不是「用裸名字再试一次」）。裸名字丢给 spawn 只会拿回一句信息量很低的 ENOENT，
   * 而那正是 `Install dependencies` 那一格上看到的形态。 */
  if (!invocation.resolved) {
    emit(
      `[cp936-exit] PATH 上找不到这条命令：${command} —— ` +
        "已按 PATH（含 PATHEXT）找过，它不在盘上\n",
    );
    return Promise.resolve(127);
  }
  const realCommand = invocation.command;
  /* 参数用**解析口交回来的那一份**（宿主前缀 + 原参数都由它拼好）。 */
  const realArgs = invocation.args;
  /* 形参叫 `settle` 而**不是** `resolve`：上面那个 `resolve` 是解析口的名字，同名会
   * 让「谁在调谁」变成读者要推的事（这条遮蔽本文件真踩过，见头注第三个坑）。
   *
   * `settled` 闸：交账口现在有三个（`close` / `error` / exit 后的
   * close 兜底），互相都可能抢到对方前面 —— Promise 的第二次 resolve 无害，但
   * 「只说一次」的话与计时器要靠这道闸保证。 */
  return new Promise((settle) => {
    let settled = false;
    /** 交账口的幂等闸（谁先到谁交账；第二次 resolve 无害，闸后的话只说一次）。
     *
     * @param {number} code */
    const settleOnce = (code) => {
      if (settled) {
        return;
      }
      settled = true;
      settle(code);
    };
    /* `shell: false` 是默认 —— 本文件**不**替调用方解释命令行。stage 里那条命令
     * 本身可能是 `pnpm run build` 这种带子命令的形态，但它的解析归它自己的宿主
     * （`.cnb.yml` 的 stage shell），这里只管把 token 原样递过去。 */
    const child = spawnProc(realCommand, realArgs, {
      stdio: ["inherit", "pipe", "pipe"],
      windowsHide: true,
    });
    /* **边到边发**，不是攒到 `close` 再发一次（见 `splitStreamChunk()` 的文件头）：
     * 攒着的那一版在**分钟级 + 外壳被平台按 stage 墙钟掐掉**的 stage 上会把整轮日志
     * 一起带走（那一档里本文件一句都不会执行）—— `E2E 关键流程` 那 36 分钟零行
     * 就是这么来的。⚠️ 当时归因为「被 kill 时 `close` 不再来」是**错的**：子进程被
     * 信号终止时 `close` 照来，见头注那一条与。
     *
     * `carry` 是**行尾那半截**：按 `\n` 切而不是按块切，是因为一块可能正好截在
     * 多字节字符中间，按 CP936 编出去就是乱码字节（GBK 变长）。
     *
     * `warnedTranscodeFailure` 的作用是**让「转码没做成」那条提示只说一次**：
     * 它原来是每跑收尾一句，现在成了按行发，每行都重复一遍会把真输出埋掉。 */
    let carry = "";
    let warnedTranscodeFailure = false;
    /* **exit 之后的 close 兜底**。
     *
     * `exitInfo` 是 exit 事件交出的那份结论（close 兜底按它交账）；`null` = 还没退。
     * `postExitTimer` 只在 exit 之后 armed：child 还活着时结论不在手，兜底没有
     * 交账的资格 —— 「不许把没判完洗成绿」在这一格的形状就是「timer 不早于 exit」。 */
    /** exit 事件交出的那份结论（close 兜底按它交账）；`null` = 还没退。 */
    /** @type {{code: number | null, signal: string | null} | null} */
    let exitInfo = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let postExitTimer = null;
    let exitAt = 0;
    /* 字形归一化的**跨块累计**。
     *
     * 为什么要单独记一份：转码是**边到边发**的，一个 stage 的输出会分成很多块，
     * 而「这一跑里有哪些字符没有 CP936 字形」是**整跑**的性质。记在这里 ⇒
     * 收尾时能打一条**总数**；即时读数则只对**第一次出现的那个字符**打一条
     * （同一个字符重复出现几百次，逐次打会把真输出埋掉）。
     *
     * ⚠️ 记的是**原字符**而不是替代物：`✓` 与 `✔` 都归到 `√`，但它们在原文里
     * 是两回事，汇总时要能分辨。 */
    const glyphTotals = new Map();
    /**
     * 发一批**整行**文本：Windows 上过 PowerShell 转码、其余平台原样。
     *
     * `ok: false` 时原文照打（转码是外壳、不是判据），退出码不受影响。
     *
     * @param {string} text
     */
    const flush = (text) => {
      if (!text) {
        return;
      }
      if (platform !== "win32") {
        /* 非 Windows：CP936 这一跳不存在，原样转出（不假装转过了）。 */
        emit(text);
        return;
      }
      /* **先把没有 CP936 字形的字符换成读得出来的写法，再交给转码**。
       *
       * 这一步放在**转码之前**而不是之后：CP936 编不出来的字符，.NET 的编码器
       * 会把它们各自写成**一个问号**（单字节 `0x3F`）—— 而那个问号与「原文里本来
       * 就有的问号」逐字同形。放在之后就已经晚了（信息在那一步就没了）。
       *
       * 被吃掉的往往不是装饰，是判决：vitest 的**绿色通过标记** `✓` 就在这一列
       * （而红色失败标记 `×` 有字形、活得好好的）—— 于是「这一条过了」在日志上
       * 打印成一个问号。详见 `scripts/ci/ci-cp936-glyphs.mjs` 的文件头。 */
      const normalized = normalizeCp936Glyphs(text);
      if (normalized.replaced.length > 0) {
        const fresh = [];
        for (const item of normalized.replaced) {
          const prev = glyphTotals.get(item.from);
          glyphTotals.set(item.from, {
            from: item.from,
            to: item.to,
            count: (prev?.count ?? 0) + item.count,
          });
          /* 第一次出现的字符才打即时读数：重复的那个只进总数。 */
          if (!prev) {
            fresh.push(item);
          }
        }
        if (fresh.length > 0) {
          /* ⚠️ **读数必须走 `write`（CP936 那一跳），不能走 `emit`** ——
           * `emit` 是本进程 stdout 的直写（UTF-8 字节），而平台按 CP936 解一切：
           * 走 `emit` 的中文会在日志里变成乱码，那正是这一层要治的病。
           * 这句话自己的字符也必须**全是 CP936 编得出来的**（`describeGlyphReplacements`
           * 保证了这一点）。 */
          const said = describeGlyphReplacements(fresh);
          /* 空串 = 这批全在登记表里（换法本来就读得出来）⇒ **整行不发**，
           * 发一个空行比不发更吵。 */
          if (said !== "") {
            const line = `${said}\n`;
            const { ok } = write(line, { stdio: "inherit" });
            if (!ok) {
              emit(line);
            }
          }
        }
      }
      /* 转码成功时**不必再 emit** —— `write()` 已经把 PowerShell 那份 936 字节
       * 直接接到本进程的 stdout 上了（`stdio: "inherit"`）。这里只在没做成时
       * 兜底把原文照打一遍。 */
      const { ok } = write(normalized.text, { stdio: "inherit" });
      if (ok) {
        return;
      }
      if (!warnedTranscodeFailure) {
        warnedTranscodeFailure = true;
        emit(
          "[cp936-exit] 转码这一步没做成（PowerShell 起不来？）—— 原文照打，" +
            "日志可能仍是乱码；退出码不受影响\n",
        );
      }
      emit(normalized.text);
    };
    for (const stream of [child.stdout, child.stderr]) {
      /* **显式钉 UTF-8**：`String(buffer)` 走 `buf.toString()`，其默认编码取自
       * `process.stdout` 的 `writableEncoding` —— Windows 上那是**宿主代码页
       * （CP936）**。看着等价，实则这条链的**第一跳**就在这里断：子进程的 UTF-8
       * 字节被按 936 解成乱码串，后面拿 PowerShell 再按 936 编回去只是把乱码换个
       * 编码存下来（「先解对、再编回」两段里的第一段，`ci-console-encoding.mjs`
       * 钉的是控制台那一半，这里钉的是抓子进程这一半）。 */
      const textStream = /** @type {{ setEncoding?: (encoding: string) => void }} */ (
        /** @type {unknown} */ (stream)
      );
      textStream.setEncoding?.("utf8");
      stream.on("data", (d) => {
        const split = splitStreamChunk(carry, String(d));
        carry = split.carry;
        flush(split.text);
        /* exit 之后还来的字节说明排水活着：静默预算从这一刻重算（只计静默，
         * 不计总量 —— 见 `POST_EXIT_CLOSE_IDLE_MS`）。没退时 `exitInfo` 是 null，
         * 这一句不参与「child 活着」的任何计时。 */
        if (exitInfo !== null && postExitTimer !== null) {
          postExitTimer.refresh();
        }
      });
    }
    /** close 与 exit 后兜底**两条路共用**的收尾：残余半行 → 字形总数 → 终止读数 →
     * 交出折算的退出码。抽出来的理由：兜底那一路（）要的不是另一份收尾，
     * 是同一份收尾换一个到法 —— 两份各自漂移就是下一处「一边修好另一边还是旧的」。
     *
     * @param {number | null} code
     * @param {string | null} signal
     */
    const finalize = (code, signal) => {
      /* 行尾那份残余（**没有换行符收尾的最后一个片段**）在这里补发：`close` 一到
       * （或兜底到点，见下），那一行就到底了。
       *
       * ⚠️ 「被 kill 时 `close` 不会来」是本文件挂着的一条**错前提**：子进程被信号终止时 `close` **照来**，带的是 `code=null` +
       * `signal=SIGTERM`。真「什么都不会来」的那一档是**外壳自己被杀** —— 平台按
       * stage 墙钟掐掉这一跳时，下面这几句根本没有执行者，而那时读到的结论是平台
       * 自己那句 `timeout … exceeded`（不是这里的退出码）。流式改造买的正是前一档
       * 之外的东西：被 kill 之前每一行都已经发出去了。 */
      flush(carry);
      carry = "";
      /* 收尾打一条**总数**：逐块那条只对第一次出现的字符说「这个被换过」，而
       * 「这一跑一共换了几处」是整跑才答得出的问题。逐块读数留给人看形态，
       * 这一条留给想核对总量的人。
       *
       * ⚠️ 同样走 `write`（CP936 那一跳）—— `emit` 那条路是 UTF-8 直写，
       * 平台按 CP936 解，中文会在那里变成乱码。
       *
       * 子进程被终止时这一条**照样打**（`close` 会来，见上面那段）—— 只有外壳
       * 自己被杀那一档才没有它，而那一档本来就没有任何一行是外壳写的。 */
      if (glyphTotals.size > 0) {
        const said = describeGlyphReplacements([...glyphTotals.values()], "这一跑");
        /* 与逐块那条同判据：只有落了 `\uXXXX` 兜底的才值得出声。
         * 一整跑都在登记表里 ⇒ 这一行也不发 —— 登记表的形状就应该是「安静地按设计跑完」。 */
        if (said !== "") {
          const summary = `${said}\n`;
          const { ok } = write(summary, { stdio: "inherit" });
          if (!ok) {
            emit(summary);
          }
        }
      }
      const exitCode = exitCodeFromTermination(code, signal);
      /* `code === null` = 「这条命令不是自己退出的」，而转出去的码是**外壳折算的**、
       * 不是子进程给的那个 ⇒ 必须念一行出声：不然读日志的人拿着 143 去查「哪条命令
       * 退 143」，而那条命令一次都没退出过。
       *
       * 同样走 `write`（CP936 那一跳）—— 这一行有中文，`emit` 那条 UTF-8 直写的路
       * 在平台上会被解成乱码（与上面那条总数同一个口径，）。 */
      if (code === null) {
        const how = signal ? `子进程被 ${signal} 终止` : "子进程没有交代结束方式";
        const line =
          `${how}（没有跑到结论）⇒ 外壳退出 ${exitCode}；` + "这不是那条命令自己退的码\n";
        const { ok } = write(line, { stdio: "inherit" });
        if (!ok) {
          emit(line);
        }
      }
      return exitCode;
    };
    child.on("error", (err) => {
      /* 起不来（命令不存在）也是「这条命令的结论」，走同一个复核出口：
       * 原文照打 + 非零退出码（127 是壳里「命令没找到」的常规形态）。
       *
       * 但**「结论在」不等于「结论够用」**：这条出口此前只回一句
       * `起不了这条命令：<command>`，而真因的每一条线索都在手里 —— `err.code`
       * （`ENOENT` 是「盘上没这件东西」，`EACCES` / `EINVAL` 是「有，但起不来」，
       * 两者要做的处置完全不同）、解析口交回来的**绝对路径**（这条是一行
       * `module.exports` 的 shim 还是真的可执行文件，看路径就看得出）、以及
       * 调用方自己写的那份原文（相对路径与绝对路径在这里长得一样，分不开）。 */
      if (settled) {
        return;
      }
      emit(
        `${formatSpawnFailure({
          err,
          command,
          realCommand,
          cwd: process.cwd(),
        })}\n`,
      );
      settleOnce(127);
    });
    child.on("exit", (code, signal) => {
      /* **结论到手的时刻**：从这一行起，这条命令跑成什么样已经
       * 定了 —— 外壳不该再被 stdio 的收尾绑住。这里只记录 + armed 静默预算，
       * 不交账：正常形态 `close` 前后脚就到（实测 ~130ms），残余半行与字形总数
       * 都由它收，预算那条路是给「close 被孙进程的管道写端拖住」的现场留的。
       *
       * 没退不 armed：timer 晚于 exit 才存在，就是「不许把没判完洗成绿」
       * 在这一格的形状 —— 兜底交的账永远是 exit 已交出的那份。 */
      exitInfo = { code, signal };
      exitAt = Date.now();
      postExitTimer = setTimeout(() => {
        postExitTimer = null;
        /* 兜底与 close 互相都可能抢到对方前面：闸后面的话只说一次、
         * `finalize` 的残余半行与字形总数也只发一遍。 */
        if (settled) {
          return;
        }
        const waited = Math.max(1, Math.round((Date.now() - exitAt) / 1000));
        /* 这一行直接走 `write`、不过 `flush` 的字形归一化 ⇒ 文案里的字符必须
         * **全是 CP936 编得出来的**（`⇒` 没有字形，会被 .NET 编成 `?`；
         * 箭头用 `→`，它有字形 —— 与 `ci-cp936-glyphs.mjs` 头注的口径一致）。 */
        const line =
          `[cp936-exit] 子进程已退出、close 静默 ${waited}s 没来 —— ` +
          "输出管道的写端还被某个比子进程活得久的孙进程持有（ 现场复现）→ " +
          `按 exit 已交出的结论交账；死根的树收不到（taskkill /T 够不着），孙进程留给自己与平台收尾\n`;
        /* 与收尾那几条同一个口径：走 `write`（CP936 那一跳），不走 `emit`。 */
        const { ok } = write(line, { stdio: "inherit" });
        if (!ok) {
          emit(line);
        }
        settleOnce(finalize(code, signal));
      }, postExitCloseIdleMs);
    });
    child.on("close", (code, signal) => {
      /* 正常路：stdio 全关了，残余半行、字形总数、终止读数都在 `finalize` 里。
       * 迟到的 close（兜底已按 exit 交过账）到此为止：闸后那句是幂等的一半。 */
      if (postExitTimer !== null) {
        clearTimeout(postExitTimer);
        postExitTimer = null;
      }
      if (settled) {
        return;
      }
      settleOnce(finalize(code, signal));
    });
  });
}

/* 「是不是被直接执行」用**两侧都过 `path.resolve`** 的比较 —— 拼 `file://${argv[1]}`
 * 在 Windows 上恒不相等，那段就一次都不跑（与 `ci-toolchain-selfcheck.mjs`
 * /`python-probe.mjs` 同一条处置，它们的头注记着这个形态）。 */
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const code = await runWithCp936Exit(scriptArgs());
  /* 退出码**必须**转出去：外壳吞掉它等于把被包那条命令的结论一起吞掉
   * （`ci-toolchain-selfcheck.mjs` 的 `main()` 返回值被丢那一次就是这么红的）。 */
  process.exit(code);
}
