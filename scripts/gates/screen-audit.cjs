#!/usr/bin/env node
/**
 * 逐界面设计审计 —— 把「按文件判的设计判据」重新归并成「**按屏**的读数」（ISSUE #6085）。
 *
 * ## 它治的是哪一类红
 *
 * 仓库的设计判据已经覆盖配色 / 字号 / 形状 / 层级 / 间距 / 主次 / 动效 / 基元（各有一把尺），
 * 2026-12-05 实测那几把尺**全绿**（见 `docs/audits/` 里的复算命令）。于是剩下的问题形态是
 * §3.16.2 那十一条评审项 —— 规范自己写明「机器判不了的那一半」，落在 PR 描述与单子里。
 * 但「人手过」有个结构性的成本问题：**一次全界面体检 = O(屏数 × 文件数) 的人工阅读**，
 * 且读过的屏与没读过的屏之间**没有可复算的读数差**。
 *
 * 这一份把那一层补成工具：
 *
 *   ① **清单**：从代码派生界面清单（27 个导航视图 + 12 个设置分区 + 8 个附属界面），
 *      少一屏就是一条红（`screen-inventory.cjs`）—— 清单不会静默缩水的理由是它**派生**。
 *   ② **机器读数**：复用既有判据的**原值**（`check-visual-rhythm` 的 `scanCode`、
 *      `check-design-slop` 的 `scanSlop`）+ **同一份登记表**，按屏分组
 *      （`screen-audit-facts.cjs`）。本工具**不重判任何一条规则**
 *      （§12.20「入口只编排，不发明第二套判定」）。
 *   ③ **评审项候选**：§3.16.2 第 7–11 条各给一条**逐处**探针，输出 `文件:行 + 证据`
 *      （`screen-audit-probes.cjs`）。
 *   ④ **文案一致性候选**：按 `docs/PRODUCT.md` 的「界面文案词表」扫全仓生产 `.tsx`，
 *      同一概念的禁用变体（如「新建画布项目」/「新建创作」）逐处点名
 *      （`screen-audit-copy.cjs`，ISSUE #6169）—— 同样只出候选，判级归人。
 *
 * ## 候选不是判决（这条边界必须显眼）
 *
 * 探针命中的是「**这一处值得人看一眼**」，不是「这一处错了」。判级（P0–P3）仍归人 / agent，
 * 提单前必须逐条读代码确认 —— 规范 §3.16.2 早就写明按文件数判焦点环「必然误报」，
 * 本工具做的是**按每一处 `outline-none` 是否配了替代环**来判（另一件事，精度不同），
 * 但它仍然是候选，不是判决。
 *
 * ## 三态（与本仓门禁同一口径）
 *
 * `0` 报告已出（**有没有发现不影响退码** —— 它是读数器，不是闸）
 * `1` 用法错
 * `2` 读数没跑成（清单漂移 / 派生失败 ⇒ 本次清单不完整，**不读成「已审完」**）
 *
 * ## 边界
 *
 * · **不判界面好不好**：它给读数与候选，定级与取舍归人。
 * · **不替代截图**：P0 / P1 的视觉主张要用 `pnpm screenshot` 取证（`docs/guides/ui-screenshot.md`）。
 * · **不改任何既有判据的覆盖面**：动效 / 层级 / 基元三把尺仍按文件在仓库级判，本工具不重复它们。
 *
 * ## 分层（本文件只做编排与呈现）
 *
 * | 层 | 文件 | 装什么 |
 * | -- | ---- | ------ |
 * | 声明层 | `screen-audit-probes.cjs` | 六条评审项探针与文本工具（含基元档被 `h-auto`/`p-0` 吃掉） |
 * | 事实层 | `screen-audit-facts.cjs` | 机器读数（既有判据的原值 + 同一份登记表） |
 * | 文案层 | `screen-audit-copy.cjs` | 按 `docs/PRODUCT.md` 词表扫全仓 `.tsx` 的同义变体候选 |
 * | 机制层 | 本文件 | 清单派生 → 逐屏扫描 → 报告 / CLI |
 *
 * 拆分的理由：三层写在一起时本文件 1056 行，撞上基础设施层文件长度**硬闸**
 * （§12.6 R5 / §12.13：超 900 行即阻断，无 flag）。分层后本文件只编排，不发明判定。
 */
const fs = require("node:fs");
const path = require("node:path");

const { buildInventory } = require("./screen-inventory.cjs");
const copyAudit = require("./screen-audit-copy.cjs");
const probes = require("./screen-audit-probes.cjs");
const { readMachineFacts } = require("./screen-audit-facts.cjs");
const { scriptArgs } = require("../lib/cli.mjs");

