const fs = require("node:fs");
const path = require("node:path");
const { runGateStep } = require("../launcher-core/shell.mjs");
const { scriptArgs } = require("../lib/cli.mjs");
const zlib = require("node:zlib");
const crypto = require("node:crypto");

/** git 一次性读数的墙钟预算（相关记录）：与 premerge-proof.mjs 现值同口径（30s 档）。 */
const GIT_READ_BUDGET_MS = 30_000;

const ROOT = path.resolve(__dirname, "../..");

const ARGS = new Set(scriptArgs());

const REPORT_ONLY = ARGS.has("--report");

const SUMMARY = ARGS.has("--summary");

const UPDATE = ARGS.has("--update");

const ALLOW_INCREASE = ARGS.has("--allow-increase");

const BASELINE = path.join(__dirname, ".bundle-budget-baseline.json");

/**
 * 两条总量判据（gzip / chunk 文件数）当前**是否参与判定**。
 *
 * `false` = 开发期暂撤（2026-10-29 业主口径，相关记录）—— 见文件头「开发期状态」那一节：
 * 读数照量照打、归因照给、`--update` 的棘轮一条没动，只有**执行**停了，而且停会被念出来。
 * 恢复 = 改回 `true`；在此之前想硬档跑一次用 `--enforce-totals`。
 */
const TOTALS_ENFORCED = false;

/* 前半句**按运行期取值**：常量现在是 `false`，写成 `TOTALS_ENFORCED || …` 会被读成
 * 「那一半恒假」；而恢复那天把它改成 `true`，同一个表达式又会**短路掉命令行开关**，
 * `--enforce-totals` 这个自查口当场失效 —— 失效的时机正是最需要它的那一天。 */
const ENFORCE_TOTALS = Boolean(TOTALS_ENFORCED) || ARGS.has("--enforce-totals");

/**
 * 测量面：`next build` 产出的 client chunk 目录（Turbopack 默认链）。
 *
 * 只量 `chunks/`，**不量** `.next/static/<BUILD_ID>/` 那三个 manifest ——
 * 后者的路径里带随机 BUILD_ID，且它们是 0.5 KB 量级的固定三件，进预算只会引入噪声。
 */
const CHUNKS_DIR = path.join(ROOT, ".next", "static", "chunks");

/** 只数 `.js`（chunk 的可执行形态）—— 排除 `.map` 一类旁产物，避免两份同源数据双计。 */
const CHUNK_EXT = /\.js$/;

/**
 * 扫描面的下限 —— 静默降级的地板。
 *
 * 「产物不存在」是**正常**的（本脚本守的是构建结果，不是构建本身，同
 * `check-standalone-contents.cjs`：没构建过就跳过）。但「目录在、里面文件少到不可能」
 * 是另一回事：它意味着我们量错了目录（或构建形态变了），此时给绿灯就是一条恒绿的判据。
 */
const MIN_CHUNKS = 20;

/**
 * 取当前 HEAD 的修订号，写进基线供「这次读数取自哪一版源码」用。
 *
 * 它记的是**基线那一刻的源码修订号**，于是判红时能回答一个此前只能猜的问题
 * ——「涨的这点体积，是不是基线之后那几次改动换来的」。（`check-file-structure.cjs`
 * 那套同名的机制已随 R5 棘轮在相关记录下线；本条是独立实现、不受影响，
 * 「按行数记账的棘轮要自带修订号」这条口径留在规范 §12.13.3 的最后两段。）
 *
 * git 不可用 / 不在检出里时返回 `null`：那不构成判据，只是少一句归因。
 */
function headRev() {
  const res = runGateStep("git", ["rev-parse", "HEAD"], {
    cwd: ROOT,
    timeoutMs: GIT_READ_BUDGET_MS,
    echo: false,
  });
  if (res.status !== 0 || typeof res.stdout !== "string") {
    return null;
  }
  return res.stdout.trim() || null;
}

/** 修订号的形状 —— 归因与校验都只认这一种（`--update` 写进去的必须是 40 位十六进制）。 */
const REV_SHAPE = /^[0-9a-f]{40}$/;

