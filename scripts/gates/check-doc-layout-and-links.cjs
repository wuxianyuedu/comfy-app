#!/usr/bin/env node
/**
 * check-doc-layout-and-links.cjs — 文档里的「产物路径布局」与「相对链接」两条判据
 *
 * 拆出来的理由与 `check-doc-gate-refs.cjs` 同一条：这两条判的既不是「硬编码值 / 端口」
 * （`check-doc-references.cjs` 那一半），也不是「文档怎么引用门禁」—— 合住一份文件
 * 会越过 §12.6 R5 的 900 行硬闸。
 *
 * 两条判据的形状都是**字面量对登记值 / 对文件系统**，没有启发式：
 *
 *  1. `checkArtifactLayoutFacts()` —— 文档里出现 `generated/<X>/…` 形态的路径字面量时，
 *     `<X>` 必须是产物布局的第一段（`generated/<mediaType>/<模型名>/<modeCode>/<taskId>/`
 *     里的媒体类型段）或一个**固定子层**（`materials` / `assets` / `character-library` /
 *     `films`），或者是不具名的占位符（`<媒体类型>` / `<mediaType>`）。
 *     权威源是 `src/lib/media/output-layout.ts` 的形状与 `src/lib/media/output-paths.ts`
 *     的子层根函数（提取见 `doc-facts.cjs` 的 `extractArtifactLayout()`）。
 *     旧布局 `generated/projects/<projectId>/<taskId>` 正是被这条拦下的：projectId 早已
 *     不进路径，而文档里那几处旧写法一直在（读者照着它去找文件，找不到时先怀疑自己）。
 *
 *  2. `checkRelativeDocLinks()` —— 文档里的**相对 markdown 链接**必须解析到一个存在的
 *     文件（`#fragment` 之前那段）。这一条此前只有 AGENTS.md 有（`checkAgentsMdPaths`），
 *     SCOPED_DOCS 一份都没有：`docs/product/*.md` 里 3 处 `guides/codefilm-usage.md`
 *     （从 `docs/product/` 出发应写作 `../guides/…`）就这么留着，页面上的链接是死的。
 *
 *  3. `checkScriptsReadmeCoverage()` —— `scripts/README.md` 的目录导航必须覆盖磁盘现状
 *     （顶层入口 / 域子目录 / 隐藏台账三类，且导航表里不许留着已删目录的死行）。
 *     它判的是「导航这份索引 ⇄ 脚本目录这棵树」，与上面两条同族：都是**字面量对文件系统**，
 *     都是「有人照着这份文档做事，而文档早就不对了」这一族漂移。
 *
 * 调用约定：三条入口都往传入的 `problems` 数组里 `push`。
 */
const fs = require("node:fs");
const path = require("node:path");
const { SCOPED_DOCS, FACTS, readText, exists } = require("../docs/doc-facts.cjs");
const { readdirForScan } = require("./gate-scan-read.cjs");