const { PROBES, stripCommentsKeepLines } = probes;

const ROOT = path.resolve(__dirname, "../..");
const TAG = "[screen-audit]";

/** 每屏每条规则最多列多少条候选（超出的只报数 —— 清单全量在 `--json` 里）。 */
const MAX_CANDIDATES_PER_RULE = 12;

/**
 * 一条候选（**候选，不是判决**）—— 定义在产出它的那一层（探针层），这边只引用。
 * @typedef {import("./screen-audit-probes.cjs").Candidate} Candidate
 */

/**
 * 一屏的机器读数 —— 定义在产出它的那一层（事实层），这边只引用。
 * @typedef {import("./screen-audit-facts.cjs").MachineFacts} MachineFacts
 */

/**
 * @typedef {object} ScreenReading
 * @property {string} id
 * @property {string} label
 * @property {"view" | "section" | "surface"} kind
 * @property {string | null} entry
 * @property {string[]} files
 * @property {MachineFacts} machine
 * @property {Candidate[]} candidates
 */

/* ── 逐屏扫描 ─────────────────────────────────────────────────────── */

/**
 * @param {import("./screen-inventory.cjs").Screen} screen
 * @param {string[]} files 这一屏**独占**的文件（共享件另算）
 * @returns {ScreenReading}
 */
function readScreen(screen, files) {
  /** @type {Candidate[]} */
  const candidates = [];
  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) {
      continue;
    }
    const raw = fs.readFileSync(abs, "utf8");
    const code = stripCommentsKeepLines(raw);
    for (const probe of PROBES) {
      candidates.push(...probe.run(code, rel));
    }
  }
  candidates.sort(compareCandidates);
  return {
    id: screen.id,
    label: screen.label,
    kind: screen.kind,
    entry: screen.entry,
    files,
    machine: readMachineFacts(files),
    candidates,
  };
}

/**
 * 候选排序：级别 → 文件 → 行号。
 * @param {Candidate} a
 * @param {Candidate} b
 * @returns {number}
 */
function compareCandidates(a, b) {
  if (a.level !== b.level) {
    return a.level.localeCompare(b.level);
  }
  if (a.file !== b.file) {
    return a.file.localeCompare(b.file);
  }
  return a.line - b.line;
}

/**
 * 被两屏以上共用的文件 —— **单列一份**，不逐屏重复（否则同一处问题会被 N 屏各提一次单）。
 * @typedef {object} SharedReading
 * @property {string[]} files
 * @property {Map<string, string[]>} usage 文件 → 用到它的屏
 * @property {ScreenReading["machine"]} machine
 * @property {Candidate[]} candidates
 */

/**
 * 逐屏扫描 + 共享件归并。
 *
 * **共享判定恒按 `scope`（默认 = 本次这批屏）算**，而不是按「本批屏内部谁用了几次」——
 * 否则 `--screen <某一屏>` 会把「全仓共用的文件」算成这一屏的独占件，同一处问题
 * 在逐屏运行时被重复看见（那就正是共享桶要避免的事）。`scope` 传全清单时，
 * 单屏运行与全量运行的归属完全一致。
 *
 * @param {import("./screen-inventory.cjs").Screen[]} screens 本次要出的读数（可只是全部屏的一个子集）
 * @param {import("./screen-inventory.cjs").Screen[]} [scope] 共享判定用的全集（默认 = screens）
 * @returns {{ readings: ScreenReading[], shared: SharedReading }}
 */
function buildReadings(screens, scope = screens) {
  /** @type {Map<string, string[]>} */
  const usage = new Map();
  for (const s of scope) {
    for (const f of s.files) {
      const list = usage.get(f) ?? [];
      if (!list.includes(s.id)) {
        list.push(s.id);
      }
      usage.set(f, list);
    }
  }
  /** @type {Map<string, string[]>} */
  const sharedUsage = new Map();
  for (const [file, ids] of usage) {
    if (ids.length >= 2) {
      sharedUsage.set(file, ids);
    }
  }
  const readings = screens.map((s) =>
    readScreen(
      s,
      s.files.filter((f) => !sharedUsage.has(f)),
    ),
  );

  /** 共享桶只收「本次这批屏用到的」共享件（单屏运行时不必把全仓共享件都端上来）。 */
  const sharedFiles = [...sharedUsage.keys()]
    .filter((file) => screens.some((s) => s.files.includes(file)))
    .sort();

  /** @type {Candidate[]} */
  const sharedCandidates = [];
  for (const file of sharedFiles) {
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs)) {
      continue;
    }
    const code = stripCommentsKeepLines(fs.readFileSync(abs, "utf8"));
    for (const probe of PROBES) {
      sharedCandidates.push(...probe.run(code, file));
    }
  }
  sharedCandidates.sort(compareCandidates);

  return {
    readings,
    shared: {
      files: sharedFiles,
      usage: sharedUsage,
      machine: readMachineFacts(sharedFiles),
      candidates: sharedCandidates,
    },
  };
}

