import { pipelineRunnerShapes } from "../../scripts/ci/ci-container-plan.mjs";
import { lockAnchorDefinitions, pipelineLockAssignments } from "./no-platform-ci-fixtures-5";

/**
 * 取某格 `env:` 下的**赋值行**（丢注释与空行），给镜像判据当第二条腿：`浏览器安装` 的下载根与连接超时在 env 里，不在 script 里。
 * 只比 script 时改动一侧是逐字通过，而可见形态是「第二天 02:00 红」，离最后一次被读已隔一整晚。
 * 只收 `KEY: value`（`-` 列表项与更深结构不算）；`env:` 缺席回空数组 = 两格都不许有 env。
 */
export function stageEnvAssignments(text: string, name: string): Array<string> {
  const block = stageBlock(text, name);
  if (block === null || block === "") {
    return [];
  }
  const lines = block.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*env:\s*$/.test(l));
  if (at === -1) {
    return [];
  }
  const out: Array<string> = [];
  for (const line of lines.slice(at + 1)) {
    if (/^\s*(?:script|timeout|ifModify|name|retries|jobs|runs_on|image):/.test(line)) {
      break;
    }
    const t = line.trim();
    if (t === "" || t.startsWith("#") || t.startsWith("-")) {
      continue;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*\s*:/.test(t)) {
      continue;
    }
    out.push(t);
  }
  return out;
}

/**
 * 取某一格的 `script` 原文（去掉行首缩进与尾部空白）。
 * 多行块取整块 —— 只取第一行会让「第一行相同、第二行不同」这种最坏漂移读成相同。
 */
export function stageScriptLine(text: string, name: string): string {
  const block = stageBlock(text, name);
  if (block === null || block === "") {
    return "";
  }
  const lines = block.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*script:/.test(l));
  if (at === -1) {
    return "";
  }
  const first = lines[at]?.replace(/^\s*script:[ \t]*/, "") ?? "";
  if (first && !/^[|>][-+]?\s*$/.test(first)) {
    return first.trim();
  }
  const body: Array<string> = [];
  for (const line of lines.slice(at + 1)) {
    if (/^\s*(?:timeout|env|ifModify|name|retries):/.test(line)) {
      break;
    }
    if (line.trim() === "") {
      continue;
    }
    body.push(line.replace(/^\s+/, "").trimEnd());
  }
  return body.join("\n");
}

/**
 * `.cnb.yml` 的**定时任务事件键**（`"crontab: 0 3 * * *"`）原文清单：它是**带引号的字符串键**且必须含完整五段 cron，写成 `crontab:` 映射 / `schedule:` / 段数不对时平台不报错、只是永不触发。
 * 同时带出**分支键**：定时任务不支持 glob、必须挂明确单一分支（父键 `master:` 才成立，挂 `**` / `$` 下是配置错误）。
 * @param text 原文 @returns 顶层分支键 + 事件键 + cron 表达式
 */
