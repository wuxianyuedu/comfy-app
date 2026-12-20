/**
 * 一条候选（**候选，不是判决**）。
 *
 * 这个 typedef 住在**产出它的那一层**（探针层），机制层与事实层都从这儿引用 ——
 * 免得同一份形状在三个文件里各抄一遍（抄一份就多一处会漂的地方）。
 * @typedef {object} Candidate
 * @property {string} rule 规则 id
 * @property {"P0" | "P1" | "P2"} level 建议级别（§3.16.3 的口径）
 * @property {string} basis 判据出处（规范条文 / 章节号）
 * @property {string} file
 * @property {number} line
 * @property {string} evidence 当场证据（那一处的样子）
 * @property {string} fix 建议修法
 */

/**
 * 剥注释，但**保留行数与偏移**（注释内容换成空格，换行留着）。
 *
 * 为什么不用 `tests/helpers/strip-comments.ts` 那份：它把块注释整段丢掉
 * （含块内的换行）⇒ 之后的行号全部漂移，而本工具的候选必须指到**原文那一行**
 * （提单正文要写 `文件:行`）。机器读数那一侧仍用仓库那份（它只数命中、不报行号）。
 *
 * @param {string} src
 * @returns {string}
 */
function stripCommentsKeepLines(src) {
  let out = "";
  let inBlock = false;
  let quote = "";
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i] ?? "";
    const next = src[i + 1] ?? "";
    if (inBlock) {
      if (c === "*" && next === "/") {
        inBlock = false;
        out += "  ";
        i += 1;
        continue;
      }
      out += c === "\n" ? "\n" : " ";
      continue;
    }
    if (quote) {
      out += c;
      if (c === "\\") {
        out += src[i + 1] ?? "";
        i += 1;
        continue;
      }
      if (c === quote) {
        quote = "";
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === "/" && next === "*") {
      inBlock = true;
      out += "  ";
      i += 1;
      continue;
    }
    if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") {
        out += " ";
        i += 1;
      }
      i -= 1;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * 一个开标签里**顶层**的属性文本（花括号里的嵌套内容整段丢掉）。
 *
 * 为什么必须分层：`action={ <Button variant="outline">…</Button> }` 里，
 * `variant="outline"` 是**按钮的**属性，不是 `<EmptyState>` 的；
 * 直接在整段标签文本里找 `variant=` 会读到嵌套值 —— 实测把 `variant="error"`
 * 的错误块读成了 `outline`（于是「错误块有 description 与 action」被判成「都缺」）。
 * @param {string} tagText
 * @returns {string}
 */
function topLevelAttributes(tagText) {
  let depth = 0;
  let quote = "";
  let out = "";
  for (const ch of tagText) {
    if (quote) {
      if (depth === 0) {
        out += ch;
      }
      if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      if (depth === 0) {
        out += ch;
      }
      continue;
    }
    if (ch === "{") {
      depth += 1;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      continue;
    }
    if (depth === 0) {
      out += ch;
    }
  }
  return out;
}

module.exports = { stripCommentsKeepLines, topLevelAttributes };