/**
 * 基线里那条 `baselineRev` 到底能不能用来归因（**三档，不许合并**）。
 *
 * 为什么要把「取不到」拆成两句话（相关记录的现场，也是 §12.13.3 留给
 * 「下一个做按行数记账的棘轮的人」那条的第二句）：`null` 与「记了一个检出里
 * 不存在的提交」都只说成「取不到」，于是读者拿到的动作是一句
 * 「重跑一次 --update」—— 而对**基线过期**那一档，那恰恰是最容易做错的动作：
 * 不先分清涨的这点体积该不该认就重记基线，等于把一次劣化记账放行。
 * 两档的下一步完全不同，所以输出也必须不同。
 *
 * @returns {{kind: "recorded", rev: string} | {kind: "missing"} | {kind: "stale"}}
 */
function baselineRevState(/** @type {string | undefined | null} */ rev) {
  if (!rev || !REV_SHAPE.test(String(rev))) {
    return { kind: "missing" };
  }
  const res = runGateStep("git", ["cat-file", "-e", `${rev}^{commit}`], {
    timeoutMs: GIT_READ_BUDGET_MS,
    echo: false,
  });
  /* 不可达 / 不是本检出的仓库 ⇒ 这一档是「基线过期」（相关记录的原话：
   * 修订号通常是分支提交，合入后不再有 ref 指向，`git gc` 之后一律查不到）。 */
  return res.status === 0 ? { kind: "recorded", rev: String(rev) } : { kind: "stale" };
}

/**
 * 「记了但不可达」那一档的**第二归因通道**：按基线的 `generatedAt` 数主干上其后动过
 * 客户端源码的提交，并带回最近几笔的标题（相关记录的现场）。
 *
 * 为什么这条走得通：`baselineRev` 记的几乎总是**分支提交**，而本仓是 squash 合并 ——
 * 分支一删就没有 ref 指向它，`git gc` 之后一律查不到（§12.13.3 里相关记录那句原话，
 * 也正是 `baselineRevState()` 分出 `stale` 这一档的理由）。于是每一次判红都只能说
 * 「无法判断这批读数与基线之间源码动过几次」，而它给的下一步（「先分清该不该认账」）
 * 需要的恰恰是这份归因 —— 一句话把动作推回原地。
 * `generatedAt` 是基线里**另一个实测值**，它不依赖那枚提交还在不在，所以日期这条路
 * 在 `stale` 档上仍然量得出来。
 *
 * 量不到时回 `null`（git 不可用 / 日期形状不合法 / 不在检出里）：调用方按「没量到」说话，
 * 不拿猜的数顶上去。**判红不因此变绿** —— 补的是归因，不是判决。
 *
 * @returns {{count: number, recent: Array<{rev: string, title: string}>} | null}
 */
function commitsSinceDateTouchingSource(
  /** @type {string | undefined | null} */ dateStr,
  /** @type {number} */ limit = 5,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr ?? ""))) {
    return null;
  }
  const res = runGateStep(
    "git",
    [
      "log",
      "--since",
      `${dateStr} 00:00:00`,
      "--first-parent",
      "--format=%h\u001f%s",
      "--",
      "src/",
    ],
    { cwd: ROOT, timeoutMs: GIT_READ_BUDGET_MS, echo: false },
  );
  if (res.status !== 0 || typeof res.stdout !== "string") {
    return null;
  }
  const rows = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const at = l.indexOf("\u001f");
      return { rev: l.slice(0, at), title: l.slice(at + 1) };
    });
  return { count: rows.length, recent: rows.slice(0, limit) };
}

/**
 * `--update` 该落的那枚修订号：**主干可达的那一枚优先**（相关记录）。
 *
 * 为什么不是直接记 HEAD：本仓 PR 走 squash 合并，记录那一刻的 HEAD 是**分支提交**，
 * 合入之后没有 ref 指向它，`git gc` 之后 `baselineRevState()` 一律判 `stale`。
 * 相关记录那一刀把「压根取不到（null）」拦住了，但**形状完全合法、每一次判红却都归因不了**
 * 的这一半留了下来 —— master 上那份 `0a618c1c` 就是它长出来的样子。
 * `merge-base HEAD origin/master` 落在主干上，squash 之后仍在场，拿它当锚点，
 * 「基线之后源码动过几次」才真的数得出来。
 *
 * 问不到主干（没有 `origin/master` 这个 ref / 不在 git 检出里 / git 不可用）回 `null`，
 * 由调用方退回 HEAD —— 那仍是会消失的那一枚，所以打印里必须说清用的是哪一枚、为什么。
 *
 * @returns {string | null}
 */
