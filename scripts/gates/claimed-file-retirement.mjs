#!/usr/bin/env node
/**
 * claimed-file-retirement.mjs — 「被删掉的那几份文件，树上还有谁在引用」的核对
 * （规范 §11.23.5：声明 ⇄ 读者，这一格是**提交信息里的声称** ⇄ **那棵树的事实**）。
 *
 * ── 立案现场（ISSUE #5432）────────────────────────────────────────────
 *
 * PR #5419（`feat/5418-home-strip-useless-blocks`）判红后接手时，分支上那一笔
 * `604e7f738` 的内容与它的提交说明是两份不同的东西：
 *
 * ```
 * e2e/home-local-compute.spec.ts                     |  81 ---
 * src/components/studio/HomeModelOverview.tsx        | 100 ---
 * src/components/studio/LocalComputeCard.tsx         |  99 ---
 * …（共 11 份纯删除，817 deletions，0 insertions）
 * ```
 *
 * **11 份文件被删掉了，而 `HomePage.tsx` 一行没改**，仍然 `import` 其中两份；
 * `HomePage.projects.test.tsx` 仍然 `vi.mock` 其中一份；覆盖率登记仍然指向其中三份。
 * 提交说明里逐条写着「连带退役」的五项，在那一笔里**一项都没做**。
 *
 * ── 为什么是这一格，而不是一条新的通用扫描器 ─────────────────────────
 *
 * 「被删文件的残余引用」听起来像个可以独立跑的启发式扫描器，那正是本仓 §12.20 /
 * 硬规则 24 明确保守的那一类（误报一片的东西活不过一次评审）。所以这里**不新造
 * 入口、不新造执行者**：它只判**提交信息里声称过**的那件事 ——
 *
 *   · 一笔提交**删掉了**（或**改名走了**）某条路径；
 *   · 同一笔（或这一批里的某一笔）的提交信息里，有一段**点名了这条路径**
 *     （删/退役/移除/去掉/改名…），并且把**连带做的动作**写成了同一条列举
 *     （`同批` / `连带` / `一并` / `同时` / 裸顿号）——
 *     例如 #5419 那句「覆盖率收集项与门槛同批退役」。
 *
 * 两个前提都满足才判。声明缺席 ⇒ 什么都不查：**没声称的事不归这里管**，
 * 那是 `typecheck` / 死 mock 门禁 / `coverage-targets-exist` 各自的地盘，它们
 * 在 #5419 那次**全都在场且全部报红**，判据没漏。
 *
 * ── 判什么（取证一律对着「那棵树的 blob」，不看工作区）────────────────
 *
 * 对每条被删路径 `P`，在同一个树的范围内找「还引用着 `P` 的文件」：
 *
 *   ① **import 说明符**：`from "./x"` / `import("./x")` / `require("./x")` 等，
 *      按 TS/JS 的解析规则把相对说明符换成仓库内路径，再去掉后缀比对；
 *   ② **路径字面量**：源码 / 配置 / 文档里以字符串形态出现的整条路径
 *      （`"src/a/b.ts"`、`'e2e/x.spec.ts'`），覆盖率登记、门禁名单、文档引用都是这一形。
 *
 * 判到就红，并把「谁在哪一行」逐条打出来 —— #5419 那次三份文件分别牵出三处
 * 引用，正是 `typecheck` 与死 mock 门禁报的那三行。
 *
 * ── 它不判什么 ────────────────────────────────────────────────────────
 *
 *   · **不判「删了之后该不该还有引用」** —— 有意留一条会红的守门用例不算错；
 *   · **不判编译期之外的东西**（动态拼出来的路径、`eval` 一族）—— 抓不到就说抓不到；
 *   · **不新造一种结论**：它属于 `check-commit-claims.mjs` 的「声明 ⇄ 树事实」
 *     那一族，`unverifiable` 与 `contradicted` 的语义与那一族逐字相同。
 *
 * ── 它跑在哪儿 ────────────────────────────────────────────────────────
 *
 * 由 `check-commit-claims.mjs` 在**同一批提交上**顺带调起（它自己已经算好了
 * `<分叉点>..HEAD` 与逐笔的 diff 名单，重复取一遍只是白烧 git 子进程）。所以：
 *
 *   · 执行者沿用那一族现成的三个（`base` 段 chained、`premerge-check` 的 `claims`
 *     段、平台 PR 的「提交声明核对」一格），**零新通道**；
 *   · 想单独看一份读数：`node scripts/gates/claimed-file-retirement.mjs --range <a>..HEAD`
 *     （按需召唤，不是第二个执行者）。
 *
 * 退出码：`0` = 声称的连带动作都做到了（或这一批没有这类声称）；
 * `1` = 有声称过、而树上还引用着被删的路径；`2` = 没跑起来（不是 git 检出 /
 * 取不到那一版树）—— 与「判到了」是两件事。
 */
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { runCommand } from "../lib/proc.mjs";