/* ── 报告 ─────────────────────────────────────────────────────────── */

/**
 * 一组候选的打印块（人读）。
 * @param {Candidate[]} candidates
 * @param {string} indent 前缀
 * @returns {string[]}
 */
function renderCandidates(candidates, indent) {
  /** @type {string[]} */
  const lines = [];
  /** @type {Map<string, Candidate[]>} */
  const byRule = new Map();
  for (const c of candidates) {
    const list = byRule.get(c.rule) ?? [];
    list.push(c);
    byRule.set(c.rule, list);
  }
  for (const [rule, list] of byRule) {
    lines.push(`${indent}候选 ${rule}（${list.length} 处）：`);
    for (const c of list.slice(0, MAX_CANDIDATES_PER_RULE)) {
      lines.push(`${indent}  · [${c.level}] ${c.file}:${c.line} — ${c.basis}`);
      lines.push(`${indent}    证据：${c.evidence}`);
      lines.push(`${indent}    修法：${c.fix}`);
    }
    if (list.length > MAX_CANDIDATES_PER_RULE) {
      lines.push(`${indent}  …另有 ${list.length - MAX_CANDIDATES_PER_RULE} 处（--json 里是全量）`);
    }
  }
  return lines;
}

/**
 * 人读报告。
 * @param {ScreenReading[]} readings
 * @param {SharedReading} shared
 * @param {{ missing: string[], drift: string[] }} inventory
 * @param {ReturnType<typeof copyAudit.collectCopyCandidates> | null} [copy] 文案一致性读数（null = 没跑成）
 * @param {string | null} [copyError] 文案读数没跑成的原因
 * @returns {string}
 */
function renderReport(readings, shared, inventory, copy = null, copyError = null) {
  const lines = [];
  const views = readings.filter((r) => r.kind === "view").length;
  const sections = readings.filter((r) => r.kind === "section").length;
  const surfaces = readings.filter((r) => r.kind === "surface").length;
  const totalCandidates =
    readings.reduce((sum, r) => sum + r.candidates.length, 0) + shared.candidates.length;
  const byLevel = { P0: 0, P1: 0, P2: 0 };
  for (const r of readings) {
    for (const c of r.candidates) {
      byLevel[c.level] += 1;
    }
  }
  for (const c of shared.candidates) {
    byLevel[c.level] += 1;
  }

  lines.push(
    `${TAG} 界面清单：${views} 个导航视图 + ${sections} 个设置分区 + ${surfaces} 个附属界面 = ${readings.length} 屏`,
  );
  lines.push(
    `${TAG} 评审项候选：${totalCandidates} 处（P0 ${byLevel.P0} · P1 ${byLevel.P1} · P2 ${byLevel.P2}）—— **候选不是判决**，提单前逐条读代码确认`,
  );
  if (inventory.missing.length > 0) {
    lines.push(`${TAG} ⚠ 清单缺口（这些界面没进审计面）：${inventory.missing.join(" · ")}`);
  }
  if (inventory.drift.length > 0) {
    lines.push(`${TAG} ⚠ 清单漂移：`);
    for (const d of inventory.drift) {
      lines.push(`  · ${d}`);
    }
  }

  readings.forEach((r, index) => {
    const m = r.machine;
    lines.push("");
    lines.push(
      `── ${index + 1}/${readings.length} ${r.label}（${r.id}）· ${r.kind} · 独占 ${r.files.length} 份文件`,
    );
    lines.push(
      `   机器读数：离档间距 ${m.spacingSites} 处（未登记角色 ${m.spacingUnregistered}）· ` +
        `实心主按钮 ${m.ctaFiles} 份（超预算 ${m.ctaOverBudget}）· ` +
        `调色板裸类 ${m.paletteHits} 处（超基线文件 ${m.paletteOverBaseline}）· 渐变文字 ${m.gradientText} 处`,
    );
    if (r.candidates.length === 0) {
      lines.push("   候选：无");
      return;
    }
    lines.push(...renderCandidates(r.candidates, "   "));
  });

  lines.push("");
  lines.push(`── 共享文件（${shared.files.length} 份，被两屏以上共用 ⇒ 单列一份，不逐屏重复提单）`);
  lines.push(
    `   机器读数：离档间距 ${shared.machine.spacingSites} 处（未登记角色 ${shared.machine.spacingUnregistered}）· ` +
      `实心主按钮 ${shared.machine.ctaFiles} 份（超预算 ${shared.machine.ctaOverBudget}）· ` +
      `调色板裸类 ${shared.machine.paletteHits} 处 · 渐变文字 ${shared.machine.gradientText} 处`,
  );
  if (shared.candidates.length === 0) {
    lines.push("   候选：无");
  } else {
    lines.push(...renderCandidates(shared.candidates, "   "));
  }

  lines.push("");
  if (copyError) {
    lines.push(`── 文案一致性：读数没跑成 —— ${copyError}`);
  } else if (copy) {
    lines.push(copyAudit.renderCopyReport(copy));
  }

  return lines.join("\n");
}

