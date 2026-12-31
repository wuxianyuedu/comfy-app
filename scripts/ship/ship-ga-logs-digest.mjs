#!/usr/bin/env node
/**
 * `ship-ga-logs-digest.mjs` —— 从 GA 日志正文里**只提失败点**（文件、行号、错误行），
 * 供 relay 评论与 `pnpm ship --gh-logs` 共用（§12.18 一份实现）。
 *
 * 修问题要的是「哪个文件哪一行报了什么」，而不是 1.3 MB 的 runner 启动日志。
 * 这里纯文本解析、零网络、零判定：抓不到已知形状时如实回空，由调用方给完整日志出口。
 *
 * 解析的形状：
 *   · `##[error]` 行（GA 注解，含 `TS18048`）；
 *   · `##[warning]<文件>:<行>:<列>: <消息>`（带位置的 GA 警告注解 —— `oxlint --deny-warnings`
 *     让整格退 1 时，唯一的失败行就是这种 `##[warning]`：它不带 `##[error]` 也不带
 *     `error <码>:`，只认上两形会让整份日志摘要回 0 条）；
 *   · `[红] <判据名>（退出码 …）` 与其后缩进的 `· <文件> TSxxxx`；
 *   · `R\d+ <规则说明>` 判据证据行（如 `R5 超限文件(src/… → 912 行,阈值 900)`）：
 *     文件结构硬规则一类判据的违规明细**没有** `TSxxxx` / `· ` 前缀，只认上面几形会
 *     让「判据红：文件结构硬规则(R1-R12，R5 硬闸)」底下看不到是哪个文件、违反了哪条；
 *   · `H1/H2 <规则说明> → <文件>（<证据>）` 硬闸反引证据行（UI/逻辑分离：
 *     `H1 逻辑模块反引 .tsx → <file>（<specs>）`），以及 `· <文件>:<行> → "<说明符>"`
 *     断链 import 证据行：这两类判据的违规明细既无 `TSxxxx` 也无 `R\d+` 前缀，
 *     只认上面几形会让「违规 0 处 · 0 个文件」「断链 import(硬闸)」底下看不到真凶；
 *   · `[skip] <判据名>（这一条没判：…）`（判据没判 ⇒ 整格判红，是最常见的一种红）；
 *   · `FAIL [环境标签] <测试文件> > <套件> > <用例>` 及其后紧随的
 *     `<错误类型>: <原因>` 与 `❯ <文件>:<行>:<列>` 堆栈首帧（vitest 失败块）；
 *   · `<文件>(<行>,<列>): error <码>: <消息>` 通用编译器诊断；
 *   · `  <文件>:<行>:<列>  <规则码>  <消息>` 判据诊断行（如已清零 oxlint 规则集回潮明细）
 *     与 `  - <文件>:<行> <说明>` 通用带位置证据行（如视图热点明细）：这两类明细可能落在
 *     几十行按规则读数汇总的中段，只认上面几形会让「判据红：…（退出码 1 · 82 行输出）」
 *     底下看不到是哪个文件、哪条规则；
 *   · `##[error]<格名> 红（退出码 N）：<原因>` 阶段级红行（ci-step-verdict 的 GA 注解）：
 *     标成「判据红」，与同一失败窗口里的具体失败点并列；
 *   · 其它判据证据族：`P<n>` / `Z[123]` / `H[1-9]` 规则号行、`✗ <文件>:<行>`、
 *     `[标签] <文件>:<行> — …`、`<N> 行  <文件>:<行>`、`  · <文件>（N 处）` /
 *     `  · N 处  <文件>`、gateFail 展出的裸文件路径与 `⇄ <孪生文件>`，以及 `[没跑起来]`。
 *
 * 判据级那几行（`[红]` / `[skip]`）**没有文件行号**，但它们就是「红在哪」：判据整格
 * 红的日志里可能一条编译器诊断都没有，只收文件行号会让摘要空着、读者分不出绿还是红。
 *
 * 与 `##[error]Process completed with exit code` / `重档静态判据 红` / vitest 点阵
 * 这类收尾噪声分开：它们只说明「有东西红了」，不指向可修的文件行。
 */

/** 单条失败点最多列多少行（超出给「还有 N 条」）。 */
export const DIGEST_MAX_ITEMS = 40;

/** 单条错误行最多保留多少字符（避免压缩成一行超长日志）。 */
const MAX_LINE_CHARS = 300;

