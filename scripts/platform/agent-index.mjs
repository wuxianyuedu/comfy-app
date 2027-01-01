#!/usr/bin/env node
/**
 * agent-index.mjs —— 两个代码索引工具（codegraph / zvec-grep）的**就绪读数入口**（ISSUE #2762）。
 *
 * ── 为什么要有这一层 ──────────────────────────────────────────────────────
 *
 * `.mcp.json` 声明了这两个本地 MCP（用法见 project Skill
 * `.qoder/skills/code-navigation/SKILL.md`），但它们的索引是**每台机器各自的缓存**：
 * 新检出 / 换机器 / 清过一次目录之后，语义查询**返回空而不报错**。于是「查不到」
 * 会被读成「仓库里没有现成实现」—— 而硬规则 24 的复用优先恰恰靠这个结论下判断。
 *
 * 这个入口只做一件事：**把两个工具自己的读数原样交出来**（能不能用、索引了多少
 * 文件、上次建是什么时候），让「这次检索到底可不可信」有一处可读的回答。
 * 它**不判**索引好不好、不替代 Grep / Read 的复核，也不是门禁（硬规则 24：
 * 查不到 ≠ 不存在；门禁判据仍只在 `scripts/check-*.cjs` 与 `.githooks/pre-commit`）。
 *
 * ── 三条形状约定（硬规则 27 的「四条不许」在本入口上的落法）──
 *
 *   · **不另立判定**：就绪与否只取自执行者原值 —— codegraph 取 `codegraph status -j`
 *     的 `initialized`，zvec-grep 取 `zg status --check-ready` 的退出码（它自己
 *     「preserves the normal output and exits non-zero unless ready」）；本文件不猜
 *     「文件数够不够」「上次索引是不是太久」；
 *   · **缺席不许读成通过**：工具不在 PATH / 读数解析不了 ⇒ 退 2（没有结论），
 *     并把它自己的 stderr 原样转出来；退 0 只在**两个工具都明确报就绪**时给出；
 *   · **不吞 stderr**：两个工具的每条原始输出都带前缀转发，尤其 `zg index` 在
 *     embedding provider 未配置时只在 stderr 里说话。
 *
 * 默认**只读**：一个字节都不往索引里写。建索引要人点名 `--init`（`zg index` 牵
 * embedding provider 与凭据，选哪种由人决定，本入口不替人选）。
 *
 * 用法：
 *   pnpm agent:index          只读诊断：两个工具各自报什么就印什么
 *   pnpm agent:index --init   未建索引的就地建起来，随后**重新取一遍**状态再报
 *
 * 退出码：0 = 两个工具都报就绪；1 = 有工具明确报「没就绪」；2 = 没结论
 * （工具不在 / 读数解析不了）—— 2 不是绿，也不是「索引坏了」。
 */
import path from "node:path";

import { runGateStep } from "../launcher-core/shell.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const TAG = "[agent:index]";

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 两个工具各自的「装在哪、索引在哪、MCP 那一面怎么起」——报缺席时一并给出口。 */
const TOOLS = {
  codegraph: {
    install: "pnpm add -g @colbymchenry/codegraph",
    indexDir: ".codegraph",
    mcp: "codegraph serve --mcp",
  },
  zg: {
    install: "pnpm add -g @zvec/zvec-grep",
    indexDir: ".zvec-grep",
    mcp: "zg server --stdio",
  },
};

/**
 * 跑一个外部命令，原样带回 stdout / stderr / 退出码。
 *
 * Windows 上全局安装的 pnpm 包是**无扩展名 shim + `.cmd` / `.ps1` 三件套**，
 * `spawnSync` 起 `codegraph` 不带 shell 会 ENOENT；带 `{shell: true}` 又会打出
 * DEP0190。这里走 `cmd.exe /d /s /c`（参数都是简单词，不经过引号拼接）。
 *
 * @param {string} cmd
 * @param {string[]} args
 * @returns {{missing: boolean, code: number | null, stdout: string, stderr: string}}
 */
export function runTool(cmd, args) {
  // 索引构建（`--init`）是分钟级动作：给 600s；版本探针同预算只封「挂死不返回」。
  // `stdout` / `stderr` 实测在 ENOENT 时是 `undefined` 的那一档已由执行器归一成空串。
  const res =
    process.platform === "win32"
      ? runGateStep("cmd.exe", ["/d", "/s", "/c", cmd, ...args], {
          cwd: ROOT,
          timeoutMs: 600_000,
          echo: false, // 工具读数按 stdout/stderr 解析，回显不得掺入
        })
      : runGateStep(cmd, args, { cwd: ROOT, timeoutMs: 600_000, echo: false });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stdout = res.stdout ?? "";
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stderr = res.stderr ?? "";
  /* 「命令不在」有两种形状：POSIX 的 spawn ENOENT，与 cmd.exe 回显的
   * 「'x' is not recognized …」。两种都是**没取到读数**，不是「没就绪」。
   * `SpawnSyncReturns.error` 的静态类型是 `Error`，`code` 只在运行期由 libuv 挂上来。 */
  const errorCode =
    typeof res.error === "object" &&
    res.error !== null &&
    "code" in res.error &&
    typeof res.error.code === "string"
      ? res.error.code
      : undefined;
  const missing =
    errorCode === "ENOENT" ||
    (process.platform === "win32" &&
      /is not recognized as an internal or external command/i.test(stderr));
  return {
    missing,
    code: typeof res.status === "number" ? res.status : null,
    stdout,
    stderr,
  };
}

