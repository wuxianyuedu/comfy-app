const fs = require("node:fs");
const path = require("node:path");
const { runGateStep } = require("../launcher-core/shell.mjs");
const { scriptArgs } = require("../lib/cli.mjs");
const repoContext = require("../lib/repo-context.cjs");

/**
 * 判决面的根 = 被测的那棵树。默认是本仓库；用例可以把它指向一棵**临时夹具仓库**
 * （`COMFY_SCRIPTS_TYPECHECK_ROOT`，口径与 `render-doc-placeholders.cjs` 的
 * `DOC_RENDER_ROOT` 同一条，相关记录：**判据的用例不写真仓库**）。
 *
 * ⚠️ 只有「被测的那棵树」跟着换，**工具本体不换**：`typescript` 与它的 `lib/tsc.js`
 * 一律从这份脚本自己的仓库里取（下一行那两份路径），否则临时目录旁边没有
 * `node_modules`，测出来的会是「tsc 没装」而不是判据的结论。
 */
const REPO = path.resolve(__dirname, "../..");

const ROOT = process.env["COMFY_SCRIPTS_TYPECHECK_ROOT"]
  ? path.resolve(process.env["COMFY_SCRIPTS_TYPECHECK_ROOT"])
  : REPO;

const CONFIG_REL = "tsconfig.scripts.json";

/* 基线落点跟着 ROOT 走：夹具那一档必须能自己写一份基线，才测得出「上涨被拒」这一支。
 * 真仓库里 `ROOT === REPO`，这一句取到的正是 `scripts/gates/.scripts-typecheck-baseline.json`。 */
const BASELINE = path.join(ROOT, "scripts", "gates", ".scripts-typecheck-baseline.json");

const TSC_ENTRY = path.join(REPO, "node_modules", "typescript", "lib", "tsc.js");

const RULE_VERSION = 1;

const TAG = "[scripts-typecheck]";

const ARGS = new Set(scriptArgs());

/* ── 判决面：两套独立枚举 ─────────────────────────────────────────── */

/**
 * 用 typescript 自己的 glob 引擎展开配置（`include` + 继承来的 `exclude`），
 * 得到「这份配置声称要判哪些 `.mjs`」。**不在这里抄第二份 exclude 名单** ——
 * 抄一份就会与配置分叉，而分叉的表現正是「判据以为自己在判全量」。
 *
 * @param {typeof import("typescript")} ts
 * @returns {{ok: true, mjs: string[], excludes: string[]} | {ok: false, reason: string}}
 */
/**
 * 相对基线「长出来」的格子（同一规则版本下逐文件逐码比）。
 *
 * @param {{files: Record<string, Record<string, number>>}} cur
 * @param {{files?: Record<string, Record<string, number>>}} baseline
 * @returns {string[]} 形如「    · scripts/x.mjs TS6133: 基线 0 → 当前 2」的行
 */
function grewEntries(cur, baseline) {
  const grows = [];
  for (const [rel, codes] of Object.entries(cur.files)) {
    for (const [code, n] of Object.entries(codes)) {
      const base = baseline.files?.[rel]?.[code] ?? 0;
      if (n > base) {
        grows.push(`    · ${rel} ${code}: 基线 ${base} → 当前 ${n}`);
      }
    }
  }
  return grows;
}

/** @param {typeof import("typescript")} ts */
function configFace(ts) {
  const read = ts.readConfigFile(path.join(ROOT, CONFIG_REL), ts.sys.readFile);
  if (read.error) {
    return {
      ok: false,
      reason: `读不到 ${CONFIG_REL}：${ts.flattenDiagnosticMessageText(read.error.messageText, " ")}`,
    };
  }
  const parsed = ts.parseJsonConfigFileContent(
    read.config,
    ts.sys,
    ROOT,
    undefined,
    path.join(ROOT, CONFIG_REL),
  );
  const mjs = parsed.fileNames
    .filter((/** @type {string} */ f) => f.endsWith(".mjs"))
    .map((/** @type {string} */ f) => path.relative(ROOT, f).replaceAll("\\", "/"))
    .sort();
  if (!mjs.length) {
    return {
      ok: false,
      reason: `${CONFIG_REL} 展开出来**一份 .mjs 都没有** —— 那是「include 空了」，不是「没有错误」`,
    };
  }
  return {
    ok: true,
    mjs,
    /* 原始 exclude（`readConfigFile` 已经把 JSONC 的注释剥掉了）。它只用来回答
     * 「盘上这一份没进面，是刻意排除的还是漏了」—— 抄的是配置自己那份，不另立名单。 */
    excludes: (read.config?.exclude ?? []).map((/** @type {unknown} */ e) => String(e)),
  };
}