export function crontabEvents(
  text: string,
): Array<{ branch: string; cron: string; event: string }> {
  const out: Array<{ branch: string; cron: string; event: string }> = [];
  let branch = "";
  for (const line of text.split("\n")) {
    /* 顶层分支键：顶格、以 `:` 结尾（`master:` / `"dev/*":` / `$:`）。 */
    const top = /^(?<branchKey>[^\s#][^:]*):\s*$/.exec(line);
    const topKey = top?.groups?.["branchKey"];
    if (topKey !== undefined && !topKey.includes(":")) {
      branch = topKey.replaceAll(/^["']|["']$/g, "").trim();
      continue;
    }
    /* 事件键：两格缩进、带引号。**只有**引号形态能被平台当成 crontab 事件 ——
     * 裸的 `crontab:` 是映射键，不是事件名。 */
    const ev = /^ {2}"(?<event>crontab: [^"]*)":\s*$/.exec(line);
    const eventKey = ev?.groups?.["event"];
    if (eventKey === undefined) {
      continue;
    }
    out.push({
      branch,
      event: eventKey,
      cron: eventKey.slice("crontab:".length).trim(),
    });
  }
  return out;
}

/**
 * push 档（`master 合并复核`）清单（`COMFYAPP_CI_PUSH_GATES`，顺序即执行序）：判的是**合并后的树**，既非单次改动（PR 档）也非 master 全量健康（每日档）。
 * 镜像出口（原 `GitHub master 镜像` 格）已挪成 `push` 事件下另一条平台池流水线，不占这份清单（ISSUE ＃3426）。
 * 与 PR 清单同一份解析：声明 ⇄ `pipelineStageNames(text, "master 合并复核")` 双向核对，只读一份时另一份漂了没人红。
 * （每日档那份解析随 `COMFYAPP_CI_DAILY_GATES` 键一并退役：＃3504 起每日执行面在 GA
 * daily.yml，判据直接解析 step 名 —— 见 `gaDailySteps()` 与 `DAILY_GATE_EXECUTORS`。）
 */
export function registeredPushGateOrder(text: string): Array<string> {
  const m =
    /^[ \t]*COMFYAPP_CI_PUSH_GATES:[ \t]*>?-?[ \t]*\r?\n(?<body>(?:[ \t]+(?!#)\S[^\n]*\r?\n)+)/m.exec(
      text,
    );
  const body = m?.groups?.["body"];
  if (body === undefined) {
    return [];
  }
  return body
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
}

/**
 * 一个 stage 名在 `.gates` 里是否**以注释形态**留着：停用≠删除，恢复动作是「取消注释」，所以必须 grep 得回 `- name: <stage>` 那一行。
 * 少了这条，「等测试流程好了再加回来」就只剩一句注释。@param text 原文 @param name stage 名
 */
export function stageKeptAsComment(text: string, name: string): boolean {
  const escaped = name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`^[ \t]*#+[ \t]*-[ \t]+name:[ \t]*${escaped}[ \t]*$`, "m").test(text);
}

/**
 * **合并键解析**（`<<: *anchor`）下的逐条流水线 runner 读数。
 *
 * 这个名字过去指的是「从 `.common` 锚点里解出那一份 runner」，而锚点今天零引用
 * （`<<: *common` 非注释行 0 处）：解出来永远是模板自己，与任何一条流水线跑在哪一档
 * **没有因果** —— YAML 1.2 把 `<<` 移出核心，不认合并键的解析器会静默丢掉它，而这里
 * 连丢的对象都不存在。现在它只是转发到唯一那份解析器（`ci-container-plan.mjs`），
 * 保留这个名字与返回形状给既有消费方。
 */
export function resolveAnchoredRunner(
  text: string,
): Array<{ namespace?: string | null; tags?: Array<string>; verdict?: string }> {
  return pipelineRunnerShapes(text).map((row) => ({
    namespace: row.namespace,
    tags: row.tags,
    verdict: row.verdict,
  }));
}

/**
 * `.cnb.yml` 的 stage 级 `timeout` 预算（stage 名 → 原文写法）：每个 stage 默认能跑满 2 小时（平台 Job 上限），而自托管节点只有一台。
 * 实测（PR \u00231961）`ESLint 零警告` 与 `单元测试` 各挂到 8640s 才被掐断、只剩 `timeout of 8640000ms exceeded` ⇒ 漏掉预算，红法就从「20 分钟可读超时」退化成「两小时看不懂的超时」，且增删 stage 时最容易忘。
 * 只认 stage 列表项自己那层（到下一个同级项），env 不被误当预算；没写的 stage 不出现在结果里。
 */
/**
 * 摘出某个 stage 那一项的原文（从它的 `- name:` 到下一项 / 下一个更浅的键）。
 * 按**缩进收口**而不是正则一次匹配到底：stage 项里嵌着 `script: |`（含更深缩进的任意文本）与 `env:` 子映射，一次匹配容易多吃或少吃。
 * @param text 原文 @param name stage 名 @returns 那一项原文或 `null`
 */
export function stageBlock(text: string, name: string): string | null {
  const lines = text.split("\n");
  let start = -1;
  /** 命中那一项的列表项缩进 —— 收尾按它判（`push` 那条的 stage 在外层 `stages:` 下是
   *  8 空格、锚点那条直接挂在流水线下是 4 空格，两种都得收得住）。 */
  let itemIndent = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const item = /^(?<indent> *)-\s+name:\s*(?<name>\S.*?)\s*$/.exec(lines[i] ?? "");
    const itemName = item?.groups?.["name"];
    if (itemName === name) {
      start = i;
      itemIndent = (item?.groups?.["indent"] ?? "").length;
      break;
    }
  }
  if (start < 0) {
    return null;
  }
  const out: Array<string> = [lines[start] ?? ""];
  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    /* 下一个**同级或更浅**的列表项 / 更浅的键都算收尾（空行不算 —— 配置里正文之间有空行）。 */
    const nextItem = /^(?<indent> *)-\s/.exec(raw);
    if (nextItem && (nextItem.groups?.["indent"] ?? "").length <= itemIndent) {
      break;
    }
    const key = /^(?<indent> *)\S/.exec(raw);
    if (key && (key.groups?.["indent"] ?? "").length < itemIndent) {
      break;
    }
    out.push(raw);
  }
  return out.join("\n");
}

/**
 * 摘出**被注释掉的** stage 那一项的原文（`# - name: X` 起）：停用的恢复动作是取消注释，原文必须 grep 得回来。
 * `stageBlock()` 只认活的 `- name: X`，停用后回 `null` ⇒ 「停用期间那两个键还在不在」没有判据看得见；这里剥 `# ` 前缀后按同一套缩进口径收口，不造第二轮子。
 * @param text 原文 @param name stage 名 @returns 那一项原文或 `null`
 */
export function commentedStageBlock(text: string, name: string): string | null {
  const lines = text.split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const item = /^#\s+-\s+name:\s*(?<name>\S.*?)\s*$/.exec(lines[i] ?? "");
    const itemName = item?.groups?.["name"];
    if (itemName === name) {
      start = i;
      break;
    }
  }
  if (start < 0) {
    return null;
  }
  const strip = (l: string) => l.replace(/^#\s?/, "");
  const out: Array<string> = [strip(lines[start] ?? "")];
  for (let i = start + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    /* 收尾：下一个同级（注释态）stage 项，或**回到未注释的顶格键**（`master:` 那一层）。
     * ⚠️ 判据不能写成「`^\S` 就收尾」—— 注释块里的每一行都以 `#` 开头，那也是 `\S`，
     * 于是块内容会被切在第一行之后（`- name: X` 一行）。 */
    if (/^#\s+-\s+name:/.test(raw) || (/^\S/.test(raw) && !raw.startsWith("#"))) {
      break;
    }
    out.push(strip(raw));
  }
  return out.join("\n");
}

export function stageTimeouts(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = text.split("\n");
  let current: string | null = null;
  /** 当前 stage 项的缩进；`null` = 还没遇到 stage 项。 */
  let currentIndent: number | null = null;
  /** 当前子 Job 的缩进；`null` = 这一项没有 `jobs:`（键直接挂在 stage 上）。 */
  let jobIndent: number | null = null;
  for (const raw of lines) {
    if (raw.trim() === "") {
      continue;
    }
    const indent = raw.length - raw.trimStart().length;
    const body = raw.trim();
    // stage 列表项：`- name: X`（`stages:` 的直接子项，缩进按原文计 —— 不在正则里
    // 写死空格数：`^ {n}` 那一族在这台机的 V8 上会漏回溯，本仓已有多处记着）。
    if (body.startsWith("- name:")) {
      const name = body.slice("- name:".length).trim();
      if (currentIndent === null || indent <= currentIndent) {
        /* 新的 stage 项。 */
        current = name;
        currentIndent = indent;
        jobIndent = null;
      } else {
        /* 子 Job（`jobs:` 下）：预算的**唯一**有效位置是 Job 那一层 ——
         * Job 级 `image:` 的容器格里，`env` / `timeout` 跟着 `image` 一起下移，
         * stage 那一层只剩 `name` 与 `jobs:`（见 `.cnb.yml` 那两段的注释）。 */
        jobIndent = indent;
      }
      continue;
    }
    // 回到顶层键（`master:` 等）= 这一族结束了。
    if (indent === 0) {
      current = null;
      currentIndent = null;
      jobIndent = null;
      continue;
    }
    if (current === null || currentIndent === null) {
      continue;
    }
    const ownIndent = jobIndent ?? currentIndent;
    /* 这一项自己的键：比它自己那一层深一层（Job 项深一层；没有 `jobs:` 的项就是
     * stage 项深一层）。更深的是 `env:` 里的同名键，不算。 */
    if (indent !== ownIndent + 2 || !body.startsWith("timeout:")) {
      continue;
    }
    out.set(current, body.slice("timeout:".length).trim());
  }
  return out;
}

/**
 * **每一条**流水线的锁是否都声明了 `cancel-in-progress: true`：一台节点上多条全量流水线并行时，
 * 这个开关是唯一能把重复运行收成一条的，而它**漏掉时配置看起来与有它时一模一样**。
 *
 * 判法是**逐条**的（每条自己的 `lock: *xxx` 解到定义）—— 旧版读的是 `.common: &common` 那个
 * 锚点，而它今天零引用：照它判等于给一条没人继承的模板出绿。改成逐条之后，「没写锁的那一条」
 * 才第一次真的会被这条判据抓住。
 */
export function hasPipelineLockCancelInProgress(text: string): boolean {
  const defs = lockAnchorDefinitions(text);
  const rows = pipelineLockAssignments(text);
  if (rows.length === 0) {
    return false;
  }
  return rows.every(
    (row) => row.lockRef !== null && defs.get(row.lockRef)?.cancelInProgress === true,
  );
}
