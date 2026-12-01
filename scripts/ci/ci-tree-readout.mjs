#!/usr/bin/env node
/**
 * ci-tree-readout.mjs —— 「判的是哪一棵树、它与 PR 头部提交是什么关系」的读数
 * （ISSUE #5427，承接 #3041 起笔的那一行）。
 *
 * ## 它治的是哪一类误读
 *
 * `ci-run-tool.mjs` 的 `[ci-run-tool] 读取的树：HEAD …` 过去只有一条解释路径：见得到
 * `CNB_COMMIT` 就念它，见不到就写「**非平台检出**」。而 GA 的 PR 档恰恰是后一种
 * —— 那一跑上 `CNB_COMMIT` 从来没人注入，于是这条读数把**所有** GA 跑都归进
 * 「本地 / 非平台」那一桶，读者拿它去核 PR 顶端时没有任何抓手：#5427 的现场就是
 * 一条分支「前一笔提交红、后一笔已修」，而判决面把它读成「PR 的红」。
 *
 * ## 三方 sha 各是谁（GA 的 PR 档上）
 *
 * | 场 | 值 | 是什么 |
 * | --- | --- | --- |
 * | 检出 `HEAD` | 本地 git | 镜像格推过来的那一笔 —— CNB 侧判的就是它 |
 * | tree | 本地 git | `HEAD^{tree}`：合成 merge 与源分支顶端 sha 必然不同，「是不是同一份内容」只有它说得清 |
 * | run | `MIRROR_RUN_SHA` | 这跑**名义上**判的那笔（`github.sha`；`repository_dispatch` 上它落**默认分支 HEAD**） |
 * | PR 顶端 | `MIRROR_PR_HEAD_SHA` | 镜像 payload 的 `cnb_commit`，即 CNB 的 `CNB_COMMIT`（老形态直接读 `CNB_COMMIT`） |
 * | 合成 merge | `MIRROR_MERGE_SHA` / `MIRROR_BATCH_SHA` | 派发时钉的那一笔；命中 `HEAD` 即「这棵树就是该判的那棵」 |
 *
 * ## 三条边界
 *
 * 1. **认不出关系就不下结论**：`HEAD` 与名义 sha 不一致、又没有任何合成 merge 的凭证时，
 *    这一跑判的是哪一棵树无法自证 —— 读数直说「判的不是 PR 顶端，别把红读成 PR 的红」，
 *    而不是猜一个归属（#5427 现场就是这样被读成「改完了却没重跑 CI」的）。
 * 2. **名义 sha 只作读数**，不参与「PR 顶端」那一栏的判定：`github.sha` 的真实语义是
 *    「触发这一跑的分支 HEAD」，在 `repository_dispatch` 上它就是镜像仓 master ——
 *    拿它当 PR 顶端会印出自相矛盾的一句。
 * 3. 只读本地 git、不出网、不写状态；`tree` 取不到就留「取不到」，不编一个短 sha。
 *    sha 比较一律**先验形状再减法**（`scripts/lib/sha-shape.mjs` 是唯一那一份）。
 *
 * @module scripts/ci/ci-tree-readout — 三方 sha 归一、关系判定、读数单行
 */
import { isFullSha, shortSha } from "../lib/sha-shape.mjs";

/** 关系不可判定时的那一句（读数里最要紧的一格：它防的正是「把红读成 PR 的红」）。 */
export const RELATION_UNKNOWN =
  "关系不可判定：这跑检出的树既不是名义 sha 命中的那一笔，也没有合成 merge 的凭证" +
  " ⇒ 判的不是 PR 顶端，别把红读成「PR 的红」";

/**
 * 环境变量归一成一个物件。`CNB_COMMIT` 是**老形态的回退**（CNB 侧注入的那一枚），
 * `MIRROR_PR_HEAD_SHA` 缺席时读它 —— 免得 CNB 侧的读数因为这次改动掉一格。
 *
 * @param {Record<string, string | undefined>} [env] 进程环境
 * @returns {{runSha: string, prHead: string, mergeSha: string, batchSha: string}}
 */
export function treeIdentity(env = {}) {
  /** @param {string} key @returns {string} */
  const read = (key) => String(env[key] ?? "").trim();
  return {
    batchSha: read("MIRROR_BATCH_SHA"),
    mergeSha: read("MIRROR_MERGE_SHA"),
    prHead: read("MIRROR_PR_HEAD_SHA") || read("CNB_COMMIT"),
    runSha: read("MIRROR_RUN_SHA"),
  };
}

/**
 * 合成 merge 的凭证：某一枚点名的 sha 就是 `HEAD` ⇒ 「这棵树 = 该判的那棵」由它承担。
 *
 * @param {{head: string, id: {mergeSha: string, batchSha: string}}} args
 * @returns {{merged: boolean, note: string}}
 */
function mergeEvidence({ head, id }) {
  const hit = [id.mergeSha, id.batchSha].some((sha) => isFullSha(sha) && sha === head);
  return hit
    ? {
        merged: true,
        note: "= 平台合成 merge（镜像档派发时钉的那一笔）⇒ 行号属于合并后的树，别拿 PR 顶端逐行对照",
      }
    : { merged: false, note: "" };
}

/**
 * 关系那一句。优先级：与 PR 顶端对账 ＞ 合成 merge 凭证 ＞ 承认判不出来。
 *
 * @param {{head: string, id: {prHead: string, runSha: string, mergeSha: string, batchSha: string}, merged: boolean}} args
 * @returns {string}
 */
function relationOf({ head, id, merged }) {
  if (head === "") {
    return "HEAD 取不到（报错行号属于哪一棵无法自证）";
  }
  if (isFullSha(id.prHead)) {
    if (id.prHead === head) {
      return merged
        ? "= 源分支顶端，也是平台合成 merge（payload 的 head_sha 与 cnb_commit 命中同一棵）"
        : "= 源分支顶端（镜像 payload 的 cnb_commit 命中本树，报错行号属于本 SHA）";
    }
    return (
      `≠ 源分支顶端 ${shortSha(id.prHead)}` +
      "（排在前面的几行属于合并后的树：拿 PR 顶端逐行对照必然对不上）"
    );
  }
  return merged ? mergeEvidence({ head, id }).note : RELATION_UNKNOWN;
}

/**
 * 读数单行。字段顺序固定（HEAD → tree → run → PR 顶端），缺席的格子写「缺席」；
 * `run` 与 `HEAD` 不同时补一句「名义只认这一笔」，免得把它当成「判的就是它」。
 *
 * @param {{head: string, tree: string, id: {runSha: string, prHead: string, mergeSha: string, batchSha: string}}} args
 * @returns {string} 形如 `读取的树：HEAD abcd1234abcd · tree … · run … · PR 顶端 …（= …）`
 */
export function renderTreeReadout({ head, tree, id }) {
  const merged = mergeEvidence({ head, id }).merged;
  const runNote = head !== "" && id.runSha === head ? "" : "（≠ HEAD：名义只认这一笔）";
  return (
    `读取的树：HEAD ${shortSha(head)} · tree ${shortSha(tree)}` +
    ` · run ${shortSha(id.runSha)}${runNote} · PR 顶端 ${shortSha(id.prHead)}` +
    `（${relationOf({ head, id, merged })}）`
  );
}