/**
 * 这份检出里**入库的** `.mjs` 清单；取不到时返回 `null`（=「没筛」，不是「都不算」）。
 *
 * 为什么需要它（相关记录）：`configFace()` 走的是 TS 的 glob 引擎，它看的是
 * 「这台机器的这个目录此刻有什么」，于是任何落在非点目录、非 exclude 里的构建产物
 * 都会进面 —— 平台那一跑实测就比入库清单多 1 份，而红只给「212 vs 210」两个数
 * （「差一份」有两种相反的修法：新加入库脚本没记账 vs 磁盘上多了一份没入库的产物）。
 * 账本记的是**这份提交**里有多少脚本，所以比对口径也该按这份算。
 *
 * 三条形状：
 *   · `git ls-files` 用 args 数组直起（不开 shell —— `shell:true` 既触发 DEP0190
 *     也不转义参数，见相关记录那条判据守的东西）；
 *   · **只在这棵树的 git 顶层就是它时才筛**：用例会把 ROOT 指到临时夹具目录，
 *     而夹具可能恰好落在某个仓库里 —— 那时 `ls-files` 返回的是**别人那份**的清单，
 *     拿它筛会把整面筛空（表现是「判决面 0 份」，比不筛坏得多）。顶层对不上就返回 `null`；
 *   · 取不到（没装 git / 不是仓库 / 超时）一律 `null` —— 「取不到」不等于「没有」。
 *
 * @param {string} root 被测的那棵树
 * @returns {Set<string> | null} 相对路径（正斜杠）集合；取不到时 `null`
 */
function trackedMjs(root) {
  const r = trackedMjsDetailed(root);
  return r.kind === "ok" ? r.files : null;
}

/**
 * `trackedMjs()` 的带原因版（相关记录）——「筛不了」必须分成两种原因，
 * 不许把 `git rev-parse` 与 `git ls-files` 的失败都归成同一个 `null`：
 *
 * - `"ok"`          —— 真拿到 git 清单；
 * - `"not-git-top"` —— 这棵树不是它自己的 git 顶层（或压根不是 git 仓库）：夹具/子目录
 *   形态，面 = 磁盘展开原值，由那句「没按入库清单筛」明写，不算故障；
 * - `"error"`       —— git 命令本身失败（起不来 / 非零退出，例如索引损坏）：**真故障**。
 *   静默折成「面 = 磁盘展开」就会把「230 vs 229」的红说成没来历 —— 由 `main()` 退 2
 *   （没结论）并念出 stderr 首行，与本文件头「判据自己不许静默降级」同款。
 *
 * @param {string} root 被测的那棵树
 * @returns {{kind: "ok", files: Set<string>} | {kind: "not-git-top"} | {kind: "error", reason: string}}
 */
