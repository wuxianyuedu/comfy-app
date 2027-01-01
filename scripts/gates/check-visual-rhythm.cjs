#!/usr/bin/env node
/**
 * **间距只走挡位，挡位之外的值必须有人认领；一屏只留一个主按钮。**
 *
 * ## 治的形态（ISSUE #5743）
 *
 * 本仓的「字号」「配色」「圆角」「z 层级」都各有判据，只有**间距节奏**一直是手感：
 * `docs/standards/03` 此前只写了一行「`--spacing` 是默认 0.25rem」。于是量出来是这样：
 * 一次扫描 1257 个业务文件、4149 处 `p|m|gap-*`，其中 **97 处在十档挡位之外**
 * （14px 60 处、40px 22 处、48px 8 处、56px 2 处…），每一处都「看着无所谓」，
 * 合起来就是「块与块之间的呼吸不匀」。同一批里还有 9 份业务文件摆了 ≥2 枚实心主按钮
 * （`SeriesOrganizer` 一个面板 5 枚），等于一屏没有主次。
 *
 * ## 判据（两条，都是硬闸）
 *
 * ① **间距挡位**：`p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y` 的数值必须落在
 *    十档挡位上：`0 / 0.5 / 1 / 1.5 / 2 / 2.5 / 3 / 4 / 5 / 6 / 8`
 *    （0 / 2 / 4 / 6 / 8 / 10 / 12 / 16 / 20 / 24 / 32px）。挡位之外的值不是不许用 ——
 *    是**必须登记角色**（`scripts/gates/.visual-rhythm.json` 的 `spacingRoles`）：
 *    「14px 是画布节点内的密集行距」「40px 是页面级留白」这类句子写不出来，
 *    就说明它是一次性像素。**反向也判**：登记了却一处都不剩（有豁免权、没有实物）⇒ 红。
 * ② **强调预算**：每份文件的 `variant="primary-solid"` / `variant="gradient"` 数不得超过
 *    登记值（缺省 1）。逐条目的实心按钮（`.map()` 里那枚）同样计入 ——
 *    每一行都在喊，整屏就没有主次，那正是 #5743 量到的形态。存量按文件挂账，
 *    每条都要写清「为什么这一屏有两个同等重要的动作」。
 *
 * ## 边界（写清楚，别读成「都管了」）
 *
 * · **不管** `size-*` / `w-*` / `h-*` / `min-w-*`：它们是元素自身的几何，不是块与块的节奏
 *   （`size-[10px]` 那类字形几何由 `tw4-spacing-canonical.mjs` 管等价改写）。
 * · **不管负边距**（`-mt-2` 一类）：形态是「负号开头的工具类」，本轮没有消费者，
 *   不收进正则 —— 将来要用先在这里补一条并配用例。
 * · **`src/components/ui/**` 不在面上**：那是 shadcn 生成目录（`pr-7` / `p-18` 是上游原样）。
 * · **近接比例（组内 ≤ 组间 1/2）与齐边线判不了**：它们要看盒子几何与兄弟关系，
 *   静态正则判不出「这两个 div 是同一组的兄弟」。那一半是规范条文 + 评审清单
 *   （§3.14.3 / §3.14.4），别在这里假装有执行者。
 *
 * ## 三态
 *
 * 命中 ⇒ 退 1；干净 ⇒ 退 0；登记表读不到 / 解析不了 ⇒ 退 2（判据没跑成，不冒充干净）。
 * `--report` 只出读数，不判失败。
 */
const fs = require("node:fs");
const path = require("node:path");

const { walkForScan, readForScan, vanishedNote } = require("./gate-scan-read.cjs");
const { gateFail, gatePass, indentItems } = require("../ci/ci-log.mjs");
const { stripComments } = require("../../tests/helpers/strip-comments.ts");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(scriptArgs());
const REPORT_ONLY = ARGS.has("--report");
const TAG = "[visual-rhythm]";

const REGISTRY_PATH = path.join(__dirname, ".visual-rhythm.json");
const SCAN_ROOT = path.join(ROOT, "src");
const SKIP_FILE_RE = /\.(?:test|spec|stories)\.tsx?$/;
const SKIP_DIR_PARTS = ["/components/ui/", "/components/ui"];

/** 十档挡位（Tailwind spacing 步进值；× 4px = 实际像素）。 */
const LADDER = new Set(["0", "0.5", "1", "1.5", "2", "2.5", "3", "4", "5", "6", "8"]);

/** 间距工具族：只收「块与块之间」的那一族（边界见文件头）。 */
const SPACING_TOOLS = [
  "p",
  "px",
  "py",
  "pt",
  "pb",
  "pl",
  "pr",
  "m",
  "mx",
  "my",
  "mt",
  "mb",
  "ml",
  "mr",
  "gap",
  "gap-x",
  "gap-y",
];
const SPACING_RE = new RegExp(
  `(?<![\\w-])(?:${SPACING_TOOLS.join("|")})-(\\d+(?:\\.\\d+)?)(?![\\w.])`,
  "g",
);