function trunkReachableRev() {
  const res = runGateStep("git", ["merge-base", "HEAD", "origin/master"], {
    cwd: ROOT,
    timeoutMs: GIT_READ_BUDGET_MS,
    echo: false,
  });
  if (res.status !== 0 || typeof res.stdout !== "string") {
    return null;
  }
  const rev = res.stdout.trim();
  return REV_SHAPE.test(rev) ? rev : null;
}

/**
 * 本检出的 HEAD 是不是一个**合并提交**（父提交 > 1）。
 *
 * 为什么要单开这一档：合并提交的 `HEAD` 是**这一版的祖先里没有**的提交 —— 索引里那份
 * 基线是哪一侧的数、还是解冲突时手写的，判据读不出来。此时若再套用「就是本检出的
 * HEAD」那句，归因会从「量不出」滑成「这批读数取自未提交的改动」—— 一句**看起来
 * 有依据、实际是编的**结论（§12.13.3 对棘轮的第二条：数不出来就说数不出来）。
 *
 * 取不到（不在 git 检出 / git 不可用）同样回 `null`：这一档与「只有一个父」必须分开，
 * 调用方据此决定说哪句话，而不是拿 `false` 顶替。
 *
 * @returns {boolean|null}
 */
function headIsMergeCommit() {
  /* `cwd` 必须显式给：判据自己也是被从别的目录起起来的（`pnpm build` 收尾 /
   * 子进程跑门禁自检），靠继承来的 cwd 得到的是**另一个仓库**的 HEAD。 */
  const res = runGateStep("git", ["rev-list", "--parents", "-n", "1", "HEAD"], {
    cwd: ROOT,
    timeoutMs: GIT_READ_BUDGET_MS,
    echo: false,
  });
  if (res.status !== 0 || typeof res.stdout !== "string") {
    return null;
  }
  const fields = res.stdout.trim().split(/\s+/).filter(Boolean);
  if (fields.length < 2) {
    return null;
  }
  return fields.length > 2;
}

/**
 * 基线之后有多少次提交动过源码 —— 「基线过期」这个事实的**证据**。
 *
 * 为什么需要它（相关记录的现场）：基线是 `086e16a0` 那一刻的**诚实读数**，
 * 但它之后合了 6 个 commit、其中 `50c1845f` 改了 17 个组件文件，体积真涨了
 * 1074 字节。在那之前，判据只能说「涨了 493 字节 gzip」—— 读者拿到这句话的第一
 * 反应是「是不是抖动 / 是不是量错了」，而不是「这是那几次改动换来的」。归因不是
 * 锦上添花：**它决定下一步是压回去还是认账**（§13.5.4 的例外流程第一步）。
 *
 * 数不出来时返回 `null`：调用方说清是哪一档，而不是拿一个猜的数顶上去（口径的来历是
 * 一次真事故，见规范 §12.13.3 的相关记录那一段）。**分档不在这一层做** ——
 * 「压根没记」与「记了但不可达」都由 `baselineRevState()` 先认，只把认得的那一种交进来。
 *
 * @param {string|null|undefined} rev
 * @returns {number|null}
 */
function commitsSinceBaseline(rev) {
  if (!rev) {
    return null;
  }
  const res = runGateStep("git", ["rev-list", "--count", `${rev}..HEAD`], {
    timeoutMs: GIT_READ_BUDGET_MS,
    echo: false,
  });
  if (res.status !== 0 || typeof res.stdout !== "string") {
    return null;
  }
  const n = Number(res.stdout.trim());
  return Number.isFinite(n) ? n : null;
}

function walk(/** @type {string} */ dir, /** @type {string[]} */ out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(abs, out);
    } else {
      out.push(abs);
    }
  }
  return out;
}

/**
 * 量当前产物：raw / gzip / 文件数三个结构量，外加**按内容指纹对齐**的逐文件账。
 *
 * 逐文件账留作诊断（见文件头「判定依据」）：`sha256` 是身份、文件名只是它的显示形态。
 * 同一份内容换了名 → 两侧指纹相同 → 不算变化；指纹对不上才是真的多了/大了。
 *
 * @returns {{files: number, raw: number, gzip: number, entries: Array<{name:string,sha:string,raw:number,gzip:number}>}}
 */
function measure() {
  const files = walk(CHUNKS_DIR).filter((f) => CHUNK_EXT.test(f));
  const entries = [];
  let raw = 0;
  let gzip = 0;
  for (const abs of files) {
    const buf = fs.readFileSync(abs);
    const gz = zlib.gzipSync(buf).length;
    entries.push({
      name: path.basename(abs),
      sha: crypto.hash("sha256", buf, "hex"),
      raw: buf.length,
      gzip: gz,
    });
    raw += buf.length;
    gzip += gz;
  }
  /* 名字排序：输出稳定，方便人眼对比与测试断言。 */
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { files: files.length, raw, gzip, entries };
}