/**
 * 声明的**动词面**：只认「这条路径已经不在了」这类动作。
 *
 * 刻意收窄 —— `改` / `动` / `碰` 都不认（「改了 `x.ts`」不蕴含它被删）。
 */
const RETIRE_VERBS = "删|退役|移除|去掉|删除|下线|拆掉|撤掉|清掉|注销";

/**
 * 路径形态：至少一段目录 + 一个带点的文件名（`src/a.ts` / `e2e/x.spec.ts`）。
 *
 * 目录段**必须带 `/`** —— 这一条是刻意的：`hooks/use-model-overview.ts` 这种
 * 相对写法（提交信息里常这么写）不会在仓内路径上命中，交给后面的「唯一后段后缀」
 * 兜（见 `suffixMatches()`）。宽松一点收单段相对名会立刻和 `§x.y` / `a/b 两种写法`
 * 这类普通文本撞上，而误报的判据活不过一次评审（§11.18.4）。
 */
const PATH_TOKEN = String.raw`[A-Za-z0-9_.$@-]+(?:/[A-Za-z0-9_.$@-]+)+\.[A-Za-z0-9]+`;

/**
 * 一条「连带的退役声明」—— **按「行」判，不按自由窗口判**。
 *
 * ── 为什么是行，而不是 `路径 [^\n]{0,120} 同批 … 退役` 这种窗口 ────────────
 *
 * 窗口在真语料上一条都命中不了，而 #5419 那句要判的话长这样：
 *
 * ```
 * - 覆盖率收集项与门槛同批退役（LocalComputeCard / model-overview-derive）
 * - HomePage 的 onNavigate 同批退役
 * ```
 *
 * 谓词（`同批退役`）在行尾、被点名的对象（那几份文件）在**括号里或上一行**。
 * 自由窗口要么跨行误报一片（§11.23.5.3 的教训），要么一处都抓不到。
 * 所以取的是**行边界**：一行里出现退役动词，这一行（及其上一行）里出现的
 * **路径字面量**都算这条声称点到的对象。
 *
 * 误报面由两道闸兜住 —— 判据最终只认「这一批**真的删过**的那几条路径」：
 *
 *   · 这条路径出现在**这一笔的 diff 删除面**上（`commitPaths()`）；
 *   · 否则它只是叙述里提到的一个还活着的路径，不构成声称。
 */
const RETIRE_LINE_RE = new RegExp(`(?:${RETIRE_VERBS})`);

const PATH_IN_CLAIM_RE = new RegExp(PATH_TOKEN, "g");

/**
 * 被判的树里，哪些文件参与「谁还引用着它」的扫描。
 *
 * 只收**会被构建 / 用例 / 门禁真的读到**的那几类：源码、脚本、配置、文档、用例。
 * 刻意**不收** `pnpm-lock.yaml` / 大体积产物（既贵又不可能引用到这些路径，
 * 而且 lockfile 里出现一条同名字符串不构成引用）。
 */
