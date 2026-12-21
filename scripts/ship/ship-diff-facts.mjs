/**
 * ship-diff-facts.mjs —— 「本次 diff 的现场读数」：**豁免增量**与**规模**（纯函数，零依赖）。
 *
 * 两处消费、一份实现（硬规则 24）：
 *   · `scripts/ship/ship-pull-body.mjs` 的 `buildPullBody`：把读数写进 PR 正文的自动事实段；
 *   · `scripts/gates/check-exemption-growth.cjs`：豁免净增 > 0 而提交信息里没有单号 ⇒ 红。
 *
 * 口径写在唯一的地方（这里）：
 *   · 「新增行」= `git diff --unified=0` 里以 `+` 开头、且不是 `+++ ` 文件头的行；「删除行」同理 `-`。
 *     `+++ b/<path>` 换文件时记下路径 —— 规模统计要按文件跳过锁文件与生成物。
 *   · 豁免标记按族计（族名 ⇄ 正则只在下表）：
 *       oxlint-disable 指令（含 -next-line / -line）、`@ts-nocheck`、
 *       跳过 / 待办调用（`.skip` 一族，带括号）、`catch-ignore` 标记、`coverage-exempt` 标记。
 *   · 规模不含锁文件（`pnpm-lock.yaml`）与生成物（`docs/generated/`、`docs/api/`）。
 *   · 「带单号」= 提交信息 / PR 正文里出现 `#<数字>` / `对应单：<数字>` / `单号 <数字>` /
 *     `ISSUE #<数字>` 之一 —— 纯文本判定，不判单子内容（同 `check-commit-claims.mjs` 的边界）。
 */

/** 不计入规模的路径（锁文件与生成物）。 */
const SCALE_EXCLUDES = [/^pnpm-lock\.yaml$/, /^docs\/generated\//, /^docs\/api\//];

/** 豁免标记的族表：族名 → 逐行计数用的全局正则。 */
export const EXEMPTION_FAMILIES = [
  /* 指令形态 = 前缀之后跟着规则名（[a-z@] 起）—— 文档里写「oxlint-disable 指令」这种散文不算。 */
  { name: "oxlint-disable 指令", re: /\boxlint-disable(?:-next-line|-line)?[ \t]+[a-z@][\w@/-]*/g },
  /* 必须是注释里的指令（// 或 /* 之后）—— 字符串里提到这个词不算。 */
  { name: "@ts-nocheck", re: /(?:\/\/|\/\*)[ \t]*@ts-nocheck\b/g },
  { name: "skip / skipIf / runIf / todo 调用", re: /\.(?:skip|skipIf|runIf|todo)\(/g },
  { name: "catch-ignore 标记", re: /catch-ignore\s*:/g },
  { name: "coverage-exempt 标记", re: /coverage-exempt\s*:/g },
];

/**
 * 逐行拆 diff：`+` 行与 `-` 行各归各的计数，并带出所在文件（供规模跳过锁文件 / 生成物）。
 *
 * @param {string} diffText `git diff --unified=0 --no-color` 的输出
 * @returns {{ rows: Array<{ plus: boolean, file: string, text: string }> }}
 */
function diffRows(diffText) {
  /** @type {Array<{ plus: boolean, file: string, text: string }>} */
  const rows = [];
  let file = "";
  for (const raw of String(diffText).split(/\r?\n/)) {
    if (raw.startsWith("+++ ")) {
      const p = raw.slice(4).trim();
      file = p.startsWith("b/") ? p.slice(2) : p;
      continue;
    }
    if (raw.startsWith("--- ") || raw.startsWith("@@") || raw.startsWith("diff --git")) {
      continue;
    }
    if (raw.startsWith("+")) {
      rows.push({ plus: true, file, text: raw.slice(1) });
    } else if (raw.startsWith("-")) {
      rows.push({ plus: false, file, text: raw.slice(1) });
    }
  }
  return { rows };
}

/**
 * 豁免增量：按族给出 新增 / 删除 / 净增。
 *
 * @param {string} diffText
 * @returns {{ rows: Array<{ name: string, plus: number, minus: number, net: number }>, totalNet: number }}
 */
export function exemptionDelta(diffText) {
  const rows = EXEMPTION_FAMILIES.map((f) => ({ name: f.name, plus: 0, minus: 0, net: 0 }));
  const byName = new Map(rows.map((r) => [r.name, r]));
  for (const row of diffRows(diffText).rows) {
    for (const f of EXEMPTION_FAMILIES) {
      const hits = (row.text.match(f.re) ?? []).length;
      if (hits === 0) {
        continue;
      }
      const slot = byName.get(f.name);
      if (!slot) {
        continue;
      }
      if (row.plus) {
        slot.plus += hits;
      } else {
        slot.minus += hits;
      }
    }
  }
  let totalNet = 0;
  for (const r of rows) {
    r.net = r.plus - r.minus;
    totalNet += r.net;
  }
  return { rows, totalNet };
}

/**
 * 规模：改动文件数 + 新增 / 删除行数（**不含**锁文件与生成物）。
 *
 * @param {string} diffText
 * @returns {{ files: number, plus: number, minus: number }}
 */
export function scaleFacts(diffText) {
  const files = new Set();
  let plus = 0;
  let minus = 0;
  for (const row of diffRows(diffText).rows) {
    if (!row.file || SCALE_EXCLUDES.some((re) => re.test(row.file))) {
      continue;
    }
    files.add(row.file);
    if (row.plus) {
      plus += 1;
    } else {
      minus += 1;
    }
  }
  return { files: files.size, plus, minus };
}

/**
 * 一次 diff 的两份读数。
 * @param {string} diffText
 * @returns {{ exemption: ReturnType<typeof exemptionDelta>, scale: ReturnType<typeof scaleFacts> }}
 */
export function diffFacts(diffText) {
  return { exemption: exemptionDelta(diffText), scale: scaleFacts(diffText) };
}

/**
 * 文字里有没有一个「单号」（`#N` / `对应单：N` / `单号 N` / `ISSUE #N` / `ISSUE N`）。
 * 纯文本、零网络、不判单子内容；日期（`2026-12-21`）不算 —— 号前要有 `#` / `对应单` / `单号` / `ISSUE` 标记。
 *
 * @param {string} text
 * @returns {boolean}
 */
export function hasIssueRef(text) {
  const s = String(text);
  return (
    /(?:^|[^\w])[#＃]\d{2,}\b/.test(s) ||
    /(?:对应单|单号|关联单)\s*[:：]?\s*[#＃]?\d{2,}\b/.test(s) ||
    /ISSUE\s*[#＃]?\d{2,}\b/i.test(s)
  );
}