/**
 * 两段输出合成一份（保留先后：有些工具把结论写在 stderr 之前）。
 *
 * @param {{stdout: string, stderr: string}} res
 * @returns {string}
 */
function combined(res) {
  return `${res.stdout}${res.stderr}`;
}

/**
 * 原始输出按行加前缀印出；空输出就明说「它什么都没说」。
 *
 * @param {string[]} lines
 * @param {{stdout: string, stderr: string}} res
 */
function relay(lines, res) {
  const text = combined(res).replace(/\s+$/, "");
  if (text === "") {
    lines.push("   │ （它没有输出）");
    return;
  }
  for (const line of text.split("\n")) {
    lines.push(`   │ ${line}`);
  }
}

/**
 * 探 codegraph。就绪只认它自己 `initialized` 这个布尔值。
 *
 * 未建索引时 `codegraph status -j` **退出码仍是 0**（只把 `initialized` 写成 false），
 * 所以这里不拿退出码当结论；JSON 解析失败 / 字段缺失才算「没取到读数」。
 *
 * @param {typeof runTool} [run] 取数方式（用例注入用；缺省就是真的去跑命令）
 * @returns {{id: "codegraph", verdict: "ready" | "not-ready" | "unknown", absence?: "missing-tool", data?: Record<string, unknown>, res: ReturnType<typeof runTool>, reason?: string}}
 */
export function probeCodegraph(run = runTool) {
  const res = run("codegraph", ["status", "-j"]);
  if (res.missing) {
    return {
      id: "codegraph",
      verdict: "unknown",
      absence: "missing-tool",
      res,
      reason: "命令不在 PATH 里",
    };
  }
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    /* 不是 JSON ⇒ parsed 保持 undefined，下面按「取不到读数」处理。 */
  }
  const data = isRecord(parsed) ? parsed : null;
  if (res.code !== 0 || !data || typeof data["initialized"] !== "boolean") {
    return {
      id: "codegraph",
      verdict: "unknown",
      res,
      reason: `\`codegraph status -j\` 没给出可解析的状态（退出码 ${res.code ?? "null"}）`,
    };
  }
  return {
    id: "codegraph",
    verdict: data["initialized"] ? "ready" : "not-ready",
    data,
    res,
  };
}

/**
 * 探 zvec-grep。就绪只认 `zg status --check-ready` 的退出码 —— 那一档同样是它
 * 自己的原话（「exits non-zero unless the Workspace index is ready」），并且
 * 它**同时保留正常输出**，文件数 / 刷新状态都在里面。
 *
 * 非零退出但输出里没有它那句「not ready」⇒ 这不是「没就绪」，是别的故障：
 * 归到「没结论」，把它说的话原样转出来让人看。
 *
 * @param {typeof runTool} [run] 取数方式（用例注入用；缺省就是真的去跑命令）
 * @returns {{id: "zg", verdict: "ready" | "not-ready" | "unknown", absence?: "missing-tool", res: ReturnType<typeof runTool>, reason?: string}}
 */
export function probeZvec(run = runTool) {
  const res = run("zg", ["status", "--check-ready"]);
  if (res.missing) {
    return {
      id: "zg",
      verdict: "unknown",
      absence: "missing-tool",
      res,
      reason: "命令不在 PATH 里",
    };
  }
  if (res.code === 0) {
    return { id: "zg", verdict: "ready", res };
  }
  if (/not ready/i.test(combined(res))) {
    return { id: "zg", verdict: "not-ready", res };
  }
  return {
    id: "zg",
    verdict: "unknown",
    res,
    reason: `\`zg status --check-ready\` 退出码 ${res.code ?? "null"}，但输出里没有它自己的「没就绪」说法`,
  };
}

/**
 * 缺省值的形状统一成一句短话（读数缺失时别印成 0）。
 *
 * @param {unknown} value
 * @param {string} [fallback]
 * @returns {string}
 */
function show(value, fallback = "（未给）") {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
}

const VERDICT_LABEL = {
  ready: "就绪",
  "not-ready": "没就绪",
  unknown: "没取到读数",
};

