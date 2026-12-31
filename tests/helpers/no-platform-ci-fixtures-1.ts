import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/** 读仓库内文件（相对路径），集中一处方便阅读。 */
export function readFileAt(root: string, rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}
import {
  registeredDisabledGates as disabledGatesImpl,
  registeredGateOrder as gateOrderImpl,
} from "../../scripts/ci/ci-gate-names.mjs";

export const ROOT = path.resolve(import.meta.dirname, "../..");
/**
 * 自动触发型 CI 配置的仓库相对路径（确切名字，文件形态）。
 * 只收「平台一读就无条件跑」的形态：`.cnb.yml` 与 `.github/workflows` 是当前形态（＃2978 双远端镜像），其余只是「换个平台」的等价形态。
 * 判据拦的是这件事，不是某个文件名；多出来的任何一项仍是违规。
 */
export const CI_CONFIG_FILES = [
  ".cnb.yml",
  ".cnb.yaml",
  ".gitlab-ci.yml",
  "azure-pipelines.yml",
  ".drone.yml",
  ".woodpecker.yml",
  "Jenkinsfile",
];

/** 目录形态的 CI 配置位。 */
export const CI_CONFIG_PATHS = [".github/workflows", ".buildkite/pipeline.yml"];

/**
 * 本仓当前**登记在册**的 CI 配置（其余任何 CI 形态都不许出现）。
 * 具名常量而非 `[0]`：`noUncheckedIndexedAccess` 下每次下标访问都是「可能 undefined」，会把意图摊成满文件可选链。
 * `.github/workflows`（＃2978）是旁路验证档：cnb 仍是合并守卫，GH 读数只对账不拦；与 `.cnb.yml` 并行，退役两处同批收。
 */
export const REGISTERED_CI_CONFIG = ".cnb.yml";
export const REGISTERED_CI_CONFIGS: ReadonlyArray<string> = [
  REGISTERED_CI_CONFIG,
  ".github/workflows",
];

export const CI_NAMES = new Set([...CI_CONFIG_FILES, ...CI_CONFIG_PATHS]);

/** 从一组仓库相对路径里挑出「是 CI 配置」的那些（匹配逻辑，可复算）。 */
export function ciConfigsAmong(entries: Array<string>): Array<string> {
  return entries.filter((rel) => CI_NAMES.has(rel));
}

/** 仓库根的一层目录项 + 已知 CI 目录位（判据的真实扫描面）。 */
export function repoTopLevel(): Array<string> {
  const top = readdirSync(ROOT, { withFileTypes: true }).map((e) => e.name);
  const nested = CI_CONFIG_PATHS.filter((rel) => existsSync(path.join(ROOT, ...rel.split("/"))));
  return [...top, ...nested];
}

/**
 * 平台侧配置的**形态契约** —— 每一条写错了都不报错、只是静默不干该干的事，所以必须由判据守。
 * 以文本核对（不引 YAML 解析器：本文件每次提交都跑，加依赖不划算；匹配面窄到不误伤注释措辞）。
 */
/**
 * 自托管临时镜像出口（2026-12-27 起，核时配额耗尽驱动）：两条镜像流水线**临时**迁到
 * 自托管 win（`namespace: group` + `tags: [win]`，不参与核时计费），并保留平台池原形态的
 * 回退留档。它们不吃 `*common` 锚点（runner / lock 全自带），所以锚点计数、锁计数两处要
 * 同额扣掉；名单不许泛化成「自带 runner 的都放行」（等于关掉判据）。
 */
export const SELF_HOSTED_MIRROR_PIPELINES = ["GitHub master 镜像（自托管临时）"] as const;

/** 质量门禁（§13.5.36 迁平台池；2026-12-22 按业主指令迁回自托管 win，§13.5.40）：主列只剩站内回读一格，形态见专用 describe。 */
export const PR_GATE_PIPELINE = "质量门禁" as const;

/* 判决链收敛后不再有第二条 CNB 回调 build。 */