/** ANSI 颜色码（vitest 输出带色）；控制字符走 `String.fromCharCode` 构造，不写字面量。 */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "gu");

/** 时间戳前缀 `2026-12-22T08:50:50.5163880Z `。 */
const TS = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+/u;

/** 编译器诊断（用交替分组统一行列捕获，避免可选组 undefined 类型噪声）。 */
const DIAG =
  /(?<file>[\w./\\-]+\.(?:ts|tsx|mjs|cjs|js|jsx|json|rs|yml|yaml|css|md|ps1))(?:\((?<line>\d+),(?<col>\d+)\)|:(?<line2>\d+):(?<col2>\d+)):\s*error\s+(?<code>[A-Z0-9]+):\s*(?<msg>.+)$/u;

/**
 * 带代码位置的 GA 警告注解：`##[warning]<文件>:<行>:<列>: <消息>`。
 *
 * 本仓 lint 是 `oxlint --deny-warnings`：警告会让整格以 exit 1 收尾，而 GA 在日志里
 * 呈现的失败行就是这个形状（没有 `##[error]`、没有 `error <码>:`）。不带位置的
 * `##[warning]`（runner / 缓存那类基础设施警告）不在此列，仍按噪声处理。
 */
const WARN_ANNOTATION =
  /^##\[warning\](?<file>[\w./\\-]+\.(?:ts|tsx|mjs|cjs|js|jsx|json|rs|yml|yaml|css|md|ps1)):(?<line>\d+):(?<col>\d+):\s*(?<msg>.+)$/u;

/** 纯噪声行：vitest 点阵进度（含夹在其中的 WARN 时间戳）、进程收尾码、runner 警告。 */
const NOISE = [
  /^Process completed with exit code/u,
  /^重档静态判据 红（退出码/u,
  new RegExp(
    `^[.·${String.fromCharCode(27)}\\s]+(?:stdout\\s*\\||\\[\\d{4}-|\\[\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?\\]|WARN:)`,
    "u",
  ),
  new RegExp(`^[.·${String.fromCharCode(27)}[0-9;m\\s]+$`, "u"),
];

/** 判据汇总行：`· <文件> TS18048: 基线 0 → 当前 2（新增 2 处）`；文件名须带后缀，避免误吃点阵进度。 */
const GATE_SUMMARY =
  /^\s*·\s*(?<file>[\w./\\-]+\.[A-Za-z0-9]+)\s+(?<code>[A-Z0-9]+):\s*(?<msg>.+)$/u;

/** 判据红行：`[红] <名字>（退出码 …）`。 */
const GATE_RED = /\[红\]\s*(?<name>.+?)（退出码/u;

/** 判据红整行（含括注里的计数读数）：`[红] <名字>（退出码 1 · 81 行输出 · 12202ms）`。 */
const GATE_RED_LINE = /^\[红\]\s*(?<name>.+?)（(?<detail>.+)）$/u;

/**
 * 相对文件路径 token（含常见源码 / 配置 / 文档 / 脚本后缀，兼容路由组括号与点目录）。
 * 判据证据行共用这一份，不各写一套后缀表。
 */
const FILE_TOKEN = String.raw`(?:[\w.()-]+\/)*[\w.()-]+\.(?:ts|tsx|mjs|cjs|js|jsx|json|rs|py|ps1|md|yml|yaml|toml|css|html)`;

/** 判据证据行：`R5 …` / `P1 … → <文件>` / `Z1 … → <文件>` / `H1 … → <文件>`。 */
const RULE_EVIDENCE = /^\s*(?<code>R\d{1,2}|P\d{1,2}|Z[123]|H\d{1,2})\s+(?<msg>.+)$/u;

/**
 * UI/逻辑分离硬闸的证据行：`H1/H2 <说明> → <文件>（<反引说明符>）`。
 *
 * 注意该判据的 detail 是 `违规 0 处 · 0 个文件`（H1 硬闸项不计入 ratchet 计数），
 * 光看判据红行会误以为没问题，真正点名源文件的是这些 `H1 ... → <file>（...）` 行。
 */
const HARD_EVIDENCE =
  /^\s*(?<code>H[12])\s+(?<rule>.+?)\s*→\s*(?<file>[\w./\\-]+\.(?:ts|tsx|mjs|cjs|js|jsx))\s*（(?<specs>.+?)）$/u;