/** 链接/路径判据的跳过清单：与文档正文无关的「引用形态」。 */
const SKIP_LINK_TARGET_RE = /^(?:[a-z]+:\/\/|#|mailto:)/i;

/**
 * 从一行里抠出「`generated/<X>/…` 形态的路径字面量」的 `<X>`。
 *
 * 只认**反引号内**与**markdown 链接目标之外**的形态太窄 —— 文档里这两种写法都出现过；
 * 这里认整行里的字面量，而把「不是路径」的形态排除掉：
 *   · `generated/...`（省略号占位）与 `generated/*.json` / `generated/**`（通配）；
 *   · `generated/[...path]`（Next 路由段写法，它是 URL 不是磁盘路径）；
 *   · `<媒体类型>` / `<mediaType>` 这种占位符（两级写法都合法，判据认两者）。
 */
/** @param {string} line */
function artifactFirstSegmentsOf(line) {
  const out = [];
  for (const m of line.matchAll(/(?<![\w./-])generated\/(?<rest>[^\s`"'“”），。、；;]+)/g)) {
    const rest = m.groups?.["rest"] ?? "";
    const first = rest.split("/")[0] ?? "";
    if (first === "") {
      continue;
    }
    out.push({ first, raw: `generated/${rest}` });
  }
  return out;
}

/** 这一段是不是「不具名占位符」（`<媒体类型>` / `<mediaType>` / `<taskId>` …）。 */
/** @param {string} seg */
function isPlaceholderSegment(seg) {
  return /^<[^>]+>$/.test(seg);
}

/** 这一段是不是「通配 / 省略 / 路由段」形态（不判）。 */
/** @param {string} seg */
function isUnconstrainedSegment(seg) {
  return seg === "..." || /[*?{[]/.test(seg) || seg.startsWith("[");
}

/**
 * 第 1 条：文档里的 `generated/<X>/…` 首段必须是布局首段（媒体类型）或固定子层。
 *
 * 判据对每个 SCOPED_DOCS 文档逐行扫。命中旧布局（`legacySubdirs`）时话术额外点出
 * 「projectId 不进路径」这半句 —— 那是这次立的这族漂移里最典型的一形。
 */
/** @param {string[]} problems */
function checkArtifactLayoutFacts(problems) {
  const fact = FACTS.find((f) => f.key === "artifact.layout");
  if (!fact) {
    problems.push("文档引用判据：FACTS 里缺 artifact.layout（判据自己的登记面）");
    return;
  }
  /** @type {any} */
  let layout;
  try {
    if (typeof fact.extract !== "function") {
      problems.push("artifact.layout 缺 extract()");
      return;
    }
    layout = fact.extract();
  } catch (error) {
    problems.push(
      `无法提取 artifact.layout（${error instanceof Error ? error.message : String(error)}）`,
    );
    return;
  }
  const allowed = new Set([...layout.sublayers, ...layout.legacySubdirs]);
  const legacy = new Set(layout.legacySubdirs);
  for (const doc of SCOPED_DOCS) {
    if (!exists(doc)) {
      continue;
    }
    const lines = readText(doc).split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const { first, raw } of artifactFirstSegmentsOf(line)) {
        if (isPlaceholderSegment(first) || isUnconstrainedSegment(first)) {
          continue;
        }
        if (allowed.has(first)) {
          if (!legacy.has(first)) {
            continue;
          }
          problems.push(
            `[${doc}:L${i + 1}] 产物路径 \`${raw}\` 用的是**旧布局**（\`${layout.root}/${first}/…\`）—— ` +
              `当前布局是 \`${layout.root}/<媒体类型>/<模型名>/<模式码>/<taskId>/\`（项目归属留在 \`task.projectId\`，` +
              `不进路径），固定子层只有 ${layout.sublayers.join(" / ")}。见 docs/reference-facts.md 的 artifact.layout。`,
          );
          continue;
        }
        problems.push(
          `[${doc}:L${i + 1}] 产物路径 \`${raw}\` 的首段 \`${first}\` 不是布局登记值 —— ` +
            `允许：布局首段（媒体类型，占位写法 \`${layout.root}/<媒体类型>/…\`）或固定子层 ` +
            `${layout.sublayers.join(" / ")}。见 docs/reference-facts.md 的 artifact.layout。`,
        );
      }
    });
  }
}

/**
 * 第 2 条：文档里的相对 markdown 链接必须指向存在的文件。
 *
 * 扫的面 = SCOPED_DOCS（standards / guides / product）。跳过：
 *   · 外部 URL / 锚点 / mailto；
 *   · 反引号里的「代码示例」（先剥掉行内反引号内容 —— 判的是链接不是示例）；
 *   · 代码围栏（``` 之间的行）；
 *   · 带 `<占位符>` / `{{占位符}}` 的形态（不是真链接）。
 *
 * 判的是 `#fragment` **之前**那一段（锚点存在性不在本条量程内：slug 由标题派生，
 * 与文件存在性不是一件事）。解析基准是**该文档所在目录** —— 这正是 3 处断链的成因：
 * `docs/product/*.md` 里写 `guides/…` 是本目录下的 `docs/product/guides/…`，写错。
 */