const SCANNED_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".yml",
  ".yaml",
  ".css",
  ".ps1",
  ".rs",
];

/**
 * 整棵树都不扫的目录（体积大且不可能**构成**引用）。
 *
 * `changelog.d/` 明确在列：碎片本身就是「这次删了什么」的**记录**，它逐字点名被删
 * 路径是**应该的**，把它读成「残余引用」等于让判据罚掉合规的碎片（#5432 的碎片
 * 第 10 行就是那四份文件）。历史归档 `CHANGELOG*.md` 同理（同一条理由的更老形态）。
 */
const SKIP_DIRS = ["node_modules/", ".git/", "log/", ".next/", "changelog.d/"];

/**
 * 只按**根级**匹配的跳过项：`coverage/` 与 `dist/` 这类名字在源码树里也真实存在
 * （`scripts/gates/coverage/` 是本仓**源码**，覆盖率登记就在里面），一律按「任一层
 * 出现就跳过」会把它整目录漏掉 —— 实测过一版：`include.mjs` / `thresholds-layer-lib.mjs`
 * 两份真残余引用被静默跳过，读数照样绿。
 */
const SKIP_TOP_LEVEL = new Set(["coverage", "dist", "out", "build"]);

/** 一份文件最多报几处（一条声明可能牵出一串，报前三处就够定位；总数另念）。 */
const MAX_HITS_PER_FILE = 3;

/**
 * 在检出处跑一条 git 命令；失败时回 `null`（由调用点决定这是不是致命）。
 *
 * @param {string} root
 * @param {string[]} args
 * @param {string} [input] 交给子进程 stdin 的内容（`cat-file --batch` 的请求表）
 * @returns {string | null}
 */
function git(root, args, input) {
  const res = runCommand("git", args, {
    cwd: root,
    /* `input` 在场时 stdin 必须是管道：`cat-file --batch` 的请求表从它进来。
     * 其余调用维持 `ignore`（不让子进程等一个永远不会有人写的 stdin）。 */
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    ...(input === undefined ? {} : { input }),
    maxBuffer: 64 * 1024 * 1024,
    echo: false,
  });
  return res.status === 0 ? res.stdout : null;
}

/**
 * 同 `git()`，但**不按 utf8 解码**：`cat-file --batch` 报的 `<size>` 是**字节数**，
 * 拿它去切一个已解码的字符串会在第一个多字节字符处错位（本仓 `docs/**`、`src/**`
 * 里中文遍地，实测切第 2 条记录就 `BADHDR`，然后 `break` —— 整份读数静默变成 0 条）。
 * 所以这一路必须拿 Buffer、按字节切、切完再逐段解码。
 *
 * @param {string} root
 * @param {string[]} args
 * @param {string} input
 * @returns {Buffer | null}
 */
function gitBytes(root, args, input) {
  const res = runCommand("git", args, {
    cwd: root,
    stdio: ["pipe", "pipe", "pipe"],
    input,
    maxBuffer: 256 * 1024 * 1024,
    encoding: "buffer",
    echo: false,
  });
  return res.status === 0 ? res.stdoutBytes : null;
}

/**
 * 声明里那条「写法」，落到这一批**真删过**的哪几条路径上。
 *
 * 提交信息里的路径常常只写后段（`hooks/use-model-overview.ts`）—— 那是人写东西的
 * 常态，不是笔误。所以除了逐字相等，还认一种**确定**的形态：声明是仓内路径的
 * **后段后缀**，且**这一批里只有一条**被删路径以它结尾。唯一才认 —— 有歧义就不猜，
 * 宁可漏一条，也不把声称挂到别人身上（§13.10.8 那条「号挂错比不写更贵」的同族）。
 *
 * @param {string} written 声明里写的那个形状
 * @param {Iterable<string>} gone 这一批真删 / 改名走了的路径
 * @returns {string[]} 命中的仓内路径（0 条 = 不构成声称；1 条 = 唯一命中；多条 = 逐字命中多个）
 */