/**
 * 断链 import 的证据行：`· <文件>:<行> → "<说明符>"`（`check-unreachable-imports.cjs`）。
 * 与 `GATE_SUMMARY` 的 `· <文件> <CODE>: <消息>` 不同：这里没有错误码，是行号 + 引号说明符。
 */
const BROKEN_IMPORT =
  /^\s*·\s*(?<file>[\w./\\-]+\.(?:ts|tsx|mjs|cjs|js|jsx)):(?<line>\d+)\s*→\s*"(?<spec>[^"]+)"$/u;

/** 阶段级红行：`##[error]<格名> 红（退出码 N）：<原因>`（ci-step-verdict 的 GA 注解）。 */
const STAGE_RED = /^(?<name>.+?)\s+红（退出码\s*(?<code>\d+)）[：:]\s*(?<reason>.+)$/u;

/** 判据诊断行：`  <文件>:<行>:<列>  <规则码>  <消息>`（check-oxlint-zero-rules.mjs 回潮明细）。 */
const OXLINT_ZERO_HIT =
  /^\s*(?<file>[\w./\\-]+\.(?:ts|tsx|mjs|cjs|js|jsx|json)):(?<line>\d+):(?<col>\d+)\s{2,}(?<code>[^\s]+)\s+(?<msg>.+)$/u;

/** 通用带文件行号的判据证据行：`  - <文件>:<行> <说明>` / `  ✗ <文件>:<行> ｜…` / `  · [P2] <文件>:<行> — …` / `  · <commit> <文件>:<行> <规则>`。 */
const GATE_FILE_LINE = new RegExp(
  String.raw`^\s*(?:[-·✗]\s+)?(?:\d+\s*行\s+)?(?:\[[^\]]+\]\s+)?(?:[0-9a-f]{7,}\s+)?(?<file>${FILE_TOKEN}):(?<line>\d+)(?::(?<col>\d+))?(?:[：:]\s*|\s+|(?=[^\d\s:]))(?<msg>.+)$`,
  "u",
);

/** 带文件但无行号的判据证据行：`  · <文件>（3 处）` / `  · 3 处  <文件>` / `  · <文件>: 3 处`（R5 棘轮读数那一形不算：括注写「基线 … 本次 …」）。 */
const GATE_FILE_COUNT = new RegExp(
  String.raw`^\s*[-·✗]\s+(?:(?<count>\d+)\s*处\s+(?<file>${FILE_TOKEN})|(?<file2>${FILE_TOKEN})(?:（(?!基线 \d+ 行 > 推荐 \d+，本次 )(?<places>[^）]+)）|:\s*(?<detail>\d+\s*处)))\s*$`,
  "u",
);

/** gateFail 展出的裸文件路径与孪生对另一侧：`    src/foo.ts` / `    ⇄ src/bar.ts`。 */
const GATE_FILE_BARE = new RegExp(String.raw`^\s{4}(?:⇄\s+)?(?<file>${FILE_TOKEN})\s*$`, "u");

/** 同类判据证据行在摘要里最多列几条（其余折叠成一条「另有 N 条」，避免 45 条 H1 挤满上限）。 */
const EVIDENCE_PER_KIND = 3;

/** 判据没判整行：`[skip] <名字>（这一条没判：<原因>）`。 */
const GATE_SKIP_LINE = /^\[skip\]\s*(?<name>.+?)（(?<why>.+)）$/u;

/** 判据没跑起来整行：`[没跑起来] <原因>`（执行器没起来，不是「判过」也不是「判红」）。 */
const GATE_NOT_RUN_LINE = /^\[没跑起来\]\s*(?<why>.+)$/u;

/** vitest 失败行：`FAIL   node  <文件> > <套件> > <用例>`（环境标签可省）。 */
const TEST_FAIL =
  /\bFAIL\s+(?:[A-Za-z0-9_-]+\s+)*(?<file>[\w./\\-]+\.test\.tsx?)(?:\s*>\s*(?<test>.+))?$/u;

/** vitest 错误原因行：`AssertionError: ...` / `TypeError: ...` / `Error: ...`。 */
const TEST_REASON = /^(?:[A-Za-z]+Error|Error):\s*(?<reason>.+)$/u;

/** vitest 堆栈首帧：`❯ [函数名 ]<文件>:<行>:<列>`。 */
const TEST_FRAME = /^\s*❯\s+(?:[^\s]+\s+)*(?<file>[\w./\\-]+):(?<line>\d+):(?<col>\d+)\s*$/u;

