/**
 * 台面上失败 step 窗口的字节预算：**不截断**（`Infinity`）。
 *
 * 12 KiB 的旧预算会把失败窗口中段吞进省略区（PR 现场：heavy-gates 154 行 / 21188 字节，
 * 省略中间 67 行，断链 import 的 `· <文件>:<行> → "<spec>"` 证据行正好在被省略那段）。
 * 本地台面没有 CNB stage 的 102400 字节硬上限，完整输出才发现得了真凶。
 * `shipFailureWindow` 仍保留按 `maxBytes` 截断的能力，供显式给预算的调用方使用。
 */
export const SHIP_WINDOW_MAX_BYTES = Number.POSITIVE_INFINITY;

/** 窗口截断时保留的首 / 尾行数（尾部为主 —— 失败 step 的真因通常就在尾部）。 */
export const SHIP_WINDOW_HEAD_LINES = 20;

export const SHIP_WINDOW_TAIL_LINES = 120;

/** 裸数字多长才当 run id 认：本仓 PR 号是 4 位数，GA run id 至少 10 位数，6 位起足够分开。 */
export const GH_RUN_ID_MIN = 100_000;

/** 判「内容判据」的强词：这些名字失败，说明本轮改动要过的那一格没过去。 */
export const CONTENT_NAME = [
  /typecheck/i,
  /lint/i,
  /oxlint/i,
  /eslint/i,
  /test/i,
  /vitest/i,
  /check/i,
  /verify/i,
  /build/i,
  /gate/i,
  /render/i,
  /doc/i,
  /格式/u,
  /类型/u,
  /用例/u,
  /判据/u,
  /构建/u,
  /文档/u,
  /自检/u,
  /静态/u,
];

/** 判「环境侧」的强词：这些名字失败，通常是准备步骤 / 运行时没到位，判据还没跑到。 */
export const ENV_NAME = [
  /checkout/i,
  /set up/i,
  /setup/i,
  /install/i,
  /cache/i,
  /runner/i,
  /docker/i,
  /network/i,
  /dependency/i,
  /缓存/u,
  /网络/u,
  /依赖/u,
  /准备/u,
  /检出/u,
  /安装/u,
];

/**
 * 认 `--gh-logs` 的输入：run id / PR 号（可带 `run:` / `pr:` / `sha:` 前缀或 GitHub URL）。
 *
 * `sha:<sha>` 是相关记录加的**第四种目标**：问的是「这一笔提交在 GA 上跑过没有、
 * 红的哪一格」，而不是「这张 PR 最近一次搬过什么」。`pr:` 形态本地会自动补上 PR HEAD
 * 当目标 sha；显式给 `sha:` 时以它为准（想核上一笔 / 某笔特定提交时用）。
 *
 * @param {unknown} raw 命令行上那一个 token
 * @returns {{kind: "run", id: number} | {kind: "pr", number: number} | {kind: "sha", sha: string} | {kind: null, bad: string}} 目标
 *   `sha` 形态只有在**认得出**一笔提交时才成立；认不出的串走 `bad`，不猜。
 */
export function parseGhLogsTarget(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") {
    return { bad: "(缺 run id / PR 号 / sha)", kind: null };
  }
  const shaPrefix = /^sha:\s*(?<sha>[0-9a-f]{7,40})$/iu.exec(text);
  if (shaPrefix) {
    return { kind: "sha", sha: (shaPrefix.groups?.["sha"] ?? "").toLowerCase() };
  }
  if (/^sha:/iu.test(text)) {
    return { bad: text, kind: null };
  }
  const runPrefix = /^run:\s*#?(?<id>\d+)$/iu.exec(text);
  if (runPrefix) {
    return { id: Number(runPrefix.groups?.["id"]), kind: "run" };
  }
  const prPrefix = /^pr:\s*#?(?<id>\d+)$/iu.exec(text);
  if (prPrefix) {
    return { kind: "pr", number: Number(prPrefix.groups?.["id"]) };
  }
  const runUrl = /\/actions\/runs\/(?<id>\d+)(?:\/|\b)/u.exec(text);
  if (runUrl) {
    return { id: Number(runUrl.groups?.["id"]), kind: "run" };
  }
  const prUrl = /\/pull\/(?<id>\d+)(?:\/|\b)/u.exec(text);
  if (prUrl) {
    return { kind: "pr", number: Number(prUrl.groups?.["id"]) };
  }
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    if (n >= GH_RUN_ID_MIN) {
      return { id: n, kind: "run" };
    }
    if (n >= 2) {
      return { kind: "pr", number: n };
    }
  }
  return { bad: text, kind: null };
}