/** @param {string[]} problems */
function checkRelativeDocLinks(problems) {
  for (const doc of SCOPED_DOCS) {
    if (!exists(doc)) {
      continue;
    }
    const lines = readText(doc).split(/\r?\n/);
    let fenced = false;
    lines.forEach((line, i) => {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        return;
      }
      if (fenced) {
        return;
      }
      const text = line.replaceAll(/`[^`]*`/g, "");
      for (const m of text.matchAll(/!?\[[^\]]*\]\((?<target>[^)\s]+)\)/g)) {
        const target = m.groups?.["target"] ?? "";
        if (target === "" || SKIP_LINK_TARGET_RE.test(target)) {
          continue;
        }
        if (target.includes("<") || target.includes("{{") || target.includes("%")) {
          continue;
        }
        const noFrag = target.split("#")[0] ?? "";
        if (noFrag === "" || noFrag === "...") {
          continue;
        }
        const abs = path.resolve(path.dirname(doc), noFrag);
        if (!exists(path.relative(process.cwd(), abs))) {
          problems.push(
            `[${doc}:L${i + 1}] 相对链接 \`${target}\` 指向的文件不存在（按文档所在目录解析为 ` +
              `${path.relative(process.cwd(), abs)}）。从 \`${path.dirname(doc)}/\` 出发，` +
              `指到上一级要写 \`../…\`；已删除的文件请改指现存的那一份。`,
          );
        }
      }
    });
  }
}

/* ── 第 3 条：`scripts/README.md` 的目录导航必须覆盖磁盘现状 ────────────────
 *
 * 立案现场：那份导航是工程脚本目录的唯一入口，而它靠人记得回来改 —— 新增一个域子目录
 * （或一批顶层入口、一份新的隐藏台账）之后导航照旧，按它找东西的人拿到的是错的信息，
 * 而没有任何判据会红。「份数为约数」那句免责更是把漂移合法化了。
 *
 * 三向都判（**按磁盘现算**，不认文档里的约数）：
 *   ① 顶层入口：`scripts/` 下每个文件（`README.md` 除外）都要在导航里以 `` `文件名` `` 被点名；
 *   ② 域子目录：`scripts/` 下每个子目录都要以 `` `目录名/` `` 被点名；**反向也判** ——
 *      导航表首列里列着的目录必须真实存在（删目录后留着那一行是假导航）；
 *   ③ 隐藏台账：`scripts/**` 下点开头的文件（门禁的对账对象）都要被点名。
 *
 * 只做字符串 + 文件系统两件事（零子进程、零网络），与同文件那两条同量级。
 */

/** 导航文档的落点（它不在 SCOPED_DOCS 里：那套判的是规范正文的值类引用）。 */
const SCRIPTS_README = "scripts/README.md";

/**
 * 递归列出 `scripts/` 下的文件与目录（相对 `scripts/` 的 POSIX 路径）。
 *
 * 读目录走 `readdirForScan()`（共享件）：工作树在扫描期间不是静止的，裸 `readdirSync`
 * 撞上并发的条目消失会带着 Node 栈崩掉，而那句报错一个字都不指向本次改动。
 */
/** @param {string} dir @param {string} prefix @param {{files: string[], dirs: string[]}} out */
function walkScriptsDir(dir, prefix, out) {
  const entries = readdirForScan(dir);
  if (entries === null) {
    return;
  }
  for (const e of entries) {
    const rel = prefix === "" ? e.name : `${prefix}/${e.name}`;
    if (e.isDirectory()) {
      /* 生成的缓存目录不是导航对象：`__pycache__`（Python 探针跑完留下的字节码缓存）
       * 与点开头的本机作业目录（门禁探针 / 临时树）都不是脚本族的落点 —— 跳过它们，
       * 否则「导航要登记每一个目录」会被机上一个临时目录变成误报。与
       * `check-gate-executors.cjs` 枚举 `scripts/**` 时同一条口径。 */
      if (e.name === "__pycache__" || e.name.startsWith(".") || e.name === "node_modules") {
        continue;
      }
      out.dirs.push(rel);
      walkScriptsDir(path.join(dir, e.name), rel, out);
    } else if (e.isFile()) {
      out.files.push(rel);
    }
  }
}

/**
 * 磁盘侧现算的三类对象。读不到扫描面时**抛出**（调用方记成问题，不当成「没有缺口」）。
 * @param {string} scriptsRoot `scripts/` 的绝对路径
 * @returns {{topFiles: string[], domainDirs: string[], hiddenFiles: string[]}}
 */
function scriptsTreeEntries(scriptsRoot) {
  /** @type {{files: string[], dirs: string[]}} */
  const out = { files: [], dirs: [] };
  walkScriptsDir(scriptsRoot, "", out);
  return {
    topFiles: out.files.filter((f) => !f.includes("/") && f !== "README.md").sort(),
    domainDirs: [...new Set(out.dirs.filter((d) => !d.includes("/")))].sort(),
    hiddenFiles: out.files.filter((f) => (f.split("/").pop() ?? "").startsWith(".")).sort(),
  };
}