/** vitest 失败块的分隔线（`⎯⎯⎯ Failed Tests …` / `⎯⎯⎯[1/1]⎯`）。 */
const TEST_BLOCK_END = /⎯/u;

/**
 * 从一行里剥掉 ANSI 与时间戳。
 *
 * @param {string} raw 原始日志行
 * @returns {string} 干净行
 */
function cleanLine(raw) {
  return raw.replaceAll(ANSI, "").replace(TS, "").trimEnd();
}

/**
 * 把一行压到可读长度。
 *
 * @param {string} line 干净行
 * @returns {string} 压短后的行
 */
function trimLine(line) {
  return line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
}

/**
 * 命名捕获组转字符串（TS 的 `RegExpExecArray.groups` 值类型是 `string | undefined`，
 * 命中即存在；这里统一收成 `string`，避免每处重复 `??` 触发 no-unnecessary-condition）。
 *
 * @param {Record<string, string | undefined>} groups 正则 groups
 * @param {string} key 键名
 * @returns {string} 值
 */
function gv(groups, key) {
  return String(groups[key] ?? "");
}

/**
 * 编译器诊断的归一字段（两组行列只可能命中一组）。
 *
 * @param {Record<string, string | undefined>} g 正则 groups
 * @returns {{file:string, line:string, col:string, code:string, msg:string}} 归一诊断
 */
function diagFields(g) {
  return {
    code: gv(g, "code"),
    col: gv(g, "col") || gv(g, "col2"),
    file: gv(g, "file"),
    line: gv(g, "line") || gv(g, "line2"),
    msg: gv(g, "msg"),
  };
}

/**
 * 从一行里抽一条失败点（识别不了回 null）。
 *
 * @param {string} raw 原始日志行
 * @returns {{file:string, line:string, col:string, code:string, text:string, kind:string} | null}
 */
