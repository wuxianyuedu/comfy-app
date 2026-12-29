/**
 * 逐界面设计审计 · 渲染态层 —— **人读报告**（ISSUE #6134）。
 *
 * 只做呈现：读数由 `screen-render.mjs` 产出，这里一次也不判。单独成文件的理由是
 * 基础设施层的文件长度硬闸（§12.6 R5：超 900 行即阻断）—— 编排与呈现写在一起会撞上它。
 *
 * ⚠️ 本文件是 `.mjs`（纯 JS 解析）—— **不能写 `export type`**，类型走 JSDoc 注解。
 */
import { compareText, mergeShell } from "./screen-render-derive.mjs";
import { MIN_TARGET_PX } from "./screen-render-probes.mjs";

/**
 * @typedef {import("./screen-render-derive.mjs").Candidate} Candidate
 */

/** 每条规则在人读报告里最多列几处（超出只报数 —— 全量在落盘的 JSON 里）。 */
const LIST_CAP = 12;

/**
 * 以某个规则名开头（`axe:` 前缀算整族）的候选有几条。
 *
 * @param {Candidate[]} candidates
 * @param {string} rule
 */
export function countBy(candidates, rule) {
  return candidates.filter((candidate) => String(candidate.rule).startsWith(rule)).length;
}

/**
 * 候选排序：级别 → 规则 → 路径。
 *
 * @param {Candidate} a
 * @param {Candidate} b
 */
function compareCandidates(a, b) {
  return (
    compareText(String(a.level), String(b.level)) ||
    compareText(String(a.rule), String(b.rule)) ||
    compareText(String(a.path), String(b.path))
  );
}

/**
 * 字号那一截（`9.0pt (12px)` → ` · 12px`）：小字与大字的门槛不同，读的人要一眼看到这是几号的字。
 *
 * @param {string} size
 */
function sizeOf(size) {
  const px = /[(](?<px>[0-9.]+px)[)]/u.exec(size)?.groups?.["px"];
  return px ? ` · ${px}` : "";
}

/**
 * 一条候选的两行：头行（级别 · 路径 — 名字或规则原文 · 比值或实测尺寸）+ 证据行。
 *
 * @param {Candidate} candidate
 */
function describeCandidate(candidate) {
  const name = String(candidate.name ?? candidate.help ?? "");
  const contrast = candidate.contrast
    ? ` 实测 ${String(candidate.contrast.ratio)}（应 ≥ ${String(candidate.contrast.expected)}${sizeOf(candidate.contrast.size)}）`
    : "";
  const size =
    candidate.w === undefined ? "" : ` 实测 ${String(candidate.w)}×${String(candidate.h)}px`;
  const screens = candidate.screens ? `（${String(candidate.screens.length)} 屏）` : "";
  return [
    `· [${String(candidate.level)}] ${String(candidate.path)} — ${name}${contrast}${size}${screens}`,
    `证据：${String(candidate.reason)}`,
    ...(candidate.shot ? [`聚焦态截图：${candidate.shot}`] : []),
  ];
}

/**
 * 一组候选的打印块（按规则分组，每组内部按 级别 → 路径 排）。
 *
 * @param {Candidate[]} candidates
 * @param {string} indent
 */
export function renderCandidates(candidates, indent) {
  const lines = [];
  const byRule = new Map();
  for (const candidate of [...candidates].sort(compareCandidates)) {
    const list = byRule.get(String(candidate.rule)) ?? [];
    list.push(candidate);
    byRule.set(String(candidate.rule), list);
  }
  for (const [rule, list] of byRule) {
    lines.push(`${indent}候选 ${rule}（${String(list.length)} 处）：`);
    for (const candidate of list.slice(0, LIST_CAP)) {
      for (const line of describeCandidate(candidate)) {
        lines.push(`${indent}  ${line}`);
      }
    }
    if (list.length > LIST_CAP) {
      lines.push(`${indent}  …另有 ${String(list.length - LIST_CAP)} 处（落盘 JSON 里是全量）`);
    }
  }
  return lines;
}

/**
 * 样式统计那一行（字号种数 + 前四种 · 字重种数 · 文字色种数）。
 *
 * @param {import("./screen-render.mjs").Reading["style"]} style
 */
function renderStyleLine(style) {
  if (!style) {
    return "   样式读数：（这一态不重跑）";
  }
  const fontSizes = style.fontSizes;
  const sizes = fontSizes
    .slice(0, 4)
    .map(([size, count]) => `${String(size)}×${String(count)}`)
    .join(" · ");
  return `   样式读数：字号 ${String(style.fontSizes.length)} 种（${sizes}）· 字重 ${String(
    style.weights,
  )} 种 · 文字色 ${String(style.colors)} 种`;
}

/**
 * 一屏的人读块。
 *
 * @param {number} index
 * @param {number} total
 * @param {import("./screen-render.mjs").Reading} reading
 */