function trackedMjsDetailed(root) {
  const shared = repoContext.getTrackedFiles(root);
  if (shared) {
    return {
      kind: "ok",
      files: new Set(shared.filter((file) => file.endsWith(".mjs"))),
    };
  }
  /** stderr 的首个非空行 —— 红的时候只念这一行就够定位，整段倒出来反而淹掉要点。 */
  /** @param {unknown} stderr */
  const firstErrLine = (stderr) =>
    String(stderr ?? "")
      .split("\n")
      .map((/** @type {string} */ l) => l.trim())
      .find(Boolean) ?? "(stderr 为空)";
  const top = runGateStep("git", ["rev-parse", "--show-toplevel"], {
    cwd: root,
    timeoutMs: 30_000,
  });
  if (top.error) {
    return { kind: "error", reason: `git rev-parse 起不来：${top.error.message}` };
  }
  /* `stdout` 是 `spawnSync` 出参：git 起不来时实测是 `undefined`（`@types/node` 按泛型
   * 声明非空）。本文件自己就是「取不到 ≠ 没有」的执行者，这处 `??` 是那道防线。 */
  if (top.status !== 0) {
    /* 「不是 git 仓库」是合法的夹具形态；除此之外的非零退出（仓库损坏等）是真故障。 */
    if (/not a git repository/i.test(typeof top.stderr === "string" ? top.stderr : "")) {
      return { kind: "not-git-top" };
    }
    return {
      kind: "error",
      reason: `git rev-parse 退出码 ${top.status}：${firstErrLine(top.stderr)}`,
    };
  }
  if (!(typeof top.stdout === "string" ? top.stdout : "").trim()) {
    return { kind: "not-git-top" };
  }
  /* 比 realpath：Windows 上盘符大小写与 8.3 形态都会让字符串不同而目录相同。 */
  /** @param {string} p */
  const same = (p) => {
    try {
      return fs.realpathSync(p).replaceAll("\\", "/").toLowerCase();
    } catch {
      return path.resolve(p).replaceAll("\\", "/").toLowerCase();
    }
  };
  if (same(String(top.stdout).trim()) !== same(String(root))) {
    return { kind: "not-git-top" };
  }
  const listed = runGateStep("git", ["ls-files", "-z", "--", "*.mjs"], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
    timeoutMs: 60_000,
  });
  if (listed.error) {
    return { kind: "error", reason: `git ls-files 起不来：${listed.error.message}` };
  }
  if (listed.status !== 0) {
    return {
      kind: "error",
      reason: `git ls-files 退出码 ${listed.status}：${firstErrLine(listed.stderr)}`,
    };
  }
  return {
    kind: "ok",
    files: new Set(
      (typeof listed.stdout === "string" ? listed.stdout : "")
        .split("\0")
        .filter(Boolean)
        .map((f) => f.replaceAll("\\", "/")),
    ),
  };
}

/**
 * 「配置展开的那一份」⇄「入库的那一份」的唯一一次求交。
 *
 * 判据与用例共用它 —— 这份「入库的面」是现算的读数，两处各写一遍就是两份口径
 * （§12.12；而「两处各写一遍」正是这一格此前那份会漂的手写副本的来源）。
 *
 * @param {string[]} mjs `configFace()` 展开的结果（相对路径、正斜杠、已排序）
 * @param {Set<string> | null} tracked `trackedMjs()` 的结果
 * @returns {{face: string[], untracked: string[], filtered: boolean}}
 */
function splitTrackedFace(mjs, tracked) {
  if (tracked === null) {
    return { face: mjs, untracked: [], filtered: false };
  }
  /** @type {string[]} */
  const face = [];
  /** @type {string[]} */
  const untracked = [];
  for (const f of mjs) {
    (tracked.has(f) ? face : untracked).push(f);
  }
  return { face, untracked, filtered: true };
}

/**
 * 独立走一遍盘：仓库里所有**非点目录**下的 `.mjs`。这是判据自己的「应该有多少」，
 * 与配置展开那一份对账才得出「面有没有漏」。
 *
 * 剪枝只按 TS 的 glob 语义那一条（`**\/` 不穿以点开头的目录）；`exclude` 那一侧
 * **拿配置里的原值**判「这份没进面是不是刻意的」。方向是不对称的：盘上有、配置里
 * 没有 ⇒ 只有落在 exclude 覆盖的顶层里才算说得通，其余一律算漏件（那正是本案的病：
 * 覆盖面自己缩了而账面没人念）。
 *
 * @param {string[]} configList 配置展开的那一份
 * @param {string[]} excludes 配置里的 exclude 原值
 */
function diskFace(configList, excludes = []) {
  const inConfig = new Set(configList);
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(ROOT, abs).replaceAll("\\", "/");
      if (e.isDirectory()) {
        if (e.name.startsWith(".")) {
          continue;
        }
        walk(abs);
      } else if (e.isFile() && e.name.endsWith(".mjs")) {
        out.push(rel);
      }
    }
  };
  walk(ROOT);
  out.sort();
  const excludedTop = new Set(
    excludes.map(
      (e) =>
        String(e)
          .replace(/^\*\*\//, "")
          .split("/")[0],
    ),
  );
  const missed = out.filter((rel) => !inConfig.has(rel) && !excludedTop.has(rel.split("/")[0]));
  return { all: out, missed };
}