function parsePoint(raw) {
  const line = cleanLine(raw);
  if (line === "" || NOISE.some((re) => re.test(line))) {
    return null;
  }
  if (line.includes("##[error]")) {
    const body = line.split("##[error]").slice(1).join("##[error]").trim();
    if (NOISE.some((re) => re.test(body))) {
      return null;
    }
    const stage = STAGE_RED.exec(body);
    if (stage?.groups) {
      return {
        code: "",
        col: "",
        file: "",
        kind: "gate-red",
        line: "",
        text: trimLine(
          `判据红：${gv(stage.groups, "name").trim()}（退出码 ${gv(stage.groups, "code")}）· ${gv(stage.groups, "reason").trim()}`,
        ),
      };
    }
    const diag = DIAG.exec(body);
    if (diag?.groups) {
      const f = diagFields(diag.groups);
      return {
        ...f,
        kind: "error",
        text: `${f.file}(${f.line},${f.col}): error ${f.code}: ${f.msg}`,
      };
    }
    return { code: "", col: "", file: "", kind: "error", line: "", text: body };
  }
  const warn = WARN_ANNOTATION.exec(line);
  if (warn?.groups) {
    const g = warn.groups;
    const f = { code: "", col: gv(g, "col"), file: gv(g, "file"), line: gv(g, "line") };
    return {
      ...f,
      kind: "warning",
      text: trimLine(`${f.file}(${f.line},${f.col}): warning: ${gv(g, "msg")}`),
    };
  }
  const diag = DIAG.exec(line);
  if (diag?.groups) {
    return { ...diagFields(diag.groups), kind: "diagnostic", text: trimLine(line) };
  }
  const hard = HARD_EVIDENCE.exec(line);
  if (hard?.groups) {
    return {
      code: gv(hard.groups, "code"),
      col: "",
      file: "",
      kind: "gate-evidence",
      line: "",
      text: trimLine(line.trim()),
    };
  }
  const broken = BROKEN_IMPORT.exec(line);
  if (broken?.groups) {
    return {
      code: "断链",
      col: "",
      file: "",
      kind: "gate-evidence",
      line: "",
      text: `${trimLine(line.trim().replace(/^\s*·\s*/u, ""))}（断链 import）`,
    };
  }
  const zeroHit = OXLINT_ZERO_HIT.exec(line);
  if (zeroHit?.groups) {
    const g = zeroHit.groups;
    return {
      code: gv(g, "code"),
      col: gv(g, "col"),
      file: gv(g, "file"),
      kind: "gate-evidence",
      line: gv(g, "line"),
      text: trimLine(`${gv(g, "code")} ${gv(g, "msg")}`),
    };
  }
  const fileLine = GATE_FILE_LINE.exec(line);
  if (fileLine?.groups) {
    const g = fileLine.groups;
    return {
      code: "",
      col: gv(g, "col"),
      file: gv(g, "file"),
      kind: "gate-evidence",
      line: gv(g, "line"),
      text: trimLine(gv(g, "msg")),
    };
  }
  const fileCount = GATE_FILE_COUNT.exec(line);
  if (fileCount?.groups) {
    const g = fileCount.groups;
    const count = gv(g, "count");
    return {
      code: "",
      col: "",
      file: gv(g, "file") || gv(g, "file2"),
      kind: "gate-evidence",
      line: "",
      text: count === "" ? gv(g, "places") || gv(g, "detail") || "命中" : `${count} 处`,
    };
  }
  const fileBare = GATE_FILE_BARE.exec(line);
  if (fileBare?.groups) {
    return {
      code: "",
      col: "",
      file: gv(fileBare.groups, "file"),
      kind: "gate-evidence",
      line: "",
      text: "命中",
    };
  }
  const summary = GATE_SUMMARY.exec(line);
  if (summary?.groups) {
    const g = summary.groups;
    return {
      code: gv(g, "code"),
      col: "",
      file: gv(g, "file"),
      kind: "gate",
      line: "",
      text: trimLine(line.replace(/^\s*·\s*/u, "")),
    };
  }
  const red = GATE_RED_LINE.exec(line);
  if (red?.groups) {
    return {
      code: "",
      col: "",
      file: "",
      kind: "gate-red",
      line: "",
      text: trimLine(`判据红：${gv(red.groups, "name").trim()}（${gv(red.groups, "detail")}）`),
    };
  }
  const rule = RULE_EVIDENCE.exec(line);
  if (rule?.groups) {
    return {
      code: gv(rule.groups, "code"),
      col: "",
      file: "",
      kind: "gate-evidence",
      line: "",
      text: trimLine(line.trim()),
    };
  }
  const skip = GATE_SKIP_LINE.exec(line);
  if (skip?.groups) {
    const why = gv(skip.groups, "why").replace(/^这一条没判：/u, "");
    return {
      code: "",
      col: "",
      file: "",
      kind: "gate-skip",
      line: "",
      text: trimLine(`判据没判：${gv(skip.groups, "name").trim()} · ${why}`),
    };
  }
  const notRun = GATE_NOT_RUN_LINE.exec(line);
  if (notRun?.groups) {
    return {
      code: "",
      col: "",
      file: "",
      kind: "gate-skip",
      line: "",
      text: trimLine(`判据没跑起来：${gv(notRun.groups, "why")}`),
    };
  }
  const test = TEST_FAIL.exec(line);
  if (test?.groups) {
    const name = gv(test.groups, "test").trim();
    return {
      code: "",
      col: "",
      file: gv(test.groups, "file"),
      kind: "test",
      line: "",
      text: trimLine(name === "" ? "（未命名用例）" : name),
    };
  }
  return null;
}

/**
 * 一行是不是「失败证据 / 判据红 / 没判」——供 `--diagnose`、每日立案关键行与
 * GA Job Summary 共用，与 `extractFailureDigest` 同一份形状表（一份实现，§12.18）。
 *
 * @param {string} raw 原始日志行
 * @returns {boolean}
 */
export function isFailureEvidenceLine(raw) {
  const point = parsePoint(raw);
  return point !== null && !NOISE.some((re) => re.test(point.text));
}

/**
 * 从 GA 日志正文抽失败点（按出现顺序去重，抓不到已知形状时回空表）。
 *
 * @param {string} text 已脱敏的 GA 日志正文
 * @returns {{items: Array<{file:string, line:string, col:string, code:string, text:string, kind:string}>, redGates: string[], total: number}}
 *   `items` 是去重后的失败点（封顶 {@link DIGEST_MAX_ITEMS}）；`redGates` 是 `[红]` 判据名与阶段级红格名；
 *   `total` 是去重前的命中总数，供「还有 N 条」读数。
 */