export function renderScreen(index, total, reading) {
  const states =
    reading.states.length > 0 ? reading.states : reading.themes.length > 0 ? reading.themes : [];
  const themed = states.length > 0 ? ` · ${states.join("+")}` : "";
  const lines = [
    "",
    `── ${String(index)}/${String(total)} ${reading.label}（${reading.id}）· ${reading.kind}${themed}`,
  ];
  if (reading.status !== "probed") {
    const kind = reading.status === "unreachable" ? "运行期到不了" : "导航失败";
    lines.push(`   没探到（${kind}）：${reading.reason ?? ""}`);
    return lines;
  }
  if (reading.matrix) {
    const matrix = reading.matrix;
    const sizes = matrix.sizes
      .map((size) => `${String(size.width)}×${String(size.height)}`)
      .join(" / ");
    const overflowFirst = matrix.overflowFirst
      ? `${String(matrix.overflowFirst.width)}×${String(matrix.overflowFirst.height)}（${String(
          matrix.overflowFirst.overflowPx,
        )}px）`
      : "无";
    const truncatedFirst = matrix.truncatedFirst
      ? `${String(matrix.truncatedFirst.width)}×${String(matrix.truncatedFirst.height)}（${String(
          matrix.truncatedFirst.truncated,
        )} 处）`
      : "无";
    lines.push(`   视口矩阵：${sizes}（只读溢出与截断，不跑 Tab / axe / 截图）`);
    lines.push(`   横向溢出首现：${overflowFirst} · 截断首现：${truncatedFirst}`);
    for (const row of matrix.rows) {
      lines.push(
        row.error === null
          ? `     ▸ ${String(row.width)}×${String(row.height)}：溢出 ${String(
              row.overflowPx,
            )}px · 截断 ${String(row.truncated)} 处`
          : `     ▸ ${String(row.width)}×${String(row.height)}：未读成（${row.error}）`,
      );
    }
    return lines;
  }
  const overflow =
    reading.page && reading.page.sw > reading.page.cw + 1
      ? `${String(reading.page.sw - reading.page.cw)}px`
      : "无";
  const skipped =
    reading.tabs && reading.tabs.framesSkipped > 0
      ? ` · 跳过 ${String(reading.tabs.framesSkipped)} 个内嵌页`
      : "";
  const tabs = reading.tabs ? `${String(reading.tabs.stops)} 站${skipped}` : "（未走）";
  lines.push(`   截图：${Object.values(reading.shots).join(" · ") || "（--no-shots）"}`);
  lines.push(
    `   Tab：${tabs} · axe：${String(countBy(reading.own, "axe:"))} 条（对比度 ${String(
      countBy(reading.own, "axe:color-contrast"),
    )}）· 焦点环：${String(countBy(reading.own, "focus-ring"))} 处 · 截断：${String(
      countBy(reading.own, "truncated-text"),
    )} 处`,
  );
  lines.push(
    `   实测命中区 < ${String(MIN_TARGET_PX)}px：${String(
      reading.smallTargets.length,
    )} 处（读数，判据在 axe target-size）· 页面横向溢出：${overflow}${
      reading.partial ? ` · ⚠ 没探完整：${reading.partial}` : ""
    }`,
  );
  lines.push(
    `   几何读数：非挡位间距 ${String(countBy(reading.own, "sibling-spacing"))} 组 · 近似对齐失败 ${String(
      countBy(reading.own, "near-alignment"),
    )} 处（本屏）· 外壳共享 ${String(countBy(reading.shell, "sibling-spacing"))} 组 / ${String(
      countBy(reading.shell, "near-alignment"),
    )} 处（见末尾共享桶）`,
  );
  lines.push(renderStyleLine(reading.style));
  if (reading.forcedColors) {
    const forced = reading.forcedColors;
    lines.push(
      `   高对比度（forced-colors${forced.media ? "" : " 未生效"}）：图标 ${String(
        forced.icons,
      )} 处 · 同色不可辨 ${String(forced.indistinguishable)} 处 · 文字同色 ${String(
        forced.text,
      )} 处 · 纯色块无边框无文字 ${String(forced.colorOnlyBlocks)} 处`,
    );
  }
  if (reading.reducedMotion) {
    const reduced = reading.reducedMotion;
    lines.push(
      `   减少动效（prefers-reduced-motion${reduced.media ? "" : " 未生效"}）：在跑 ${String(
        reduced.running,
      )} 处 · 非零时长声明 ${String(reduced.declared)} 处（transition ${String(
        reduced.transitions,
      )} · animation ${String(reduced.animations)}）`,
    );
    for (const item of reduced.top) {
      lines.push(
        `     ▸ ${String(item.path)} — ${String(item.kind)} ${String(item.property)} ${String(
          item.duration,
        )}ms`,
      );
    }
  }
  lines.push(
    reading.own.length === 0 ? "   候选：无" : renderCandidates(reading.own, "   ").join("\n"),
  );
  for (const item of reading.smallTargets.slice(0, LIST_CAP)) {
    lines.push(
      `     ▸ ${String(item.path)} — ${String(item.name)} 实测 ${String(item.w)}×${String(item.h)}px`,
    );
  }
  return lines;
}