/** 实心主按钮：品牌实心与品牌渐变（`primary` 是品牌淡底的次级档，不计入预算）。 */
const PRIMARY_CTA_RE = /variant="(?:primary-solid|gradient)"/g;

/* 缺省预算：一份文件一枚主按钮。刻意不做顶层具名常量 —— `.gate-thresholds.json`
 *  只认顶层具名数值，而这一格是「规则本身的缺省档」，判据每次都用同一句话念它。 */

/**
 * 仓库相对路径（正斜杠；日志与登记表都用这一种写法）。
 * @param {string} abs
 * @returns {string}
 */
function relOf(abs) {
  return path.relative(ROOT, abs).split(path.sep).join("/");
}

function readRegistry() {
  let raw;
  try {
    raw = fs.readFileSync(REGISTRY_PATH, "utf8");
  } catch (error) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string"
        ? error.code
        : "unknown";
    console.error(
      `${TAG} 读不到登记表 ${relOf(REGISTRY_PATH)}（${code}）——` +
        `按 fail-closed 判定为「判据没跑成」，以 exit 2 结束（不冒充干净）。`,
    );
    process.exit(2);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : "parse error";
    console.error(`${TAG} 登记表 ${relOf(REGISTRY_PATH)} 不是合法 JSON（${message}）——exit 2。`);
    process.exit(2);
  }
  const roles = parsed?.spacingRoles;
  const budgets = parsed?.emphasisBudget;
  if (!roles || typeof roles !== "object" || !budgets || typeof budgets !== "object") {
    console.error(`${TAG} 登记表缺少 spacingRoles / emphasisBudget 两段 —— exit 2（不冒充干净）。`);
    process.exit(2);
  }
  return { roles, budgets };
}

/** 扫描面：`src/**` 的 `.ts` / `.tsx`，去掉用例、故事与 shadcn 生成目录。 */
function collectFiles() {
  /** @type {string[]} */
  const out = [];
  for (const abs of walkForScan(SCAN_ROOT, /\.(?:ts|tsx)$/)) {
    if (SKIP_FILE_RE.test(abs)) {
      continue;
    }
    const rel = relOf(abs);
    if (SKIP_DIR_PARTS.some((part) => rel.includes(part))) {
      continue;
    }
    out.push(abs);
  }
  return out;
}

/**
 * 一份源码文本 → 两条规则的原始命中（**纯函数**，用例直接喂字符串跑它）。
 *
 * 之所以把它拆出来：判据的两条规则（挡位、预算）都有自己的正则，而「正则写漂了会
 * 静默全绿」是本仓一类踩过的坑（§Shapes ④ 那条「判据自己先验一次量具」）。用例
 * 拿合成源码打这个函数，就不必往 `src/` 里写探针文件去验判决。
 *
 * @param {string} code 已剥注释的源码
 * @returns {{ spacing: Array<{ token: string, line: number }>, cta: number }}
 *   `spacing` 是离档候选（`token` 原样文本如 `p-13`，`line` 从 1 起）
 */
function scanCode(code) {
  /** @type {Array<{ token: string, line: number }>} */
  const spacing = [];
  let cta = 0;
  code.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(SPACING_RE)) {
      if (!LADDER.has(match[1] ?? "")) {
        spacing.push({ token: match[0], line: index + 1 });
      }
    }
    const hits = line.match(PRIMARY_CTA_RE);
    if (hits) {
      cta += hits.length;
    }
  });
  return { spacing, cta };
}

