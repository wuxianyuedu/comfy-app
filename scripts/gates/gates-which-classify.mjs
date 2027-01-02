#!/usr/bin/env node
/**
 * gates-which-classify.mjs —— `gates:which` 的门禁分堆与事实收集（从 gates-which.mjs 拆出，
 * 为守住 oxlint `max-lines` 400 行硬闸）。全部读数转述既有执行者：钩子文本、收窄登记表、
 * 一键门禁表，不另立第二套判定。
 */
import { localTierLabels, readHookSteps } from "../base-check/hook-steps.mjs";
import {
  INCREMENTAL_GATES,
  faceTouched,
  narrowingEntryForScript,
} from "../ci/ci-incremental-gates.mjs";
import { GATES } from "./quality-gate.mjs";

/**
 * 从一条钩子步骤的命令里认出它跑的是哪份脚本（`scripts/*.mjs|cjs`）。
 *
 * 认不出就是「它跑的是别的执行者」（`tsc` / `eslint` / 组合入口）——按「没有可收窄的
 * 面」处理，不猜。
 *
 * @param {string[]} argv
 * @returns {string | null}
 */
export function scriptOf(argv) {
  for (const raw of argv) {
    const token = String(raw).replaceAll("\\", "/");
    const m = /(?:^|\/)scripts\/(?<script>[A-Za-z0-9._/-]+\.(?:mjs|cjs))$/.exec(token);
    const script = m?.groups?.["script"];
    if (script) {
      return `scripts/${script}`;
    }
  }
  return null;
}

/**
 * 把重档步骤按「这次改动碰没碰到它的收窄面」分堆。
 *
 * 本地档来自 `localTierLabels()`；重档 = 其余。收窄面只按 `ci-incremental-gates.mjs`
 * 的登记判（`narrowingEntryForScript` + `faceTouched`）——与平台的 `ifModify` 和
 * 复合档的逐条收窄**同一份 glob**，不另立第二套。
 *
 * 收窄面的反查可由 `deps.faceFor` 注入：机制用例拿假登记表做正/负控，不依赖真仓
 * `INCREMENTAL_GATES` 此刻是否为空；缺省仍是 `narrowingEntryForScript`。
 *
 * `deps.registrySize` 与 `INCREMENTAL_GATES.length` 同源，可被用例注入假值：这条
 * 数字用来在渲染层区分「登记表为空 ⇒ 这一维今日不参与判定」与「登记表有项、
 * 本次一条都没碰到登记过的收窄面」两件事。
 *
 * @param {string[]} changed
 * @param {{readSteps?: typeof readHookSteps, tierLabels?: typeof localTierLabels,
 *   faceFor?: (script: string) => { globs: readonly string[] } | null,
 *   registrySize?: number}} [deps]
 * @returns {{
 *   localTier: number,
 *   totalSteps: number,
 *   heavy: number,
 *   hit: Array<{label: string, script: string | null}>,
 *   skippable: Array<{label: string, script: string | null}>,
 *   noFace: Array<{label: string, script: string | null}>,
 *   registrySize: number,
 * }}
 */
export function classifyHeavySteps(changed, deps = {}) {
  const steps = (deps.readSteps ?? readHookSteps)();
  const local = (deps.tierLabels ?? localTierLabels)();
  const faceFor = deps.faceFor ?? narrowingEntryForScript;
  const registrySize = deps.registrySize ?? INCREMENTAL_GATES.length;
  const heavy = steps.filter((s) => !local.has(s.label));
  /** @type {Array<{label: string, script: string | null}>} */
  const hit = [];
  /** @type {Array<{label: string, script: string | null}>} */
  const skippable = [];
  /** @type {Array<{label: string, script: string | null}>} */
  const noFace = [];
  for (const step of heavy) {
    const script = scriptOf(step.argv);
    const entry = script === null ? null : faceFor(script);
    if (entry === null) {
      noFace.push({ label: step.label, script });
      continue;
    }
    (faceTouched(entry, changed) ? hit : skippable).push({
      label: step.label,
      script,
    });
  }
  return {
    localTier: local.size,
    totalSteps: steps.length,
    heavy: heavy.length,
    hit,
    skippable,
    noFace,
    registrySize,
  };
}

