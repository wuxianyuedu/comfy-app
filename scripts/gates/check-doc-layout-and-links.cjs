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
 * 调用约定：两条入口都往传入的 `problems` 数组里 `push`。
 */
const path = require("node:path");
const { SCOPED_DOCS, FACTS, readText, exists } = require("../docs/doc-facts.cjs");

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

module.exports = { checkArtifactLayoutFacts, checkRelativeDocLinks };