/* ── CLI ──────────────────────────────────────────────────────────── */

/**
 * @param {string[]} argv
 * @returns {{ screen: string | null, json: boolean }}
 */
function parseArgs(argv) {
  /** @type {string | null} */
  let screen = null;
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--screen") {
      screen = argv[i + 1] ?? null;
      i += 1;
    } else if (arg?.startsWith("--screen=")) {
      screen = arg.slice("--screen=".length);
    } else if (arg === "--help" || arg === "-h") {
      screen = null;
    }
  }
  return { screen, json };
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
function main(argv) {
  const { screen, json } = parseArgs(argv);
  const inventory = buildInventory();
  if (inventory.screens.length === 0) {
    console.error(`${TAG} 界面清单派生失败（读不到导航注册表）—— 退 2，不冒充「已审完」`);
    return 2;
  }
  const selected = inventory.screens.filter((s) =>
    screen ? s.id === screen || s.label.includes(screen) : true,
  );
  const { readings, shared } = buildReadings(selected, inventory.screens);

  /** @type {ReturnType<typeof copyAudit.collectCopyCandidates> | null} */
  let copy = null;
  /** @type {string | null} */
  let copyError = null;
  try {
    copy = copyAudit.collectCopyCandidates();
  } catch (error) {
    copyError = error instanceof Error ? error.message : String(error);
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          summary: {
            screens: readings.length,
            candidates:
              readings.reduce((sum, r) => sum + r.candidates.length, 0) + shared.candidates.length,
            copyCandidates: copy?.candidates.length ?? 0,
          },
          missing: inventory.missing,
          drift: inventory.drift,
          screens: readings,
          shared: {
            files: shared.files,
            usage: Object.fromEntries(shared.usage),
            machine: shared.machine,
            candidates: shared.candidates,
          },
          copy: copy ?? { error: copyError },
        },
        null,
        2,
      ),
    );
  } else {
    console.log(renderReport(readings, shared, inventory, copy, copyError));
  }

  if (inventory.missing.length > 0 || inventory.drift.length > 0) {
    console.error(
      `${TAG} 清单不完整（缺 ${inventory.missing.length} 屏 / 漂移 ${inventory.drift.length} 处）—— 退 2：本次读数不覆盖全部界面`,
    );
    if (copyError) {
      console.error(`${TAG} 文案一致性读数也没跑成（${copyError}）`);
    }
    return 2;
  }
  if (copyError) {
    console.error(`${TAG} 文案一致性读数没跑成（${copyError}）—— 退 2：本次读数不覆盖文案一致性`);
    return 2;
  }
  return 0;
}

module.exports = {
  PROBES,
  attributeValue: probes.attributeValue,
  buildReadings,
  collectCopyCandidates: copyAudit.collectCopyCandidates,
  collectTsxFiles: copyAudit.collectTsxFiles,
  enclosingTag: probes.enclosingTag,
  lineAt: probes.lineAt,
  literalAt: probes.literalAt,
  openingTag: probes.openingTag,
  ownChildren: probes.ownChildren,
  parseVocabulary: copyAudit.parseVocabulary,
  probeEmptyState: probes.probeEmptyState,
  probeFocusRing: probes.probeFocusRing,
  probeIconSystem: probes.probeIconSystem,
  probeLongText: probes.probeLongText,
  probePrimitiveOverride: probes.probePrimitiveOverride,
  probeTouchTarget: probes.probeTouchTarget,
  readMachineFacts,
  readScreen,
  renderCopyReport: copyAudit.renderCopyReport,
  renderReport,
  scanLiterals: probes.scanLiterals,
  stripCommentsKeepLines,
  topLevelAttributes: probes.topLevelAttributes,
};

if (require.main === module) {
  process.exit(main(scriptArgs()));
}