function main() {
  const { roles, budgets } = readRegistry();
  const registeredValues = new Set(Object.keys(roles));
  const files = collectFiles();

  /** 离档值 → 落点（用于正向判与报告）。 */
  const offLadderSites = new Map();
  /** 实心主按钮计数（相对路径 → 数）。 */
  const ctaCounts = new Map();
  let vanished = 0;

  for (const abs of files) {
    const raw = readForScan(abs);
    if (raw === null) {
      vanished += 1;
      continue;
    }
    const rel = relOf(abs);
    const { spacing, cta } = scanCode(stripComments(raw));
    for (const { token, line } of spacing) {
      const value = token.slice(token.lastIndexOf("-") + 1);
      const sites = offLadderSites.get(value) ?? [];
      sites.push(`${rel}:${line}  ${token}`);
      offLadderSites.set(value, sites);
    }
    if (cta > 0) {
      ctaCounts.set(rel, (ctaCounts.get(rel) ?? 0) + cta);
    }
  }

  const items = [];
  // ① 正向：未登记的离档值
  for (const [value, sites] of [...offLadderSites].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    if (registeredValues.has(value)) {
      continue;
    }
    for (const site of sites) {
      items.push(
        `${site}  离档间距 ${value}（${Number(value) * 4}px）没有登记角色` +
          `（挡位：0/2/4/6/8/10/12/16/20/24/32px；要留这一档就在 ` +
          `scripts/gates/.visual-rhythm.json 的 spacingRoles 写清「它是什么角色的几何」）`,
      );
    }
  }
  // ② 反向：登记了但没有实物
  for (const value of [...registeredValues].sort((a, b) => Number(a) - Number(b))) {
    if (offLadderSites.has(value)) {
      continue;
    }
    items.push(
      `scripts/gates/.visual-rhythm.json  spacingRoles["${value}"] 已登记，但源码里一处消费者都没有` +
        `（有豁免权、没有实物 ⇒ 删掉这一条，别让登记表描述一个不存在的东西）`,
    );
  }
  // ③ 强调预算
  for (const [rel, count] of [...ctaCounts].sort((a, b) => b[1] - a[1])) {
    const entry = budgets[rel];
    const declared = typeof entry === "number" ? entry : entry?.budget;
    /* 缺省档就是「一屏一个」：没登记的文件按 1 判。 */
    const budget = typeof declared === "number" ? declared : 1;
    if (count <= budget) {
      continue;
    }
    items.push(
      `${rel}  实心主按钮 ${count} 枚 > 预算 ${budget}` +
        `（一屏一个主操作：次级动作降 \`primary\` / \`outline\`，三级降 \`ghost\`；` +
        `确有并列的主操作才在 .visual-rhythm.json 的 emphasisBudget 登记，并写清 why）`,
    );
  }
  // ④ 登记表自身的形状：每条都要有数字预算与理由；被登记的文件必须还在
  //（挂账挂在已删除/改名的文件上等于一条永远不生效的豁免）
  for (const [rel, entry] of Object.entries(budgets)) {
    if (typeof entry === "number") {
      items.push(
        `scripts/gates/.visual-rhythm.json  emphasisBudget["${rel}"] 只有数字、没有 why` +
          `（挂账要写清「为什么这一屏有两个同等重要的动作」，否则就是免死金牌）`,
      );
      continue;
    }
    if (typeof entry?.budget !== "number") {
      items.push(`scripts/gates/.visual-rhythm.json  emphasisBudget["${rel}"].budget 不是数字`);
    }
    if (typeof entry?.why !== "string" || entry.why.trim() === "") {
      items.push(`scripts/gates/.visual-rhythm.json  emphasisBudget["${rel}"].why 为空`);
    }
    if (!fs.existsSync(path.join(ROOT, rel))) {
      items.push(
        `scripts/gates/.visual-rhythm.json  emphasisBudget["${rel}"] 指向的文件不存在` +
          `（改名/删除后没跟着改 ⇒ 这条挂账在守一个不存在的东西）`,
      );
    }
  }

  const tail = vanishedNote(vanished);
  const offLadderTotal = [...offLadderSites.values()].reduce((sum, sites) => sum + sites.length, 0);
  const registeredFiles = Object.keys(budgets).length;

  if (REPORT_ONLY) {
    console.log(
      `${TAG} 扫描 ${files.length} 个业务源文件：离档间距 ${offLadderTotal} 处（` +
        `已登记 ${[...registeredValues].length} 个值）/ 实心主按钮超预算 ${items.filter((i) => i.includes("实心主按钮")).length} 份；` +
        `强调预算登记 ${registeredFiles} 份${tail}`,
    );
    if (items.length > 0) {
      console.log(indentItems(items));
    } else {
      console.log(`${TAG} --report：0 处违规（只出清单，不判失败）。`);
    }
    return 0;
  }

  if (items.length > 0) {
    gateFail(TAG, items, {
      subject: "间距离档 / 一屏多个主按钮",
      hint:
        "间距只走挡位（0/2/4/6/8/10/12/16/20/24/32px），挡位之外的值在 " +
        "scripts/gates/.visual-rhythm.json 登记角色；一屏只留一个实心主按钮。" +
        "口径见 docs/standards/03-样式与-tailwind.md §3.14 / §3.15。",
    });
    return 1;
  }
  gatePass(
    TAG,
    `扫描 ${files.length} 个业务源文件：离档间距 ${offLadderTotal} 处全部登记过角色；` +
      `实心主按钮 ${registeredFiles} 份挂账文件均未超预算${tail}`,
    { subject: "间距离档 / 一屏多个主按钮" },
  );
  return 0;
}

/* 被用例 require 时不执行判决：`scanCode` / `LADDER` / 两条正则就是它的可测面
 *（判据的判决路径由 `.githooks/pre-commit` 那一跑承担）。 */
module.exports = { LADDER, PRIMARY_CTA_RE, SPACING_RE, scanCode };

if (require.main === module) {
  process.exit(main());
}