function readBaseline() {
  if (!fs.existsSync(BASELINE)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(BASELINE, "utf8"));
}

/**
 * @param {any} m 度量结果
 * @param {string | undefined} note 备注
 * @param {string | null | undefined} rev 修订号
 */
function writeBaseline(m, note, rev) {
  const payload = {
    generatedAt: new Date().toISOString().slice(0, 10),
    note:
      note ??
      "client chunk 体积预算（规范 §13.5.4，相关记录）。判定看 gzip 与文件数两个总量" +
        "（raw 一并量、一并打，但不判）；逐文件账是诊断输出，按 sha256 对齐，不进基线。" +
        "棘轮只许下降，" +
        "抬高基线必须在 PR 里贴 before/after 两档读数 + 说明为什么值这个体积（例外流程）。",
    /* 读数是**哪一版源码**的产物（规范 §12.13.3）：判红时用它把「基线过期」从
     * 猜测变成事实 —— 见 `commitsSinceBaseline`。调用方给的是主干可达的那一枚
     * （`trunkReachableRev`），没给才退回 HEAD —— 见 `commitsSinceDateTouchingSource`
     * 头注里那条「squash 之后分支提交查不到」的成因。 */
    baselineRev: rev ?? headRev(),
    metric: {
      scope: ".next/static/chunks（Turbopack 默认构建链，只数 .js）",
      raw: m.raw,
      gzip: m.gzip,
      files: m.files,
    },
    /* 逐文件内容指纹：**只服务诊断**（哪个 chunk 变大了 / 哪个只是换了名），判定不读它。
     * 存指纹而不存名字：名字就是内容哈希，存名字等于把「同一份内容的两种显示形态」记成两笔账。 */
    entries: (m.entries ?? []).map((/** @type {any} */ e) => ({
      name: e.name,
      sha: e.sha,
      raw: e.raw,
      gzip: e.gzip,
    })),
  };
  fs.writeFileSync(BASELINE, `${JSON.stringify(payload, null, 2)}\n`);
}

/** 人类可读的字节（KB，一位小数）—— 输出里两档都打，便于贴进 PR。 */
function kb(/** @type {number} */ n) {
  return `${(n / 1024).toFixed(1)} KB`;
}

/**
 * 增量（带符号）—— 小到 0.0 KB 时 `kb()` 会把 +493 字节打成「+0.0 KB」，
 * 而「涨了 493 字节」正是判红理由本身，不许显示成零。所以增量一律补字节数。
 */
function delta(/** @type {number} */ n) {
  const sign = n > 0 ? "+" : n < 0 ? "-" : "±";
  const abs = Math.abs(n);
  return abs < 1024 ? `${sign}${abs} B` : `${sign}${(abs / 1024).toFixed(1)} KB`;
}

/**
 * 诊断：把当前产物与基线**按内容指纹**对齐，分出四类（不参与判定）。
 *
 * - **同内容换名**：两侧指纹相同、名字不同 —— 本仓实测不发生，但口径上它「不算变化」；
 * - **新增内容**：指纹在基线里找不到 —— 这是一个**混装袋**：真多了东西，与「老块内容小改
 *   → 哈希换了名」都落在这里（后者不进 `renamed` 因为指纹变了、也不进 `grown` 因为名字变了）；
 * - **消失内容**：基线里那一块既没有同内容的现块、也没有同名的现块。缺了这一类，上一行
 *   就会被读成「新增了 30 KB」，而它其实是一笔 44 B 的小改（相关记录的现场）——
 *   所以 `added` 与 `gone` **必须并排打印，并给出净差**（见 `addedLines()`）；
 * - **同名但变大**：名字恰好没变的那些，能直接给出「谁大了多少」。
 *
 * 基线里没有指纹（本轮之前生成的旧格式）时返回 `null`，由调用方把这一点**写在输出里**
 * —— 静默换口径会让读者拿两种语义的账互相印证。
 */