/** 从 `- name:` 那一行起，收到**下一个 2 空格事件键**为止（含 push 之后的事件）。 */
export function nextEventAt(text: string, from: number): number {
  const rest = text.slice(from).split("\n").slice(1).join("\n");
  const m = /\n {2}[a-zA-Z_][\w"-]*:/.exec(rest);
  return m ? from + 1 + m.index : text.length;
}

/** 从某个顶层锚点（`.xxx: &xxx`）起，收到**下一个顶层键**为止（剥注释后判：
 *  顶层锚点与分支键（如 `master:`）都算 —— `.gates` 之后可以一个锚点都没有，
 *  只到 `master:` 那一行；收到文件尾会把后面所有流水线的 script 行吞进来，
 *  让「锚点段」判据对着全文件跑出假读数（2026-12-22 再反转批次的实测）。
 *  锚点名必须带**前导点**（`.gates:`），否则起始行自己的残段（「gates: &gates」）
 *  会当场命中、把正文段截成空。 */
export function nextAnchorAt(text: string, from: number): number {
  const nl = text.indexOf("\n", from);
  if (nl === -1) {
    return text.length;
  }
  const rest = text.slice(nl);
  const m = /^[^\s#]/m.exec(rest);
  return m ? nl + m.index : text.length;
}

/** 取某个事件键下那一段原文（到下一个 2 空格事件键为止）；取不到给空串。 */
export function configEventBlock(text: string, event: string): string {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `  ${event}:`);
  if (start === -1) {
    return "";
  }
  const out: Array<string> = [];
  for (const line of lines.slice(start + 1)) {
    if (/^ {2}\S/.test(line)) {
      break;
    }
    out.push(line);
  }
  return out.join("\n");
}

export const CONFIG_SHAPE: Array<{ mustMatch: RegExp; why: string }> = [
  {
    mustMatch: /^master:\s*$/m,
    why: "顶层必须是「分支: { 事件: [流水线] }」形态（\u00231229 的根因是顶层直接写 stages:/jobs:，匹配不到任何事件）",
  },
  {
    mustMatch: /namespace:\s*group\b/,
    why: "必须声明 runner.namespace: group，否则会静默回落到计费的平台公共池",
  },
  {
    mustMatch: /^\s*tags:\s*\n\s+-\s*\S+/m,
    why: "必须声明非空 tags（「与」关系，每个 tag 都要出现在节点标签上）",
  },
  {
    mustMatch: /^\s*pull_request:\s*$/m,
    why: "必须挂 pull_request（质量门禁不合并就该拦住）",
  },
  {
    mustMatch: /^\s*push:\s*$/m,
    why: "必须挂 push（master 合并形态复核）",
  },
  {
    mustMatch: /定时档的执行者已从这台机迁到 GitHub Actions/,
    why:
      "定时重档已迁 GitHub Actions：这条锚点句在配置里，说明「这里没有 crontab」是**被说明过的决策**，" +
      "不是谁顺手删了两行。定时是否真的不存在、GA 侧两条 schedule 是否真的在，" +
      "由「定时档不在本机、在 GA」那条反向用例逐项钉住 —— 不在这里用一条正则两头顾",
  },
];

/**
 * **stage script 的 PowerShell 语法必须兼容宿主 5.1**：`.cnb.yml` 在自托管 Windows 节点上默认由 Windows PowerShell 5.1 执行（与 `scripts/entry-common.ps1` 的 `#Requires` 同口径）。
 * PS 7 独有写法在 5.1 是**解析期错误**：整段脚本一行都不执行就非零退出，报错停在语法上；\u00231959 首跑 `?.` 让 `工具链自证` 0.9s 就红，形态与「宿主缺工具链」逐字同形。
 * 判据按码位扫 script 代码行（先剥行内注释），只认「7 有、5.1 没有」的形状，每条都是解析期错误。
 */
export const PS7_ONLY: Array<{ instead: string; pattern: RegExp; what: string }> = [
  {
    pattern: /\?\./,
    what: "`?.` null 条件运算符（PS 7+）",
    instead: "先 `$o = Get-Command X -ErrorAction SilentlyContinue` 再 `if ($o) { $o.Source }`",
  },
  {
    pattern: /\?\?/,
    what: "`??` null 合并运算符（PS 7+）",
    instead: "`if ($null -eq $x) { … } else { $x }`",
  },
  {
    pattern: /::new\(/,
    what: "`::new()` 构造简写（PS 5 才有，5.1 无）",
    instead: "`New-Object <类型>` 或 `[<类型>]::new()` 的 5.1 可用形态",
  },
  {
    pattern: /-AsHashtable\b/,
    what: "`ConvertFrom-Json -AsHashtable`（PS 7+）",
    instead: "`ConvertFrom-Json` 后按 `PSCustomObject` 取属性",
  },
];

/**
 * 扫 `.cnb.yml` 的 stage script 块，回读「哪些行用了 PS 7 才有的语法」。
 * `script: |` 正文按**缩进**收口（回到同级或更浅即结束），只扫代码不碰别的键；行内注释先剥 —— 判据说明里正当地会写出这些形状。
 * @returns 每条违规的 `行号: 说明`
 */
export function ps7OnlySyntaxIn(text: string): Array<string> {
  const lines = text.split("\n");
  const found: Array<string> = [];
  /* 正文缩进：`script: |` 自己的列 + 默认 2（块标量必须比键更深）。
   * 键可能写成 `script: |` 也可能写成列表项 `- script: |`，两种都收。 */
  let bodyIndent: number | null = null;
  lines.forEach((raw, i) => {
    const scriptStart = /^(?<indent>\s*)(?:-\s+)?script:\s*\|\s*$/.exec(raw);
    if (scriptStart) {
      bodyIndent = (scriptStart.groups?.["indent"] ?? "").length + 2;
      return;
    }
    if (bodyIndent === null) {
      return;
    }
    // 块结束：出现缩进不比正文深的非空行。
    if (raw.trim() !== "" && raw.length - raw.trimStart().length < bodyIndent) {
      bodyIndent = null;
      return;
    }
    const code = raw.replace(/#.*$/, "");
    for (const { pattern, what, instead } of PS7_ONLY) {
      if (pattern.test(code)) {
        found.push(`第 ${i + 1} 行：${what}（改用 ${instead}）`);
      }
    }
  });
  return found;
}

/**
 * `.cnb.yml` 的 `env` 中 **stage 名有序清单**（`COMFYAPP_CI_GATES`）。顺序是事实：`单元测试` 必须排在 `Python 可用性` 之后 —— 缺 Python 时那一步照旧往下跑，
 * 而 `单元测试` 实测跑满 2h24m 被 8640s 墙钟掐断（`cnb-jt3-1k5071kou`），只剩 `timeout … exceeded` ⇒ 后面的 stage 要么看不到、要么在最贵处才看到。
 * 解析 `>-` 折叠标量、按 `,` 切名。@param text 原文；@returns stage 名（已 trim），`[]` = 键不在（调用方判红）。
 */
/* 实现见 `scripts/ci/ci-gate-names.mjs`（判据脚本与三处消费它的测试共用同一份解析，
 * 不各写一遍 —— §12.12 / §12.18）。 */
export function registeredGateOrder(text: string): Array<string> {
  return gateOrderImpl(text);
}

/**
 * `.cnb.yml` 的 `env` 中**临时停用** stage 清单（`COMFYAPP_CI_DISABLED_GATES`）：屏蔽 stage 的两半（`.gates` 注释掉条目、从 `GATES` 摘名）都不报错，
 * 于是「临时停用」与「永久删除」在配置里逐字同形、评审只能猜。名字在此 = 被停用；不在 `GATES` 也不在此 = 被删除（判据点名）。
 * 与 `registeredGateOrder` 同一份折叠标量解析；`[]` = 键不在或为空，调用方不能据此推断「没有停用的」。
 */
/* 实现见 `scripts/ci/ci-gate-names.mjs`（同一份解析，三处消费共用）。 */
export function registeredDisabledGates(text: string): Array<string> {
  return disabledGatesImpl(text);
}

/**
 * 每日档的执行面自 \u00233504 起全部在 GA：`.github/workflows/daily.yml` 是「每天跑什么」
 * 的唯一事实源。逻辑格名 ⇄ step 名的对照登记在 `scripts/ci/ci-ga-trigger-map.mjs` 的
 * `DAILY_GATE_EXECUTORS`（判据 import 它，不在这里重抄）。
 * 顺序即执行序（**重格链**单 job 串行，与 CNB 每日档同一工作区语义对齐）：
 *   单元测试排最后（业主口径「最容易出问题的放最后」）—— 「必须最后」由下面判据钉住。
 * ⚠️ 这份文件现在有**两个 job**：`daily`（重格链）与 `daily-failure-issue`（失败立案，
 * `needs: daily`）。所以「有没有执行者」与「谁排在谁前面」是两个不同的问题，各用各的取法：
 *   · 成员资格（总账 / 新鲜度 / 撤档对账）⇒ `gaDailySteps()`，**整份文件**的 step；
 *   · 顺序（前提格 / 尾巴 / 最后一个会红的格）⇒ `gaDailyJobSteps()`，**只 `daily` 那个 job**。
 * 混用会让顺序判据把另一个 job 的 step 也算进来 —— 那种红指不到真正的执行序。
 */
export const DAILY_YML = ".github/workflows/daily.yml" as const;

/** GA workflow 的 steps 在 6 空格缩进层（`jobs.<id>.steps`）。 */
export const GA_STEP_RE = /^ {6}- name: (?<name>.+?)[ \t]*$/gm;

/** 已被 YAML 解析过的那份 workflow 里，某个 step 名在**原文**里的写法（解析器把引号剥掉了，原文有）。 */
export const QUOTED_STEP_NAME_RE =
  /^ {6}- name: (?<quote>["'])(?<name>[^"'\n]*?)\k<quote>[ \t]*$/gm;

/**
 * YAML **单引号 / 双引号字符串**形态的 step 名 ⇒ 解析出来的值。
 *
 * 为什么需要它：这一族判据按文本行取 step 名，而 step 名有两种合法写法 ——
 * 裸标量（`- name: UI/逻辑分离`）与带引号的字符串。**以反引号开头的名字只能写带引号那一种**：
 * 裸标量以保留字符开头会让整份 workflow 无法解析（PR \u00235537 的现场：新加那格写成
 * `` - name: `@ts-nocheck` 台账 `` ⇒ `Plain value cannot start with reserved character`，
 * GA 侧一行都跑不起来）。而带引号时**取值 ≠ 原文**（引号是语法，不进值）——
 * 不归一的话，`GA_STEP_RE` 取到的是 `'`@ts-nocheck` 台账'`（连引号一起），
 * 与门格总账 / `gaPrGateSteps()` 认的那个名字逐字不等 ⇒ 一对本该相同的名字被判成缺一格。
 *
 * ⚠️ 这不是「第二份清单」：清单仍只有一处 —— workflow 文件本身；这里只把**同一份原文**
 * 的两种合法写法归一成同一个值（§12.18 的口径是「不抄第二份」，不是「不许读同一份两次」）。
 *
 * @param line 原文那一行（含 `- name:` 前缀）
 * @returns 引号形态下的值；不是引号形态 ⇒ `null`（调用方回落原文）
 */
export function stepNameValue(line: string): string | null {
  const m = QUOTED_STEP_NAME_RE.exec(line);
  return m?.groups?.["name"] ?? null;
}

/** 从一段 workflow 原文里取出 step 名（引号形态归一成值，裸标量原样）。 */
export function stepNames(text: string): Array<string> {
  const out: Array<string> = [];
  for (const m of text.matchAll(GA_STEP_RE)) {
    const raw = m.groups?.["name"] ?? "";
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const line = m[0] ?? "";
    out.push(stepNameValue(line) ?? raw);
  }
  return out;
}

/**
 * GA workflow 里某个 job 的块原文（从 `  <id>:` 行起，到下一个 2 空格缩进的非空行为止 ——
 * 那要么是下一个 job，要么是挂在它头上的注释段）；取不到给 null。
 */
export function gaJobBlock(file: string, jobId: string): string | null {
  const text = readFileAt(ROOT, file);
  const marker = `  ${jobId}:`;
  const at = text.indexOf(`\n${marker}\n`);
  if (at === -1) {
    return null;
  }
  const start = at + 1;
  const after = start + marker.length;
  const next = text.slice(after).search(/\n {2}\S/);
  return next === -1 ? text.slice(start) : text.slice(start, after + next);
}

/**
 * `daily` 那一个 job 的 step 名有序清单 —— **顺序判据专用**（见上面那段两个 job 的分工）。
 * 取不到 job 块时给空数组，由调用方的「清单非空」前置断言接住（不静默恒放行）。
 */
export function gaDailyJobSteps(): Array<string> {
  const block = gaJobBlock(DAILY_YML, "daily") ?? "";
  return stepNames(block);
}

/**
 * GA daily.yml 的 step 名有序清单（判据的匹配面就是这些**逐字**名字；
 * 改 step 名必须同批改 `DAILY_GATE_EXECUTORS` 与总账）。
 */
export function gaDailySteps(): Array<string> {
  return stepNames(readFileAt(ROOT, DAILY_YML));
}

/** GA workflow 里某个 step 的块原文（从 `- name:` 行起到下一个 step 为止）；取不到给 null。 */
export function gaStepBlock(file: string, name: string): string | null {
  const text = readFileAt(ROOT, file);
  const marker = `      - name: ${name}`;
  const start = text.indexOf(marker);
  if (start === -1) {
    return null;
  }
  const next = text.indexOf("\n      - name:", start + 1);
  return text.slice(start, next === -1 ? text.length : next);
}

/**
 * GA daily.yml 里**不进门格总账**的前提设施 step：检出是 checkout 动作、装 pnpm /
 * 装 Node 是工具链准备，环境证据是 `if: failure()` 的诊断读数（恒不判红）。
 * 它们不是门格 —— 总账 ⇄ step 名双向对账时把这几行豁免掉（豁免名单是显式的：
 * 悄悄加一个「不判红也不立案」的 step 仍会被多出来的一格红）。
 * 后两行属于 `daily-failure-issue` 那个 job（\u00233563 起立案是下游 job）：它不装依赖，
 * 所以只有检出与装 Node 两件设施，没有「装 pnpm」。
 */
export const GA_DAILY_INFRA_STEPS: ReadonlyArray<string> = [
  "检出",
  "装 pnpm（按 package.json 的 packageManager 钉死版）",
  "装 Node（engines 下限 26.12.1；镜像预装只到 24，必须显式）",
  "环境证据（失败时：dmesg 的 OOM 行 + 内存读数）",
  "检出（立案脚本在仓库里）",
  "装 Node（engines 下限 26.12.1；脚本只吃 node:*）",
  /* ISSUE \u00235391：Bundle 读数写进 CI 摘要是**纯读数档**（恒退 0、不判定、不改基线），
   * 与「环境证据」同族 —— 它不进门格总账（总账记的是会判成败的格）。判据红不红仍由
   * 同档「生产构建」里的 check-bundle-budget 回答，这一步只把读数摆到摘要。 */
  "Bundle 体积读数（摘要，非判定）",
  /* 装 ffmpeg 是 three 首帧预览的合成前置（前提铺装，恒不判红）：
   * 判红的是它后面的「全量E2E」，与「装依赖 / 装 Node」同族。 */
  "装 ffmpeg（代码成片 three 首帧预览的合成前置）",
];

/**
 * GA **PR 门禁** workflow（PR 主列的代码判据都在它里面）。
 *
 * 这一档是 2026-11-13 补的第四个面（ISSUE \u00233662）：此前总账只认三份清单
 * （CNB 的 PR / push / GA daily.yml），**GA 的 PR job 一处都不在** ⇒
 * 「记成 retired 却仍在 PR 上跑」这一形态对判据是隐形的。
 */
export const PR_GATE_YML = ".github/workflows/pr-gate.yml" as const;