export function suffixMatches(written, gone) {
  const all = [...gone];
  if (all.includes(written)) {
    return [written];
  }
  const hits = all.filter((p) => p.endsWith(`/${written}`));
  return hits.length === 1 ? hits : [];
}

/**
 * 这个路径参不参与扫描。
 *
 * @param {string} file 仓库相对路径
 * @returns {boolean}
 */
export function isScannable(file) {
  if (SKIP_DIRS.some((d) => file.startsWith(d) || file.includes(`/${d}`))) {
    return false;
  }
  if (SKIP_TOP_LEVEL.has(file.split("/")[0] ?? "")) {
    return false;
  }
  if (/^CHANGELOG.*\.md$/.test(file)) {
    return false;
  }
  const dot = file.lastIndexOf(".");
  if (dot === -1) {
    return false;
  }
  return SCANNED_EXTENSIONS.includes(file.slice(dot));
}

/**
 * 提交信息里的**声明段**。
 *
 * 提交被 `git commit -m` / `-F` 直接写出来时，`Commit.isCommitMessage()` 的结论是
 * 「整份都算」（git 文档原话：如果它不符合任何规定形式，「remainder is considered to be
 * the commit message」）。所以这里的输入是 `%B` 的**全文** —— 标题行也算。
 *
 * 刻意**不**沿用 `check-commit-claims.mjs` 的「去掉 `#` 开头的行」：那条口径服务的是
 * `git commit` **编辑器**里的模板注释（`# 请为你的提交输入说明`），而 `%B` 读出来的
 * 历史上不会有那些行；反过来，本仓的提交信息经常用 `## Removed` / `## Fixed` 当段落
 * 标题，按 `#` 前缀整行丢掉会把最该判的那一行一起丢掉（#5419 的碎片正是 `## Removed`
 * 下面那一行列举）。
 *
 * @param {string} message 提交信息正文（`git log -1 --format=%B`）
 * @returns {string[]} 逐行
 */
function claimLines(message) {
  return message.split("\n").map((l) => l.trimEnd());
}

/**
 * 从提交信息里抽出「连带的退役声明」点名的那批路径（**只抽形状，不判事实**）。
 *
 * @param {string} message 提交信息正文（`git log -1 --format=%B`）
 * @returns {string[]} 去重后的路径清单
 */
export function extractRetireClaims(message) {
  const lines = claimLines(message);
  /** @type {Set<string>} */
  const out = new Set();
  for (const [index, line] of lines.entries()) {
    if (!RETIRE_LINE_RE.test(line)) {
      continue;
    }
    /* 相邻两行一起看：`- 覆盖率收集项与门槛同批退役（…）` 这种谓词在行尾、
     * 对象在括号里的形态，以及「上一行列举、这一行说同批退役」的形态，
     * 都靠这个窗口取到。**两行**是刻意的上界 —— 再宽就会把整段列举读成一条声称。
     *
     * ⚠️ 上一行若是**列表项的另一种口吻**（`- ` / `* ` / `+ ` 开头），说明它是**另一条**
     * 列举，不并进来。实测反例（#5419 自己的碎片）：`## Removed` 下面第一行列举了四份
     * 被删文件，`- ` 开头的第二行讲的是另一件事（覆盖率登记），两行一并就读成
     * 「那四份也该由第二行负责」——误报半边。 */
    const prev = lines[index - 1] ?? "";
    const window = /^\s*[-*+]\s/.test(prev) && /^\s*[-*+]\s/.test(line) ? line : `${prev}\n${line}`;
    for (const p of window.matchAll(PATH_IN_CLAIM_RE)) {
      out.add(p[0]);
    }
  }
  return [...out];
}

/**
 * 一次提交的 diff 名单，按 `A`（新增）/ `D`（删除）/ `R<score>`（改名）分好。
 *
 * 改名要单独收：改名的**旧路径**在树上同样不存在了，引用它的人一样会断 ——
 * #5419 那种纯删除之外，这是同一条诉求的第二种形态，不收就是把一半现场漏掉。
 *
 * @param {string} root
 * @param {string} commit
 * @returns {{added: string[], deleted: string[], renamedFrom: string[]} | null}
 */