function diagnose(/** @type {any} */ cur, /** @type {any} */ base) {
  const baseEntries = base?.entries;
  if (!Array.isArray(baseEntries) || baseEntries.length === 0) {
    return null;
  }

  const baseBySha = new Map(baseEntries.map((/** @type {any} */ e) => [e.sha, e]));
  const baseByName = new Map(baseEntries.map((/** @type {any} */ e) => [e.name, e]));
  const curBySha = new Set((cur.entries ?? []).map((/** @type {any} */ e) => e.sha));
  const curByName = new Set((cur.entries ?? []).map((/** @type {any} */ e) => e.name));

  const renamed = [];
  const added = [];
  const grown = [];
  for (const e of cur.entries ?? []) {
    const sameContent = baseBySha.get(e.sha);
    if (sameContent) {
      /* 内容一模一样 —— 变的只是名字。 */
      if (sameContent.name !== e.name) {
        renamed.push([sameContent.name, e.name]);
      }
      continue;
    }
    const sameName = baseByName.get(e.name);
    if (sameName) {
      grown.push([e.name, sameName.gzip, e.gzip]);
    } else {
      added.push(e);
    }
  }
  const gone = baseEntries.filter(
    (/** @type {any} */ e) => !curBySha.has(e.sha) && !curByName.has(e.name),
  );
  const sumGzip = (/** @type {any[]} */ list) =>
    list.reduce((/** @type {number} */ a, /** @type {any} */ e) => a + (e.gzip ?? 0), 0);
  return {
    renamed,
    added,
    grown,
    gone,
    addedGzip: sumGzip(added),
    goneGzip: sumGzip(gone),
  };
}

/**
 * 「新增 / 消失 / 净差」那几行 —— 两个打印点（判红那一档与 `--update` / `--report` 那一档）
 * 共用一份措辞：同一件事在两份输出里长成两个样子，就会有人拿其中一份去签字。
 *
 * 「新增 / 消失 / 净差」那几行 —— 两个打印点（判红那一档与 `--update` / `--report` 那一档）
 * 共用一份措辞：同一件事在两份输出里长成两个样子，就会有人拿其中一份去签字。
 *
 * @param {ReturnType<typeof diagnose>} d 诊断结果
 * @param {number} top 列出几个名字
 * @param {string} [indent] 额外缩进（`--update` 那一档嵌在「与基线的差异」下面，多两层）
 * @returns {string[]} 缩进好的输出行
 */
function deltaLines(
  /** @type {any} */ d,
  /** @type {number} */ top,
  /** @type {string} */ indent = "",
) {
  /** @type {string[]} */
  const out = [];
  if (!d.added.length) {
    /* 只有消失（变小 / 换了实现）：单独说一句净差，别让它静默 —— 同一句里的
     * 「净差」在两边都要能读到，否则读者只在红的那一档看见差值、平时看不见。 */
    if (d.gone.length) {
      out.push(
        `${indent}消失内容 ${d.gone.length} 个（gzip 合计 ${kb(d.goneGzip)}）⇒ 净差 ${delta(-d.goneGzip)}（变小，不算违规）`,
      );
    }
    return out;
  }
  out.push(
    `${indent}新增内容 ${d.added.length} 个（gzip 合计 ${kb(d.addedGzip)}，指纹在基线里找不到）${
      d.gone.length
        ? `；同时消失 ${d.gone.length} 个（合计 ${kb(d.goneGzip)}）⇒ 并排净差 ${delta(d.addedGzip - d.goneGzip)}`
        : "；基线里没有配对的消失块 ⇒ 这些是真多出来的"
    }`,
  );
  out.push(
    `${indent}「新增」按内容指纹算 —— 老块内容小改导致换名也会落在这里；` +
      "要看的是上面那行的净差，不是最大的那个名字。",
  );
  for (const e of [...d.added].sort((a, b) => b.gzip - a.gzip).slice(0, top)) {
    out.push(`${indent}  · ${e.name}（gzip ${kb(e.gzip)}）`);
  }
  return out;
}

module.exports = {
  GIT_READ_BUDGET_MS,
  ROOT,
  ARGS,
  REPORT_ONLY,
  SUMMARY,
  UPDATE,
  ALLOW_INCREASE,
  BASELINE,
  TOTALS_ENFORCED,
  ENFORCE_TOTALS,
  CHUNKS_DIR,
  CHUNK_EXT,
  MIN_CHUNKS,
  headRev,
  REV_SHAPE,
  baselineRevState,
  commitsSinceDateTouchingSource,
  trunkReachableRev,
  headIsMergeCommit,
  commitsSinceBaseline,
  walk,
  measure,
  readBaseline,
  writeBaseline,
  kb,
  delta,
  diagnose,
  deltaLines,
};
