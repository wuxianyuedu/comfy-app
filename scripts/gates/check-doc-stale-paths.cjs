#!/usr/bin/env node
/**
 * check-doc-stale-paths.cjs — 文档里「确定过期」的代码落点（`pnpm doc:check` 的一族）
 *
 * ## 它补的那一格
 *
 * `doc:check` 此前判的是「登记过的事实 / 裸值 / 相对链接 / 标题结构」，而 `docs/product/**`
 * 与 `docs/standards/**` 里大量**散落的代码落点**（「落点：`src/components/studio/panels/NavItems.tsx`」）
 * 一条都不判 —— 组件一重构，这些路径就集体失效而 `pnpm doc:check` 照旧为绿，
 * 需求状态「代码在哪」那一问的答案变成指不到的东西。此前只有人工探针
 * `pnpm doc:stale-scan` 看得见它们（只出候选、恒退 0 ⇒ 不进任何门禁，过期会继续攒）。
 *
 * ## 口径（与只读巡检共用一份实现）
 *
 * 判据面是 `scripts/docs/doc-stale-scan-rows.mjs` 的 `scanDocRows`：候选怎么抽、怎么分档
 * （在树 / 免判 / 确定过期候选）都由那一份算，本件只回答「`verdict=stale` 有没有」——
 * 两处各写一份扫描循环，早晚会出现「同一份文档两种分档」（§12.12）。
 *
 * 只判 `SCOPED_DOCS`（`doc:check` 的文档面 = `docs/standards/**` / `docs/guides/**` /
 * `docs/product/**` 与几篇入口文档）：**存量已清零**，所以这一档没有基线、命中即红。
 * `symbol` / `anchor` / `count` 三档仍只出候选 —— 那三档「零命中可能是框架名或历史自注」，
 * 机器判不了（§12.18 末句：不新写启发式判缺陷）。
 *
 * ## 怎么修
 *
 * 三条路，都归改文档的人判断：
 *   · 落点还在（只是挪了目录 / 改了名）⇒ 改成当前入口；
 *   · 落点真没了 ⇒ 删掉整条过时描述（连同它撑着的那句状态）；
 *   · 本来就是历史叙述 ⇒ 在同一句里写明（「已删除」「已下线」等），那属免判语境。
 *
 * 调用约定：往传入的 `problems` 数组里 `push`，自己不退码（判决口是
 * `check-doc-references.cjs` 的 `main()`）。
 */
const { ROOT, SCOPED_DOCS, readText, exists } = require("../docs/doc-facts.cjs");
const { buildIndex } = require("../docs/doc-stale-scan-core.mjs");
const { scanDocRows } = require("../docs/doc-stale-scan-rows.mjs");

/** 话术里的免判语境提示（与 `classifyPath` 的 HISTORICAL_CONTEXT 同义，不抄它的正则）。 */
const FIX_HINT =
  "修法是三选一：落点挪了改名了 ⇒ 改成当前入口；落点真没了 ⇒ 删掉这条过时描述；" +
  "是历史叙述 ⇒ 在同一句写明「已删除 / 已下线」这类语境（那属免判）。";

/**
 * 判每个 `SCOPED_DOCS` 文档里的确定过期代码落点。
 *
 * @param {string[]} problems
 * @param {string} [root] 仓库根（缺省取 doc-facts 的 ROOT，与文档读取同源）
 */
function checkDocStalePaths(problems, root = ROOT) {
  /** @type {Array<{rel:string, text:string}>} */
  const docs = [];
  for (const rel of SCOPED_DOCS) {
    /* 缺文档由「校验范围守卫」与 `checkDoc` 那一半报，这里不双报。 */
    if (!exists(rel)) {
      continue;
    }
    docs.push({ rel, text: readText(rel) });
  }
  const index = buildIndex(root);
  for (const row of scanDocRows(docs, { kind: "path", index })) {
    if (row.verdict !== "stale") {
      continue;
    }
    problems.push(
      `[${row.file}:L${row.line}] 代码落点 \`${row.token}\` 在仓库里查不到（文档陈旧候选的确定过期档）。${FIX_HINT}`,
    );
  }
}

module.exports = { checkDocStalePaths, FIX_HINT };
