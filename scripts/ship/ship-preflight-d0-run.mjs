#!/usr/bin/env node
/**
 * ship-preflight-d0-run.mjs —— ship 阶段 0 的 D0 预跑接线。
 *
 * 把“读钩子清单 → 命中凭证则跳过 → 否则执行子集 → 全绿写凭证”的流程从
 * ship-preflight.mjs 抽出来，避免 preflight 主文件继续涨行。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { CODE } from "./ship-core.mjs";
import {
  decideD0PreRun,
  formatD0PreRunLine,
  parseD0RunLines,
  preRunD0Steps,
  selectPreRunSteps,
} from "./ship-preflight-d0.mjs";
import { checkD0Proof, currentIndexTree, markD0Proof } from "../gates/d0-proof.mjs";

/**
 * @param {{
 *   opt:{preflightD0:boolean,dryRun:boolean,adds:string[]},
 *   root:string,
 *   staged:string[],
 *   freshState:string,
 *   run:(cmd:string,args:string[])=>import("./ship-exec.mjs").ExecResult,
 *   relay:(r:{stdout:string, stderr?:string})=>void,
 *   log:(s:string)=>void,
 *   codes:number[],
 * }} ctx
 * @returns {{done:boolean}} done=true 表示调用方应直接 finish(codes)
 */
export function runD0PreflightStage(ctx) {
  const { opt, root, staged, freshState, run, relay, log, codes } = ctx;
  const d0 = decideD0PreRun({
    enabled: opt.preflightD0,
    dryRun: opt.dryRun,
    adds: opt.adds,
    stagedCount: staged.length,
    depsState: freshState,
  });
  if (!d0.run) {
    if (d0.why !== null) {
      log(formatD0PreRunLine({ failures: 0, total: 0, ms: 0, skippedLine: d0.why }));
    }
    return { done: false };
  }
  let hookText = null;
  try {
    hookText = readFileSync(join(root, ".githooks", "pre-commit"), "utf8");
  } catch {
    /* 取不到 ⇒ 按缺清单处置 */
  }
  const parsed = hookText === null ? { steps: [], closed: false } : parseD0RunLines(hookText);
  if (!parsed.closed || parsed.steps.length === 0) {
    log(
      formatD0PreRunLine({
        failures: 0,
        total: 0,
        ms: 0,
        skippedLine: "取不到 .githooks/pre-commit 的 D0 清单 ⇒ 提交钩子照判",
      }),
    );
    return { done: false };
  }
  const indexTree = currentIndexTree(root);
  const proof = checkD0Proof({ root, tree: indexTree });
  if (proof.hit) {
    log(
      `[ship] D0 预跑：命中本机凭证（同一 index 树 + 同一 D0 清单已全绿，${proof.proof?.passedAt ?? "?"}）→ 跳过 ${parsed.steps.length} 步重复执行。`,
    );
    codes.push(CODE.GREEN);
    return { done: false };
  }
  const steps = selectPreRunSteps(parsed.steps);
  const pre = preRunD0Steps({ steps, run, relay, log });
  log(
    formatD0PreRunLine({
      failures: pre.failures.length,
      total: steps.length,
      ms: pre.ms,
      skippedLine: null,
    }),
  );
  if (pre.failures.length > 0) {
    codes.push(
      pre.failures.some((f) => f.status === null || f.status < 0) ? CODE.NOT_RUN : CODE.RED,
    );
    return { done: true };
  }
  /* 全绿：记 D0 凭证（全量清单）；deps-freshness 已在阶段 0 单独判过为 clean。 */
  const marked = markD0Proof({ root, tree: indexTree });
  if (!marked.ok) {
    log(`[ship] D0 预跑：凭证未记录（${marked.reason}）—— 不影响本次结论。`);
  }
  codes.push(CODE.GREEN);
  return { done: false };
}