/**
 * 判决面对账。返回问题清单；空数组 = 面是完整的。
 *
 * @param {{ok: true, mjs: string[], excludes: string[]} | {ok: false, reason: string}} cfg
 * @param {{listed: string[]}} ran tsc 实际报回来的 program 文件清单
 * @param {string[]} [face] 入库的那一份（第②问用它；第①问坚持用未筛的 `cfg.mjs` ——
 *        「include 有没有被改窄」是配置的问题，与磁盘上落了什么产物无关）
 */
function faceProblems(cfg, ran, face = cfg.ok ? cfg.mjs : []) {
  const problems = [];
  if (!cfg.ok) {
    return [cfg.reason];
  }
  const { missed } = diskFace(cfg.mjs, cfg.excludes);
  if (missed.length) {
    problems.push(
      `判决面漏了这些 .mjs（盘上有、配置没收到）：\n${missed
        .map((f) => `    · ${f}`)
        .join("\n")}\n  要么 ${CONFIG_REL} 的 include 被改窄了，要么它落进了一个新的 exclude 条目`,
    );
  }
  if (ran.listed.length) {
    const listed = new Set(
      ran.listed.map((f) => path.relative(ROOT, f).replaceAll("\\", "/")).filter(Boolean),
    );
    const notRun = face.filter((f) => !listed.has(f));
    if (notRun.length) {
      problems.push(
        `配置声称在判、tsc 却没报回来这些文件（⇒ 这一跑不可信）：\n${notRun
          .slice(0, 10)
          .map((f) => `    · ${f}`)
          .join("\n")}${notRun.length > 10 ? `\n    · …共 ${notRun.length} 份` : ""}`,
      );
    }
  }
  return problems;
}

/* ── 跑 tsc 与解析 ───────────────────────────────────────────────── */

/**
 * 起一次 `tsc -p tsconfig.scripts.json`。命令形态与 `类型检查` 那一格一致（直接跑
 * 包真身的 `lib/tsc.js`）：`node_modules/.bin` 下的垫片在 Windows 上起不来是老坑，
 * 这里不重蹈。`--pretty false` 让每行都是可解析的 `path(line,col): error TSxxxx:`。
 *
 * @returns {{ok: true, code: number, output: string} | {ok: false, reason: string}}
 */
function runTsc() {
  if (!fs.existsSync(TSC_ENTRY)) {
    return {
      ok: false,
      reason: `跑不到 typescript 本体（缺 ${path.relative(ROOT, TSC_ENTRY)}）—— 先 pnpm install`,
    };
  }
  /* 预算用缺省 600s（相关记录）：tsc 全量面是分钟量级的长跑，挂死不再无限卡。 */
  const r = runGateStep(
    process.execPath,
    [TSC_ENTRY, "-p", CONFIG_REL, "--noEmit", "--pretty", "false", "--listFiles"],
    { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 },
  );
  if (r.error) {
    return { ok: false, reason: `tsc 没跑起来：${r.error.message}` };
  }
  /* 同理：tsc 没跑起来 / 被掐断时 `stdout` / `stderr` 是 `undefined`，而这处正是要
   * 把「一行都没有」判成 `ok: false`（空输出不构成绿）的地方。 */
  const output = `${typeof r.stdout === "string" ? r.stdout : ""}${typeof r.stderr === "string" ? r.stderr : ""}`;
  if (!output.trim()) {
    return {
      ok: false,
      reason: `tsc 一行输出都没有（退 ${r.status}）—— 空输出读不出「判过了」，不构成绿`,
    };
  }
  return { ok: true, code: r.status ?? 1, output };
}

const DIAG_RE = /^(?<rel>.+?)\((?<line>\d+),(?:\d+)\): error (?<code>TS\d+):/;

/**
 * 把 tsc 的输出切成「诊断行」与 `--listFiles` 那一段。
 *
 * 顺序由 tsc 决定（诊断在前、文件清单在后），这里**不靠顺序**也能分：命中
 * `DIAG_RE` 的是诊断，其余是路径。解析不出一行诊断而 tsc 退非零 ⇒ 形状变了，
 * 那是判据自己该红，而不是「0 处存量」的绿。
 *
 * @param {string} output
 */