const VERDICT_CODE = { ready: 0, "not-ready": 1, unknown: 2 };

/**
 * 把一个探针读数渲染成人读的几行。
 *
 * @param {{id: string, verdict: "ready" | "not-ready" | "unknown", absence?: "missing-tool", data?: Record<string, unknown>, res: ReturnType<typeof runTool>, reason?: string}} probe
 * @returns {string[]}
 */
export function renderProbe(probe) {
  const tool = probe.id === "codegraph" ? TOOLS.codegraph : TOOLS.zg;
  const lines = [];
  lines.push(`${TAG} ${probe.id}：${VERDICT_LABEL[probe.verdict]}`);
  if (probe.id === "codegraph" && probe.data) {
    const d = probe.data;
    const index = isRecord(d["index"]) ? d["index"] : {};
    lines.push(
      `   · 版本 ${show(d["version"])} · 索引目录 ${show(d["indexPath"])}`,
      `   · 上次建索引 ${show(d["lastIndexed"], "（还没建过）")}`,
    );
    /* 未建索引时这几格整段缺席（读数是 null）—— 整行「（未给）」只是噪声。 */
    if (typeof d["fileCount"] === "number") {
      lines.push(
        `   · 文件 ${show(d["fileCount"])} · 节点 ${show(d["nodeCount"])} · 边 ${show(d["edgeCount"])}`,
        `   · 索引状态 ${show(index["state"])} · 待处理变更 ${show(d["pendingChanges"])} · 建议重建 ${show(d["reindexRecommended"])}`,
      );
    }
  }
  if (probe.id === "zg") {
    /* zvec-grep 的文件数 / 刷新状态只写在它自己的输出里，转出来、不另算。 */
    relay(lines, probe.res);
  }
  if (probe.reason) {
    lines.push(`   · ${probe.reason}`);
  }
  if (probe.verdict === "unknown") {
    /* 两种缺席的**出口不同**（ISSUE #5446 A）：
     *  · 工具不在 PATH ⇒ 装工具（`pnpm install` 修不好它，它不在依赖里）；
     *  · 工具在、读数解析不了 ⇒ 去读它自己那段原话，别按「没装」去装第二遍。
     * 折成同一句话的后果：新检出的人照「没就绪」去 `--init`，而那条路根本走不到。 */
    if (probe.absence === "missing-tool") {
      lines.push(
        `   · 它不在 PATH 里 —— 本入口修不好这一档（装完再跑一次本入口）：${tool.install}`,
        `   · 装好之后的 MCP 面：${tool.mcp}`,
      );
    } else {
      lines.push(
        `   · 它在，但读数取不到 —— 先看它自己下面那段原话；装法（确认没装才用）：${tool.install}`,
      );
    }
    if (probe.id === "codegraph") {
      relay(lines, probe.res);
    }
  }
  if (probe.verdict === "not-ready") {
    lines.push(`   · 索引目录：${path.join(ROOT, tool.indexDir)}（本机缓存，不入库）`);
  }
  return lines;
}

/**
 * 汇总两个读数：2（没结论）压过 1（没就绪）压过 0（都就绪）。
 *
 * @param {Array<{verdict: "ready" | "not-ready" | "unknown"}>} probes
 * @returns {number}
 */
export function combineVerdicts(probes) {
  let total = 0;
  for (const p of probes) {
    total = Math.max(total, VERDICT_CODE[p.verdict]);
  }
  return total;
}

/**
 * 把两个探针的读数印成一份报告（诊断与 `--init` 之后共用同一条出口）。
 *
 * @param {Array<ReturnType<typeof probeCodegraph> | ReturnType<typeof probeZvec>>} probes
 * @param {{afterInit?: boolean}} [opts]
 */