/**
 * 门禁事实（结构化）：钩子分档 + 一键档 + 平台收窄。渲染与 `--json` 共用这一份。
 *
 * @param {string[]} changed
 * @param {{classify?: typeof classifyHeavySteps,
 *   readSteps?: typeof readHookSteps, tierLabels?: typeof localTierLabels,
 *   faceFor?: (script: string) => { globs: readonly string[] } | null,
 *   registrySize?: number}} [deps]
 * @returns {{
 *   ok: boolean,
 *   localTier: number,
 *   totalSteps: number,
 *   heavy: number,
 *   hit: Array<{label: string, script: string | null}>,
 *   skippable: Array<{label: string, script: string | null}>,
 *   noFace: Array<{label: string, script: string | null}>,
 *   registrySize: number,
 *   qualityGate: { total: number, default: string[], onDemand: string[] },
 *   incremental: Array<{ name: string, run: boolean }>,
 * }}
 */
export function collectGates(changed, deps = {}) {
  const cls = (deps.classify ?? classifyHeavySteps)(changed, deps);
  const gateEntries = Object.entries(GATES);
  const qualityGate = {
    total: gateEntries.length,
    default: gateEntries.filter(([, g]) => g.run !== false).map(([k]) => k),
    onDemand: gateEntries.filter(([, g]) => g.run === false).map(([k]) => k),
  };
  const incremental = INCREMENTAL_GATES.map((entry) => ({
    name: entry.name,
    run: faceTouched(entry, changed),
  }));
  return {
    ok: cls.totalSteps > 0,
    ...cls,
    qualityGate,
    incremental,
  };
}

/**
 * 一行里列出名字（空清单说「无」）。
 *
 * @param {Array<{label: string}>} list
 * @returns {string}
 */
function names(list) {
  return list.length === 0 ? "无" : list.map((x) => x.label).join(" / ");
}

/**
 * 门禁钩子那一节的人读行。
 *
 * @param {ReturnType<typeof collectGates>} cls
 * @returns {string[]}
 */
export function renderHookGateLines(cls) {
  const lines = [];
  if (cls.totalSteps === 0) {
    lines.push(
      "  · ⚠ 读不到 .githooks/pre-commit 的步骤行 —— 门禁那一半没有结论（不是「没有门禁」）",
    );
    return lines;
  }
  lines.push(
    `  · 钩子分档（.githooks/pre-commit）：本地形态档 ${cls.localTier} 条（每次提交自动跑，不用挑）` +
      `；重档 ${cls.heavy} 条（本地默认不跑）`,
  );
  if (cls.registrySize === 0) {
    lines.push(
      `      - 收窄面登记表今日为空（${cls.heavy} 条重档都在这一格）：` +
        "本仓的 `ifModify` 收窄登记在 GA 的 `pr-gate.yml` 那一侧，CNB 这份表不参与判定 —— " +
        "把这条读成「任何改动都可能让它们红」是错的",
    );
  } else {
    lines.push(
      `      - 本次碰到收窄面、会跑：${cls.hit.length} 条${
        cls.hit.length > 0
          ? `\n          ${cls.hit.map((x) => `${x.label}（${x.script}）`).join("\n          ")}`
          : "（改动面一条都没碰到登记过的收窄面）"
      }`,
    );
    if (cls.skippable.length > 0) {
      lines.push(`      - 按收窄面可跳过：${names(cls.skippable)}`);
    }
    lines.push(`      - 没有收窄面、任何改动都可能让它们红：${names(cls.noFace)}`);
  }
  return lines;
}

/**
 * 门禁那一节。
 *
 * `gatesFor()` 把「重档怎么分堆 + 分档表 + 一键档 + 平台 `ifModify`」这几行按既有
 * `classifyHeavySteps` 的读数渲染出来；导出这一格是为了让两分支（登记表空 vs 登记表
 * 非空）能各测一次，不必再靠真仓 `INCREMENTAL_GATES` 此刻是否为空。
 *
 * @param {string[]} changed
 * @param {{classify?: typeof classifyHeavySteps,
 *   readSteps?: typeof readHookSteps, tierLabels?: typeof localTierLabels,
 *   faceFor?: (script: string) => { globs: readonly string[] } | null,
 *   registrySize?: number}} [deps]
 * @returns {{lines: string[], ok: boolean}}
 */
export function gatesFor(changed, deps = {}) {
  const facts = collectGates(changed, deps);
  return { lines: renderHookGateLines(facts), ok: facts.ok };
}