export function extractFailureDigest(text) {
  /** @type {Array<{file:string, line:string, col:string, code:string, text:string, kind:string}>} */
  const points = [];
  /** @type {{file:string, line:string, col:string, code:string, text:string, kind:string} | null} */
  let pendingTest = null;
  /** @type {string[]} */
  const redGates = [];
  const lines = String(text).split("\n");
  for (const raw of lines) {
    const line = cleanLine(raw);
    const gate = GATE_RED.exec(line);
    const gateName = gate?.groups ? gv(gate.groups, "name").trim() : "";
    if (gateName !== "" && !redGates.includes(gateName)) {
      redGates.push(gateName);
    }
    const errorBody = line.includes("##[error]")
      ? line.split("##[error]").slice(1).join("##[error]").trim()
      : "";
    const stageRed =
      errorBody !== "" && !NOISE.some((re) => re.test(errorBody))
        ? STAGE_RED.exec(errorBody)
        : null;
    const stageName = stageRed?.groups ? gv(stageRed.groups, "name").trim() : "";
    if (stageName !== "" && !redGates.includes(stageName)) {
      redGates.push(stageName);
    }
    const point = parsePoint(raw);
    if (point && !NOISE.some((re) => re.test(point.text))) {
      points.push(point);
      pendingTest = point.kind === "test" ? point : null;
      continue;
    }
    if (pendingTest === null) {
      continue;
    }
    if (TEST_BLOCK_END.test(line)) {
      pendingTest = null;
      continue;
    }
    const reason = TEST_REASON.exec(line);
    if (reason?.groups) {
      pendingTest.text = trimLine(`${pendingTest.text} → ${line.trim()}`);
      continue;
    }
    const frame = TEST_FRAME.exec(line);
    if (frame?.groups) {
      pendingTest.file = gv(frame.groups, "file");
      pendingTest.line = gv(frame.groups, "line");
      pendingTest.col = gv(frame.groups, "col");
    }
  }
  const items = [];
  const seen = new Set();
  /** @type {Map<string, number>} 同类判据证据已收条数（单一判据不刷屏，免得挤掉别的失败点）。 */
  const evidenceSeen = new Map();
  for (const point of points) {
    const key = `${point.file}|${point.line}|${point.col}|${point.code}|${point.text}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (point.kind === "gate-evidence" && point.code !== "") {
      const n = (evidenceSeen.get(point.code) ?? 0) + 1;
      evidenceSeen.set(point.code, n);
      if (n > EVIDENCE_PER_KIND) {
        /* 超出同类上限的折叠进 total - items.length，由「另有 N 条」统一读数。 */
        continue;
      }
    }
    if (items.length < DIGEST_MAX_ITEMS) {
      items.push(point);
    }
  }
  return { items, redGates, total: points.length };
}

/**
 * 把失败点排成简洁列表（一条一行，带文件/行号/错误码）。
 *
 * @param {ReturnType<typeof extractFailureDigest>} digest 摘要
 * @returns {string[]} 可直接打印的行（没有失败点时是空表）
 */
export function renderFailureDigestLines(digest) {
  const out = [];
  for (const item of digest.items) {
    const loc = item.file
      ? `${item.file}${item.line === "" ? "" : `(${item.line}${item.col === "" ? "" : `,${item.col}`})`}`
      : "";
    /* 编译器诊断行本身已带 `文件(行,列)`，前面不再重复贴一遍。 */
    const body =
      loc !== "" && item.text.startsWith(loc)
        ? item.text.slice(loc.length).replace(/^\s*[:→\s]+/u, "")
        : item.text;
    out.push(`- ${loc === "" ? "" : `${loc} → `}${body}`);
  }
  const extra = digest.total - digest.items.length;
  if (extra > 0) {
    out.push(`- …另有 ${String(extra)} 条，完整日志见附件`);
  }
  return out;
}

/**
 * 渲染 relay 评论正文里的「红在哪」摘要块 —— 就是 `pnpm ship --gh-logs --brief` 那份
 * 失败点清单（同一份抽取、同一条一条的行），标题带条数读数，读者一眼分得出
 * 「有一条失败」与「没有可识别的失败行」。
 *
 * @param {ReturnType<typeof extractFailureDigest>} digest 摘要
 * @returns {string} 摘要块；没有失败点时回空串（由调用方决定怎么念这一格）
 */
export function renderCommentDigest(digest) {
  const lines = renderFailureDigestLines(digest);
  if (lines.length === 0) {
    return "";
  }
  return [`**红在哪**（失败点 ${String(digest.total)} 条，与 \`--brief\` 同源）：`, ...lines].join(
    "\n",
  );
}