/**
 * 导航「域子目录」表首列登记的目录名（`` | `gates/` | … `` 那一格）。
 * 只认行首那格：散文里的 `` `renderer/blender/` `` 是别的基准，逐条解析会误伤。
 * @param {string} readme 导航全文
 * @returns {string[]}
 */
function tableDirsOf(readme) {
  const out = new Set();
  for (const line of readme.split(/\r?\n/)) {
    const m = /^\|\s*`(?<dir>[^`]+)\/`/.exec(line);
    const dir = m?.groups?.["dir"] ?? "";
    if (dir !== "" && !dir.includes("/")) {
      out.add(dir);
    }
  }
  return [...out];
}

/**
 * 纯判定：导航文本 ⇄ 磁盘现状的差集（不碰文件系统，便于喂夹具）。
 * @param {{readme: string, entries: {topFiles: string[], domainDirs: string[], hiddenFiles: string[]}, tableDirs: string[]}} input
 * @returns {string[]} 问题清单（空 = 覆盖完整）
 */
function judgeScriptsReadmeCoverage({ readme, entries, tableDirs }) {
  const problems = [];
  const mentioned = (/** @type {string} */ token) => readme.includes(`\`${token}\``);
  for (const name of entries.topFiles) {
    if (!mentioned(name)) {
      problems.push(
        `[${SCRIPTS_README}] 顶层入口 \`scripts/${name}\` 没在这份导航里被点名 —— ` +
          "顶层只放单件入口、每份都要在「顶层单件入口」一节登记；补一行再提交",
      );
    }
  }
  for (const dir of entries.domainDirs) {
    if (!mentioned(`${dir}/`)) {
      problems.push(
        `[${SCRIPTS_README}] 域子目录 \`scripts/${dir}/\` 没在「域子目录」表里登记 —— ` +
          "新目录漏登记 = 按导航找东西的人看不见它（判据按磁盘现算，不认「份数为约数」）",
      );
    }
  }
  for (const rel of entries.hiddenFiles) {
    const base = rel.split("/").pop() ?? "";
    if (!mentioned(base)) {
      problems.push(
        `[${SCRIPTS_README}] 隐藏台账 \`scripts/${rel}\` 没在「隐藏台账」一节被点名 —— ` +
          "点开头的文件是门禁的对账对象（别手改），不登记就只剩人的记忆",
      );
    }
  }
  for (const dir of tableDirs) {
    if (!entries.domainDirs.includes(dir)) {
      problems.push(
        `[${SCRIPTS_README}] 导航表里列着 \`${dir}/\`，但磁盘上已经没有这个目录 —— ` +
          "删目录 / 改名后把那一行一并摘掉（导航里的死行与死链接是一回事）",
      );
    }
  }
  return problems;
}

/**
 * 判据入口：读导航 + 现算磁盘，把差集写进 `problems`。
 * @param {string[]} problems @param {string} [root] 仓库根
 */
function checkScriptsReadmeCoverage(problems, root = process.cwd()) {
  const readmeAbs = path.join(root, SCRIPTS_README);
  if (!fs.existsSync(readmeAbs)) {
    problems.push(`缺少 ${SCRIPTS_README}（scripts 目录导航），无法核对覆盖`);
    return;
  }
  const scriptsRoot = path.join(root, "scripts");
  if (!fs.existsSync(scriptsRoot)) {
    problems.push(`[${SCRIPTS_README}] 扫描根 \`scripts/\` 不存在 —— 判据没跑成不等于「覆盖完整」`);
    return;
  }
  let entries;
  try {
    entries = scriptsTreeEntries(scriptsRoot);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    problems.push(`[${SCRIPTS_README}] 读不到 scripts/ 目录与导航做比对：${reason}`);
    return;
  }
  const readme = fs.readFileSync(readmeAbs, "utf8");
  problems.push(...judgeScriptsReadmeCoverage({ readme, entries, tableDirs: tableDirsOf(readme) }));
}

module.exports = {
  checkArtifactLayoutFacts,
  checkRelativeDocLinks,
  checkScriptsReadmeCoverage,
  judgeScriptsReadmeCoverage,
  scriptsTreeEntries,
  tableDirsOf,
};