export function commitPaths(root, commit) {
  /* `--no-renames` 刻意**不加**：要的正是 `R<score>` 那一行（旧路径 → 新路径）。
   * `-z` 让路径原样输出（不转义、不加引号），中文路径才认得出来。 */
  const out = git(root, [
    "-c",
    "core.quotePath=false",
    "show",
    "--name-status",
    "-z",
    "--format=",
    commit,
  ]);
  if (out === null) {
    return null;
  }
  const cells = out.split("\0").filter((c) => c !== "" && c !== "\n");
  const added = [];
  const deleted = [];
  const renamedFrom = [];
  for (let i = 0; i < cells.length; i++) {
    const status = cells[i]?.trim() ?? "";
    if (!status) {
      continue;
    }
    if (status.startsWith("R") || status.startsWith("C")) {
      const from = cells[i + 1];
      i += 2;
      if (status.startsWith("R") && from) {
        renamedFrom.push(from);
      }
      continue;
    }
    const file = cells[i + 1];
    i += 1;
    if (!file) {
      continue;
    }
    if (status.startsWith("D")) {
      deleted.push(file);
    } else if (status.startsWith("A")) {
      added.push(file);
    }
  }
  return { added, deleted, renamedFrom };
}

/**
 * 把一条 import 说明符解析成仓库内路径（去掉后缀、去掉 `/index`）。
 *
 * TS / bundler 的解析规则这里只取**够用的那一层**：相对说明符 + 显式后缀，
 * 或省略后缀。`~/` 按 `src/` 展开（与 `tests/test-mock-targets.test.ts` 同口径）。
 *
 * @param {string} spec 说明符原文
 * @param {string} fromFile 引用方在仓库内的路径
 * @returns {string | null} 仓库相对路径（无后缀）；解析不了回 `null`
 */
export function resolveSpecifier(spec, fromFile) {
  /**
   * @param {string} p
   * @returns {string}
   */
  const stripExt = (p) =>
    p.replace(/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, "").replace(/\/index$/, "");
  if (spec.startsWith("~/")) {
    return stripExt(`src/${spec.slice(2)}`);
  }
  if (!spec.startsWith(".")) {
    return null;
  }
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
  const parts = `${dir ? `${dir}/` : ""}${spec}`.split("/");
  /** @type {string[]} */
  const out = [];
  for (const part of parts) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return stripExt(out.join("/"));
}

/**
 * 行内**每一个**字符串字面量都当候选说明符 —— 再由 `resolveSpecifier()` 定它是不是
 * 相对路径。
 *
 * 刻意不做「只认 `from` / `import(` / `require(` 前缀」的收窄：`vi.mock("./x", …)`
 * 正是本仓用例里最常见的那一形（死 mock 门禁就为它而立），前缀收窄会把它整条漏掉 ——
 * 而 #5419 现场的第二处红恰恰是 `vi.mock("./hooks/use-model-overview", …)`。
 * 收窄在这里省不下什么（每行多试几次字符串比对），漏掉的代价却是一整类现场。
 */