function parseOutput(output) {
  /** @type {{rel: string, code: string, line: number, raw: string}[]} */
  const diags = [];
  /** @type {string[]} */
  const listed = [];
  let unparsed = 0;
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      continue;
    }
    const m = DIAG_RE.exec(line);
    if (m) {
      diags.push({
        rel: (m.groups?.["rel"] ?? "").replaceAll("\\", "/"),
        code: m.groups?.["code"] ?? "",
        line: Number(m.groups?.["line"] ?? 0),
        /* 原始诊断行（`路径(行,列): error TSxxxx: 消息`）—— 失败时直接给位置，
         * 读者不必再手跑一次 tsc + grep（相关记录）。 */
        raw: line,
      });
      continue;
    }
    /* `--listFiles` 报的是绝对路径；其余散文行（比如 next 插件的提示）忽略并计数。 */
    if (path.isAbsolute(line.replaceAll(/^"|"$/g, ""))) {
      listed.push(line);
    } else {
      unparsed += 1;
    }
  }
  return { diags, listed, unparsed };
}

/**
 * 按 `(文件, TS 码)` 归堆 —— 行号不进账本：加一行注释就会把所有格子错位，
 * 而行号对「谁多了一个新的类型错误」这个问题没有信息量。
 *
 * @param {{rel: string, code: string}[]} diags
 */
function tally(diags) {
  /** @type {Record<string, Record<string, number>>} */
  const files = {};
  for (const d of diags) {
    const rel = path.isAbsolute(d.rel) ? path.relative(ROOT, d.rel).replaceAll("\\", "/") : d.rel;
    files[rel] ??= {};
    files[rel][d.code] = (files[rel][d.code] ?? 0) + 1;
  }
  const total = diags.length;
  return { files, total };
}

function readBaseline() {
  if (!fs.existsSync(BASELINE)) {
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(BASELINE, "utf8"));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return { broken: `基线文件不是合法 JSON：${msg}` };
  }
}

/**
 * 写账本。**只有一本账**：`(文件, TS 码)` 的处数 + 总数 —— 没有「判了多少份」那一格
 * （它由 `trackedMjs()` 现算，见文件头第 ⑤/⑥ 条）。
 *
 * @param {ReturnType<typeof tally>} cur
 * 把收紧后的基线写回（由入口的 `--update` 通道调用）。
 */
function writeBaseline(cur) {
  const payload = {
    generatedAt: new Date().toISOString().slice(0, 10),
    ruleVersion: RULE_VERSION,
    note:
      "脚本档（`tsconfig.scripts.json` 展开的 `**/*.mjs`）里 tsc 报出的存量红，按 `(文件, TS 码)` " +
      "记账的**棘轮**，只许降不许升（相关记录 / 规范 §13.5.14.1）。登记时实测 320 处 / 31 份；" +
      "合并并行那批相关记录（scripts 的 84 条死代码逐条清零）之后重测 310 处 / 29 份 —— 其中 " +
      "`TS6133`（声明了没用到）已被那一批当场清零、**账上 0 格**，所以本档从一开始就不给死代码留额度。" +
      "**剩下的已由相关记录按文件逐份清零，本档现在是空账**（`files` 为 `{}`、`total` 为 0）：" +
      "它不再登记任何「已知欠账」，任何一格出现都是新增 ⇒ 红。清账那一份一份的因果与凭据在 " +
      "相关记录的批记录评论与提交信息（主语前缀「脚本档清账批」）里 —— 那里也是「为什么" +
      "当初不当场清零」那句话的出处：把「覆盖面收口」与「改动面最大的一次脚本重写」押进同一张单，" +
      "改动跑挂了会被读成「扩面这件事不该做」，两件事的结论再也分不开。读数由 " +
      "`pnpm check:scripts-types -- --report` 现算（`--report` 只念数；「账面高于实跑、请收紧」" +
      "那句在默认档里）。规则版本变了必须同步改脚本常数。",
    total: cur.total,
    files: cur.files,
  };
  fs.writeFileSync(BASELINE, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

module.exports = {
  REPO,
  ROOT,
  CONFIG_REL,
  BASELINE,
  TSC_ENTRY,
  RULE_VERSION,
  TAG,
  ARGS,
  grewEntries,
  configFace,
  trackedMjs,
  trackedMjsDetailed,
  splitTrackedFace,
  diskFace,
  faceProblems,
  runTsc,
  DIAG_RE,
  parseOutput,
  tally,
  readBaseline,
  writeBaseline,
};