function report(probes, opts = {}) {
  const out = [];
  out.push(
    opts.afterInit
      ? `${TAG} 下面是**重新取一遍**的读数（\`--init\` 之后不沿用建索引前那一份）：`
      : `${TAG} 只读诊断（不改任何索引）—— 状态全部取自两个工具自己的读数：`,
  );
  for (const p of probes) {
    out.push(...renderProbe(p));
  }
  const total = combineVerdicts(probes);
  const state = total === 0 ? "ok" : total === 1 ? "red" : "skip";
  const missingTools = probes.filter((p) => p.absence === "missing-tool").map((p) => p.id);
  out.push(
    `${TAG} 结论：${
      state === "ok"
        ? "两个工具都报就绪 —— 这两条检索通道现在可用"
        : state === "red"
          ? "有工具明确报**没就绪** —— 现在不能把它的空结果当「仓库里没有」"
          : missingTools.length > 0
            ? `**工具不在场**（${missingTools.join(" / ")} 不在 PATH 里）—— 这一档不是绿，` +
              "**也不是「索引坏了」**：检索面直接缺席，不是「返回空」"
            : "**没取到读数**（输出解析不了）—— 这一档不是绿，也不是「索引坏了」"
    }`,
    `${TAG} 边界：索引只是导航加速，不替代 Grep / Read 复核，也不替代门禁（硬规则 24：查不到 ≠ 不存在）。`,
  );
  /* 下一步**按这一跑实际缺什么来念**（ISSUE #5446 A：三种缺席的出口不同，折成一句
   * 就会把人送去跑一条走不到的路）：
   *  · 工具不在 ⇒ 装（本入口修不好，硬规则 26 那条 `pnpm install` 也修不好它）；
   *  · 工具在、没建索引 ⇒ `--init`；
   *  · 工具在、读数解析不了 ⇒ 读它自己那段原话，本入口不猜。 */
  if (missingTools.length > 0) {
    out.push(
      `${TAG} 下一步：先把 ${missingTools.join(" / ")} 装上（装法见上，一条 \`pnpm add -g …\`）；` +
        "**本次检索面缺席 ⇒ 复用优先（硬规则 24）的第一道判据不成立**，" +
        "要下「没有现成实现」的结论只能用 Grep / Read 复核，并把查过哪些面写下来。",
    );
  }
  if (total === 1) {
    out.push(
      `${TAG} 下一步：\`pnpm agent:index --init\` 把没建的索引就地建起来（zvec-grep 的 embedding provider 仍由人决定）。`,
    );
  }
  if (state === "skip" && missingTools.length === 0) {
    out.push(`${TAG} 下一步：读上面各工具自己的原话；本入口不替你猜它挂在哪一步。`);
  }
  for (const line of out) {
    writeStdout(`${line}\n`);
  }
  return total;
}

/**
 * `--init`：只对**明确报「没就绪」**的工具动手，然后重新探一遍。
 *
 * 已有索引的工具一个字节都不动（重建是 `codegraph sync` / `codegraph index` 的事，
 * 属于各自的维护动作，本入口不替它们猜「要不要重建」）。
 *
 * @param {Array<ReturnType<typeof probeCodegraph> | ReturnType<typeof probeZvec>>} before
 */
function initialize(before) {
  for (const p of before) {
    if (p.verdict !== "not-ready") {
      if (p.verdict === "unknown") {
        writeStdout(
          p.absence === "missing-tool"
            ? `${TAG} ${p.id}：工具不在 PATH 里，建索引这一跳走不到 —— 先装它（见下面那份诊断里的装法），再跑一次本入口\n`
            : `${TAG} ${p.id}：读不到它的状态，不试着建索引（先让它能回答 \`status\`，见下面那份诊断）\n`,
        );
      } else {
        writeStdout(`${TAG} ${p.id}：已经报就绪，不再动它\n`);
      }
      continue;
    }
    const [cmd, args] = p.id === "codegraph" ? ["codegraph", ["init", "--yes"]] : ["zg", ["index"]];
    writeStdout(`${TAG} 跑 \`${cmd} ${args.join(" ")}\`：\n`);
    const res = runTool(cmd, args);
    /** @type {string[]} */
    const lines = [];
    relay(lines, res);
    for (const line of lines) {
      writeStdout(`${line}\n`);
    }
    if (res.code !== 0) {
      writeStdout(
        `${TAG} 它没跑成（退出码 ${res.code ?? "null"}）—— 上面是它自己的原话；` +
          "建不出来这件事照实记，不在这里替它改名成「已就绪」\n",
      );
    }
    if (p.id === "zg") {
      writeStdout(
        `${TAG} 注：\`zg index\` 若报缺 embedding provider，那是**由人选**的形态（\`zg config\` / \`zg auth status\` 自查），本入口不替你选\n`,
      );
    }
  }
}

/**
 * @param {string[]} [argv]
 * @returns {number} 退出码
 */
export function main(argv = scriptArgs()) {
  if (argv.includes("--help") || argv.includes("-h")) {
    writeStdout(
      "用法：\n" +
        "  pnpm agent:index          只读诊断（默认）\n" +
        "  pnpm agent:index --init   未建索引的就地建起来，随后重新取一遍状态\n" +
        "退出码：0 = 两个工具都报就绪；1 = 有工具明确报没就绪；2 = 没取到读数（不是绿）\n",
    );
    return 0;
  }
  const unknown = argv.filter((a) => a !== "--init");
  if (unknown.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${unknown.join(" / ")} —— 本入口只认 --init；` +
        "拼错的旗标不会生效，退 2 表示这次什么都没查（不是「已就绪」）\n",
    );
    return 2;
  }
  const probes = [probeCodegraph(), probeZvec()];
  if (argv.includes("--init")) {
    initialize(probes);
    return report([probeCodegraph(), probeZvec()], { afterInit: true });
  }
  return report(probes);
}

// oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main());
}