const STRING_LITERAL_RE = /["'`](?<spec>[^"'`\n]+)["'`]/g;

/**
 * 一份文件对某条「已不存在的路径」的引用点（行号 + 那一行的形态）。
 *
 * 两种形态各判各的：import 说明符走 `resolveSpecifier`（说明符里常省后缀），
 * 路径字面量走**整条路径逐字出现**（`"src/a/b.ts"` 这种，覆盖率登记与门禁名单都是它）。
 *
 * @param {string} text 文件正文
 * @param {string} file 该文件在仓库内的路径
 * @param {string} target 已不存在的路径（仓库相对，带后缀）
 * @returns {{line: number, kind: "import" | "literal", text: string}[]}
 */
export function referencesIn(text, file, target) {
  const want = target.replace(/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, "");
  /* 后段形态：`studio/LocalComputeCard.tsx`、`hooks/use-model-overview.ts` ——
   * 注释与文档里点名一份文件时几乎都这么写（#5432 现场那两处就是纯文件名
   * `` `LocalComputeCard.tsx` ``）。**只认后两段**：再短（单段文件名）会与任何同名
   * 文件撞上，而误报的判据活不过一次评审（§11.18.4）。 */
  const segments = target.split("/").filter(Boolean);
  /* 注释里点一份文件时常见的是**两级或一级都出现**（`` `studio/x.ts` `` 与
   * `` `x.ts` ``），所以两段、一段**都认**。一段会不会误报：会（`index.ts` 这种同名
   * 遍地都是），所以这一段只判「那一行里确实有这个字面量」，且**被删的文件本身
   * 在这一批里真的删了**（`auditBatch` 已收窄到那几条）—— 再把同名误报挡在
   * `isScannable()` 与「只报文件 + 行号、让看的人自己核」这两道后面。 */
  const tail = segments.length >= 2 ? segments.slice(-2).join("/") : target;
  const basename = segments.at(-1) ?? target;
  /**
   * 这个说明符是否指向被删的那份文件（整条路径、它的后两段，或**已去后缀的同一个**）。
   *
   * @param {string | null} spec
   * @returns {boolean}
   */
  const pointsAt = (spec) =>
    spec === target || spec === tail || spec === want || spec === want.slice(want.indexOf("/") + 1);
  const lines = text.split("\n");
  /** @type {{line: number, kind: "import" | "literal", text: string}[]} */
  const hits = [];
  for (const [index, line] of lines.entries()) {
    /* **注释行不算引用**。这一条不是洁癖：判据自己的文件头就要举 `src/a/b.ts` 这样的
     * 例子（不举就说不清句式），而不排除注释会让**判据自己成为那份文件的引用方** ——
     * 实测把 `claimed-file-retirement.mjs` 自己的三行注释报成了 `src/b.ts` 的残余引用。
     * 判的是「谁还**用**着它」，不是「谁在**说**它」。 */
    if (/^\s*(?:\/\/|\/?\*)/.test(line)) {
      continue;
    }
    /* 快筛：整行既没有目标路径的字面量、也没有相对 / `~/` 形态的字符串时直接跳过
     * （不然每个文件每一行都要跑一遍正则，代价与被扫文件数成正比）。 */
    if (
      !line.includes(target) &&
      !line.includes(tail) &&
      !line.includes(basename) &&
      !/["'`]\.{1,2}\//.test(line) &&
      !/["'`]~\//.test(line)
    ) {
      continue;
    }
    if (line.includes(target)) {
      hits.push({ line: index + 1, kind: "literal", text: line.trim() });
      continue;
    }
    /* 后段形态的两个常见出处：反引号里的路径（注释 / 文档）与字符串字面量
     * （门禁名单、覆盖率登记）。 */
    if (line.includes(tail) || line.includes(basename)) {
      hits.push({ line: index + 1, kind: "literal", text: line.trim() });
      continue;
    }
    for (const m of line.matchAll(STRING_LITERAL_RE)) {
      const spec = m.groups?.["spec"];
      if (!spec) {
        continue;
      }
      if (pointsAt(resolveSpecifier(spec, file)) || pointsAt(spec.replace(/^\.\//, ""))) {
        hits.push({ line: index + 1, kind: "import", text: line.trim() });
        break;
      }
    }
  }
  return hits;
}

/**
 * 一次提交上「声称退役的连带动作 ⇄ 那棵树的引用事实」。
 *
 * @typedef {object} RetirementRow
 * @property {string} target 被删 / 改名走了的路径
 * @property {Array<{file: string, line: number, kind: "import" | "literal", text: string}>} hits
 */