/**
 * 人读报告：清单与总账 → 逐屏 → 外壳共享 → 没探到的屏（**每次都点名，不读成「已审完」**）。
 *
 * @param {Array<import("./screen-render.mjs").Reading>} readings
 * @param {number} inventoryCount
 */
export function renderReport(readings, inventoryCount) {
  const lines = [];
  const probed = readings.filter((reading) => reading.status === "probed");
  const unreachable = readings.filter((reading) => reading.status === "unreachable");
  const failed = readings.filter((reading) => reading.status === "failed");
  const partial = probed.filter((reading) => reading.partial !== null);
  const own = probed.flatMap((reading) => reading.own);
  const shared = mergeShell(probed.map((reading) => ({ id: reading.id, shell: reading.shell })));
  const everything = [...own, ...shared];
  const levelCount = (/** @type {string} */ level) =>
    everything.filter((candidate) => candidate.level === level).length;
  const smallTotal = probed.reduce((sum, reading) => sum + reading.smallTargets.length, 0);

  lines.push(
    `界面清单：${String(inventoryCount)} 屏 · 探到 ${String(probed.length)}${
      partial.length > 0 ? `（其中 ${String(partial.length)} 屏没探完整）` : ""
    } · 运行期到不了 ${String(unreachable.length)}${
      failed.length > 0 ? ` · 导航失败 ${String(failed.length)}` : ""
    }`,
  );
  lines.push(
    `渲染态候选：${String(everything.length)} 处（P0 ${String(levelCount("P0"))} · P1 ${String(
      levelCount("P1"),
    )} · P2 ${String(levelCount("P2"))}）+ 实测命中区低于底线 ${String(
      smallTotal,
    )} 处（读数）—— **候选不是判决**，提单前逐条读代码确认`,
  );
  lines.push(
    `分类：axe ${String(countBy(everything, "axe:"))} 条（对比度 ${String(
      countBy(everything, "axe:color-contrast"),
    )} · 命中区 ${String(countBy(everything, "axe:target-size"))}）· 焦点环 ${String(
      countBy(everything, "focus-ring"),
    )} 处 · 截断 ${String(countBy(own, "truncated-text"))} 处 · 外壳共享 ${String(shared.length)} 处`,
  );
  lines.push(
    `几何：非挡位间距 ${String(countBy(everything, "sibling-spacing"))} 组 · 近似对齐失败 ${String(
      countBy(everything, "near-alignment"),
    )} 处（读数，不是判决）`,
  );
  const forcedReadings = probed.filter((reading) => reading.forcedColors !== null);
  const reducedReadings = probed.filter((reading) => reading.reducedMotion !== null);
  const matrixReadings = probed.filter((reading) => reading.matrix !== null);
  if (matrixReadings.length > 0) {
    const overflowScreens = matrixReadings.filter(
      (reading) => reading.matrix?.overflowFirst !== null,
    ).length;
    const truncatedScreens = matrixReadings.filter(
      (reading) => reading.matrix?.truncatedFirst !== null,
    ).length;
    lines.push(
      `视口矩阵：${String(matrixReadings.length)} 屏（横向溢出 ${String(
        overflowScreens,
      )} 屏 · 截断 ${String(truncatedScreens)} 屏）`,
    );
  }
  if (forcedReadings.length > 0 || reducedReadings.length > 0) {
    const forcedIconTotal = forcedReadings.reduce(
      (sum, reading) => sum + (reading.forcedColors?.indistinguishable ?? 0),
      0,
    );
    const runningTotal = reducedReadings.reduce(
      (sum, reading) => sum + (reading.reducedMotion?.running ?? 0),
      0,
    );
    const declaredTotal = reducedReadings.reduce(
      (sum, reading) => sum + (reading.reducedMotion?.declared ?? 0),
      0,
    );
    lines.push(
      `媒体档：高对比度 ${String(forcedReadings.length)} 屏（图标同色不可辨 ${String(
        forcedIconTotal,
      )} 处）· 减少动效 ${String(reducedReadings.length)} 屏（在跑 ${String(
        runningTotal,
      )} 处 · 非零时长声明 ${String(declaredTotal)} 处）`,
    );
  }
  readings.forEach((reading, index) => {
    lines.push(...renderScreen(index + 1, readings.length, reading));
  });
  lines.push("");
  lines.push(
    `── 共享（外壳）：${String(shared.length)} 处（被多屏共用的外壳控件，单列一份，不逐屏重复提单）`,
  );
  lines.push(shared.length === 0 ? "   候选：无" : renderCandidates(shared, "   ").join("\n"));
  lines.push("");
  lines.push(`── 没探到（${String(unreachable.length + failed.length)} 屏，不读成「已审完」）`);
  const notCovered = [...failed, ...unreachable];
  if (notCovered.length === 0) {
    lines.push("   （无）");
  }
  for (const reading of notCovered) {
    const kind = reading.status === "unreachable" ? "运行期到不了" : "导航失败";
    lines.push(`   · ${reading.id}（${reading.label}）— ${kind}：${reading.reason ?? ""}`);
  }
  return lines.join("\n");
}