/**
 * 把一段失败窗口压进台面预算：**尾部为主**，并给出 head/tail 标记与准确省略行数。
 *
 * 与 CI 那一份的 `capStageWindow` 不同：这里不猜「读者想要哪一半」，而是明确告诉
 * 读者「原文多少行、这里示 head 多少 + tail 多少、省略了多少」。单行超长时压这一行
 * 本身（不改变行数口径）。
 *
 * @param {string[]} lines 失败窗口原文
 * @param {number} [maxBytes] 台面预算
 * @returns {{head: string[], tail: string[], headLines: number, tailLines: number, omittedLines: number, shownLines: number, totalLines: number, totalBytes: number, maxBytes: number, truncated: boolean, longLineTrimmed: boolean}} 可打印窗口
 */
export function shipFailureWindow(lines, maxBytes = SHIP_WINDOW_MAX_BYTES) {
  const all = Array.isArray(lines) ? lines : [];
  const totalLines = all.length;
  const totalBytes = Buffer.byteLength(all.join("\n"), "utf8");
  if (totalBytes <= maxBytes) {
    return {
      head: [...all],
      headLines: totalLines,
      longLineTrimmed: false,
      maxBytes,
      omittedLines: 0,
      shownLines: totalLines,
      tail: [],
      tailLines: 0,
      totalBytes,
      totalLines,
      truncated: false,
    };
  }
  let head = all.slice(0, SHIP_WINDOW_HEAD_LINES);
  let tail = all.slice(-SHIP_WINDOW_TAIL_LINES);
  let omittedLines = totalLines - head.length - tail.length;
  let longLineTrimmed = false;
  /** @returns {number} 当前可打印正文的字节数 */
  const bytesOf = () => Buffer.byteLength([...head, ...tail].join("\n"), "utf8");
  /* 先让头部让位（尾部才是真因），不够再让尾部；两组都空时压最后一行。 */
  while (bytesOf() > maxBytes && head.length > 0) {
    head = head.slice(0, -1);
    omittedLines += 1;
  }
  while (bytesOf() > maxBytes && tail.length > 1) {
    tail = tail.slice(1);
    omittedLines += 1;
  }
  if (bytesOf() > maxBytes && tail.length === 1) {
    let last = String(tail[0] ?? "");
    while (last.length > 0 && Buffer.byteLength([...head, last].join("\n"), "utf8") > maxBytes) {
      last = last.slice(0, Math.max(0, last.length - 400));
    }
    tail = [`${last}…（本行已截短）`];
    longLineTrimmed = true;
  }
  return {
    head,
    headLines: head.length,
    longLineTrimmed,
    maxBytes,
    omittedLines,
    shownLines: head.length + tail.length,
    tail,
    tailLines: tail.length,
    totalBytes,
    totalLines,
    truncated: true,
  };
}

/**
 * 一个失败名字属于哪一侧（step 名优先，其次 job 名）。
 *
 * @param {string} name 失败 step / job 名
 * @returns {"content" | "environment" | "unknown"} 侧别
 */
export function classifyFailureName(name) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const text = String(name ?? "");
  /* 准备步骤先判：`Checkout` 也含 `check`，若先跑判据词会被误归为内容判据。 */
  if (ENV_NAME.some((re) => re.test(text))) {
    return "environment";
  }
  if (CONTENT_NAME.some((re) => re.test(text))) {
    return "content";
  }
  return "unknown";
}