/**
 * 某条路径在**这一版树**里还有多少处引用。
 *
 * ── 为什么不用 `git grep` ─────────────────────────────────────────────
 *
 * 第一版用的是 `git grep -n -I -F -z -- <target> <rev>`，实测撞了两件事，
 * 两件都会**静默把读数变成空**：
 *
 *   ① `-z` 与 `-n` 的正文**不是三个独立字段**（`<path>:<rev>:<lineno>\0<contents>`，
 *      行号是嵌在前缀里的、不是独立字段），按 `<path>\0<lineno>\0<contents>` 三段切，
 *      切出来的是「下一条记录的路径」——每一条都会被读成「路径不对，跳过」；
 *   ② 以 `./` / `src/` 这类**含斜杠或点**的串开头时，`--no-color` 之后的 `-e` 之外的
 *      位置一个都可能被当成 pathspec（`git grep -F -e "c.ts" HEAD` 在这台机器的
 *      git 2.39 上直接退 1 且零输出）。
 *
 * 改用这里本来就有的那份实现：`git ls-tree` 拿这一版的**文件清单** →
 * `git cat-file --batch` **一次进程**批量取 blob → 逐个跑 `referencesIn()`。
 * 路径与正文都不经过 git 的格式化层，① ② 两族坑一次都碰不到；而且「一份文件最多
 * 报几处」这类收敛逻辑只有一份出处（`referencesIn()`），不会与按行判的那条路漂开。
 *
 * @param {string} root
 * @param {string} rev
 * @param {string} target 已不存在的路径（仓库相对，带后缀）
 * @returns {Array<{file: string, line: number, kind: "import" | "literal", text: string}>}
 */
function referencesAt(root, rev, target) {
  const listing = git(root, ["-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", rev]);
  /** @type {Array<{file: string, line: number, kind: "import" | "literal", text: string}>} */
  const hits = [];
  if (listing === null) {
    return hits;
  }
  const files = listing
    .split("\n")
    .map((l) => l.trim())
    .filter((f) => f !== "" && isScannable(f));
  if (files.length === 0) {
    return hits;
  }
  /* `--batch` 一次进程取回全部 blob：每个文件一段
   * `<sha> blob <size>\n<contents>\n`，请求表与返回**逐条对应**（同序）。 */
  const batch = gitBytes(
    root,
    ["-c", "core.quotePath=false", "cat-file", "--batch"],
    `${files.map((f) => `${rev}:${f}`).join("\n")}\n`,
  );
  if (batch === null) {
    return hits;
  }
  /* 按**字节**走：`<sha> blob <size>\n` 的 `<size>` 是字节数，正文后面紧跟一个 `\n`，
   * 然后才是下一条的头部。用 Buffer 全程不下译，最后才逐段 `toString("utf8")`。 */
  let cursor = 0;
  for (const file of files) {
    const nl = batch.indexOf(0x0a, cursor);
    if (nl === -1) {
      break;
    }
    const header = batch.subarray(cursor, nl).toString("utf8");
    if (header.endsWith("missing")) {
      /* 取不到这一份（子模块 / 缺失对象）⇒ 跳过它，不把缺口读成「零引用」。 */
      cursor = nl + 1;
      continue;
    }
    const size = Number(header.split(" ").at(-1));
    if (!Number.isFinite(size)) {
      /* 头部读不懂 = 这一路解析退化了：**停下来**，不拿半份读数冒充结论。 */
      break;
    }
    const text = batch.subarray(nl + 1, nl + 1 + size).toString("utf8");
    cursor = nl + 1 + size + 1;
    /* `referencesIn()` 交回的是「行号 + 那一行」，**它不知道自己在哪个文件里**
     * （脚本入口那条路是逐文件调它的）—— 这里补上文件，报错行才指得到地方。 */
    for (const hit of referencesIn(text, file, target)) {
      hits.push({ file, ...hit });
    }
  }
  return hits;
}

/**
 * 一批提交逐笔核对：**声称退役**的路径 ⇄ **这一批终态树**上的残余引用。
 *
 * ⚠️ 这一格刻意只覆盖「删掉的那一份」：**新加的**一侧不判 —— 拆成两个文件属于
 * 实现自由，判它会误报一片（§11.18.4）。这也正是 #5419 那类现场的全部。
 *
 * @param {string} root 仓库根
 * @param {string[]} commits 这一批（旧 → 新，`git log --reverse` 的顺序）
 * @returns {{rows: RetirementRow[], factsOk: boolean}}
 */
export function auditBatch(root, commits) {
  /** @type {Map<string, string>} */
  const claimed = new Map();
  for (const commit of commits) {
    const message = git(root, ["log", "-1", "--format=%B", commit]);
    if (message === null) {
      return { rows: [], factsOk: false };
    }
    const paths = commitPaths(root, commit);
    if (paths === null) {
      return { rows: [], factsOk: false };
    }
    const gone = new Set([...paths.deleted, ...paths.renamedFrom]);
    for (const written of extractRetireClaims(message)) {
      /* 声明点名的路径必须**真的被这一批删过**：没被删过它就不是「退役」，
       * 只可能是叙述里提到的一个还活着的路径 —— 那一条不构成声称。 */
      for (const target of suffixMatches(written, gone)) {
        if (!claimed.has(target)) {
          claimed.set(target, commit);
        }
      }
    }
  }
  if (claimed.size === 0) {
    return { rows: [], factsOk: true };
  }
  /* 判的是**这一批的终态**（`commits` 最后一个 = HEAD）。 */
  const rev = commits.at(-1);
  if (!rev) {
    return { rows: [], factsOk: true };
  }
  /** @type {RetirementRow[]} */
  const rows = [];
  for (const target of claimed.keys()) {
    const hits = referencesAt(root, rev, target);
    if (hits.length > 0) {
      rows.push({ target, hits });
    }
  }
  return { rows, factsOk: true };
}

/** @param {string[]} argv */
function main(argv) {
  const args = argv.filter((a) => !a.startsWith("--"));
  const spec = args[0] ?? "HEAD";
  const root = process.cwd();
  if (!git(root, ["rev-parse", "--is-inside-work-tree"])) {
    process.stderr.write("[retirement] 当前目录不是 git 检出\n");
    return 2;
  }
  const listing = spec.includes("..")
    ? git(root, ["log", "--reverse", "--format=%H", spec])
    : git(root, ["rev-parse", spec]);
  if (listing === null) {
    process.stderr.write(`[retirement] 取不到要审的提交：「${spec}」\n`);
    return 2;
  }
  const commits = listing
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (commits.length === 0) {
    writeStdout(`[retirement] 「${spec}」里没有提交 —— 无可审，**不是判过**\n`);
    return 0;
  }
  const { rows, factsOk } = auditBatch(root, commits);
  if (!factsOk) {
    process.stderr.write("[retirement] 取不到提交信息 / diff 名单 —— 没跑起来\n");
    return 2;
  }
  if (rows.length === 0) {
    writeStdout(`[retirement] ${commits.length} 笔提交里没有「声称退役而树上还引着」的残留\n`);
    return 0;
  }
  process.stderr.write(
    `[retirement] ${rows.length} 条声称退役的路径在这棵树里还有引用（规范 §11.23.5）：\n`,
  );
  for (const row of rows) {
    process.stderr.write(`  · ${row.target}\n`);
    for (const hit of row.hits.slice(0, MAX_HITS_PER_FILE)) {
      process.stderr.write(`      ${hit.file}:${hit.line}  ${hit.text}\n`);
    }
    if (row.hits.length > MAX_HITS_PER_FILE) {
      process.stderr.write(`      …… 另有 ${row.hits.length - MAX_HITS_PER_FILE} 处\n`);
    }
  }
  return 1;
}

/* 直接跑才进 `main`：被 `check-commit-claims.mjs` import 时不执行任何动作。 */
if (process.argv[1]?.endsWith("claimed-file-retirement.mjs")) {
  process.exitCode = main(scriptArgs());
}
