#!/usr/bin/env node
/**
 * 跨文件重复块扫描 —— 规范见 docs/standards/12-代码组织与文件结构.md §12.12。
 *
 * 背景(ISSUE #536 P2，真实事故)：
 * `lib/workshop/api-channel.server.ts` 与 `server/workshop/api-channel.ts` 是
 * 同一套能力的两个入口，第二个文件的注释大大方方写着「复刻第一个的生图/视频
 * 能力」—— 按行做一一对应统计，B 文件 **153/182 行(84%)** 在 A 中能找到对应。
 * 这不是「看起来有点像」，是**协议实现被复制了一份**：生图请求体、超时、错误
 * 文案、URL/任务 id 提取全都各存一份，以后改生图协议要改两处，漏一处就是
 * **静默行为分叉**(两个入口对同一上游发出不同请求，而没有任何门禁看得见)。
 *
 * 为什么不能只靠「看」：重复代码在 review 里是最容易被放行的东西 —— 单看每一
 * 份都「没毛病」，只有把两份并排比较才发现它们是同一段。所以这里把它机器化。
 *
 * 判定口径(v1，刻意保守，宁漏不误报)：
 *   ① 只扫 `src/**` 的 .ts/.tsx(不含测试/快照)；
 *   ② 逐行归一化(去首尾空白；跳过空行与整行注释)—— 缩进/注释差异不算差异；
 *   ③ 对每一对文件求「B 的每一行是否在 A 里出现过」的比例(集合式，不比顺序)；
 *   ④ 比例超过阈值且**两个文件都够大**(行数 ≥ 阈值下限)才算一对孪生。
 * 集合式口径的好处是零误报(不会因为「碰巧有 20 行相同」就报)；代价是它只
 * 认得出「整份复制」而认不出「局部大段复制」。后者交给阈值更低的 v2，
 * 现在先把历史上真实发生过的这一档堵住。
 *
 * ## 为什么是硬闸而不是棘轮
 *
 * 本判据此前是**棘轮**：孪生对记进 `scripts/.code-duplication-baseline.json`，
 * `--update` 收紧、`--strict` 要求下降。但实到今天是 **0 对孪生**——基线
 * `pairs: {}`，而棘轮在归零后只剩开销：`--update` 无事可做，基线文件却仍是一条
 * 「手改就能把新孪生对登记成已知存量」的通道 —— 那正是硬闸类**本来没有**的中间态。
 * 判据口径与阈值一字未改，只把「有存量、逐批治理」那一层皮收掉：
 * **新增一对孪生即阻断**，修法只有「抽共享模块」一条。
 *
 * ── `--candidates`：孪生阈值**够不到**那一档的候选读数(ISSUE #5446 B) ──
 *
 * 上面的 75% 逐行口径能抓「整份复制」，抓不住「同一段能力被两处各写一份、而且写得
 * 还不太一样」(A14 那次三份字面量表就是这一形)。那一档本轮**只出候选、不判红**：
 * 形状对齐 `scripts/docs/doc-stale-scan.mjs`(只给候选 + 行号 + 命中数，定性归人读语境)。
 *
 * 为什么并进本脚本而不是新写一个扫描器：同一件事(「两处像到该看一眼」)已经有这一个
 * 执行者(硬规则 24 末句)；两个阈值只是同一份归一化 + 同一对文件循环上的两条线。
 *
 * **不判红**是个判断，不是偷懒：候选的口径(共享标识符 ≥N 且相似度落在阈值以下)
 * 误报天然就多 —— 「碰巧都用 zod」那一族正好落在候选带里。判红只留给已经确定的形态。
 *
 * 用法:
 *   node scripts/gates/check-code-duplication.cjs             # 检查(硬闸:命中即退 1)
 *   node scripts/gates/check-code-duplication.cjs --report    # 只出清单不判失败(盘点用)
 *   node scripts/gates/check-code-duplication.cjs --candidates # 只出阈值以下的候选(零命中退 0，不判红)
 *   --staged(钩子用)仅当暂存改动落在扫描面(`src/**`)内才扫，口径见 §13.5.8.2
 */
const fs = require("node:fs");
const path = require("node:path");
const { skipUnlessStagedTouches } = require("./gate-scan-read.cjs");
const { gateFail, gatePass } = require("../ci/ci-log.mjs");
const { scriptArgs } = require("../lib/cli.mjs");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(scriptArgs());
const REPORT_ONLY = ARGS.has("--report");
const CANDIDATES = ARGS.has("--candidates");
const STAGED = ARGS.has("--staged");

/** 扫描范围：应用源码。 */
const SCAN_DIR = "src";

if (STAGED && !REPORT_ONLY && !CANDIDATES) {
  skipUnlessStagedTouches({ roots: [SCAN_DIR], tag: "[duplication]" });
}
const SOURCE_EXT = /\.(?:ts|tsx)$/;

/** 判据阈值。
 *
 *  · `MIN_LINES` —— 参与比较的文件至少这么大。5 行的工具文件「全都一样」
 *    没有意义，避免小文件互刷比例。
 *  · `MIN_SIMILARITY` —— 逐行对应比例。0.75 是「明显是同一份实现」的档位：
 *    重构过的孪生(加了适配器注入、改了入参类型)仍落在 0.75~0.9 之间，而
 *    「碰巧都用 zod 校验」这类结构相似只有 0.2~0.3。 */
const MIN_LINES = 60;
const MIN_SIMILARITY = 0.75;

/* ── 候选带(只给 `--candidates`，不判红) ──────────────────────────
 *
 * 命中的是**硬闸够不到的那一档**：两份实现「像到值得看一眼」，但逐行重合落在
 * `MIN_SIMILARITY` 以下 —— A14 那次三份字面量表的形状(同一件事各写一份，字面不同)。
 *
 * · `CANDIDATE_MIN_LINES` 比 `MIN_LINES` 松：这一档要抓的常常是**短文件**
 *   (一份 40 行的常量表被抄了三处)，而硬闸必须≥60 行才能免于「小文件互刷比例」。
 * · `CANDIDATE_MIN_SIMILARITY` 0.35 是实测的下界：「碰巧都用 zod」那类结构相似
 *   只有 0.2~0.3(见上面 `MIN_SIMILARITY` 那段读数)，0.35 把噪声挡在外面。
 * 判「是不是同一件事」用的是**标识符集合的 Jaccard 系数**，不是「共享了几个」—— 后者
 * 在同一族文件上是个伪读数：实测 `accessory-presets-head.ts` 与 `-neck.ts` 共享 155 个
 * 标识符、行文本却只有 44% 对得上（它们共用一整套配饰词表，说的是两件事）。
 * **「共享得多」与「说的是同一件事」不是一回事**，所以门槛落在一个有上界的比例上：
 *   · `CANDIDATE_MIN_JACCARD` 0.5 —— 两份标识符集合要有一半重叠；
 *   · `CANDIDATE_MIN_SHARED` 再兜一道绝对下限 —— 20 行的文件共享 6 个词也够比例，
 *     但那可能只是同一套骨架行。
 *
 * **三条阈值都是在真树上量的**（写在这里，免得下一个人凭感觉调）：本仓 `src/**` 1220 份
 * ≥20 行的非测试非 story 文件，逐行重合落在 0.35~0.75 的候选带上 ——
 * Jaccard ≥0.25 是 4162 对、≥0.4 是 657 对、≥0.5 是 **54 对**、≥0.6 是 35 对。
 * 0.25 那一档几乎全是 `ui/**` 里长得像的组件对，读不出价值；54 对刚好是一屏能过完的量。
 *
 * **stories 不在候选面上**（硬闸面上仍按 `isTestFile` 那一条口径）：两份 story 结构相同
 * 是常态（都套 `Meta` / `StoryObj` / 同一个 `CanvasShell`），而那永远不是「同一件事被
 * 重写了一份」。实测把它留着，54 对里的前十几名全是 story 对。
 *
 * 三条都**不判红**：候选带天然带误报（「碰巧都用 zod」那一族正好落在里面），定性归人。 */
const CANDIDATE_MIN_LINES = 20;
const CANDIDATE_MIN_SIMILARITY = 0.35;
const CANDIDATE_MIN_JACCARD = 0.5;
const CANDIDATE_MIN_SHARED = 6;

/** 候选面的额外排除：story 文件（理由见上）。 */
const isStoryFile = (/** @type {string} */ rel) => /\.stories\.[cm]?[jt]sx?$/.test(rel);

/* ── 候选面的第二条排除：shadcn 原件之间的天然相似 ──────────────────────
 *
 * 登记表在 `scripts/gates/.ui-primitive-registry.json`（`ui/` 基元登记：哪些是
 * shadcn 原件、哪些是本项目自写件）。**原件之间的相似不是重复债**：base-ui 版的
 * `dropdown-menu` / `context-menu` / `menubar` 本就是同一套 menu 原语的三份官方封装，
 * `hover-card` / `popover` / `tooltip` 同源，它们互相像到 45%~70% 是上游形态，
 * 定性也改不动（覆盖即丢定制，§16.8）。把它们留在候选清单里等于让真正的「两份协议
 * 实现」不显眼 —— 实测这 10 对占了候选清单的前十几行。
 *
 * 排除只在**候选面**（`--candidates`）、只在**两边都是 shadcn 原件**时生效；
 * 硬闸（≥75%、两边 ≥60 行）一字不动：真原生成一对 75% 的孪生照样阻断。
 * 登记文件读不到 / 形状不对 ⇒ 不排除（fail-open）：这是一层噪声过滤，读不到
 * 只退化回旧读数，不该让 --candidates 直接崩。 */
const PRIMITIVE_REGISTRY = "scripts/gates/.ui-primitive-registry.json";

/** 读登记表里 `shadcn` 那一列（空串扩展名）；读不到返回 null（= 不做这层排除）。 */
function loadShadcnPrimitives() {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(ROOT, PRIMITIVE_REGISTRY), "utf8"));
    if (!Array.isArray(parsed?.shadcn)) {
      return null;
    }
    return new Set(parsed.shadcn.filter((/** @type {unknown} */ name) => typeof name === "string"));
  } catch {
    return null;
  }
}

const SHADCN_PRIMITIVES = loadShadcnPrimitives();

/** 这份文件是不是登记在册的 shadcn 原件（`src/components/ui/<名>.ts`；tsx 同口径）。 */
function isShadcnPrimitiveFile(/** @type {string} */ rel) {
  if (SHADCN_PRIMITIVES === null) {
    return false;
  }
  const m = /^src\/components\/ui\/(?<name>[^/]+)\.tsx?$/.exec(rel);
  return m !== null && SHADCN_PRIMITIVES.has(m.groups?.["name"] ?? "");
}

/** 测试/快照不算重复源：用例之间大量雷同是正常的。
 *
 * 这是一条**口径**，不是疏漏（ISSUE #2173 把它问了一遍，答案在这里）：本判据按
 * **整文件**算重合（≥60 行、≥75%），所以它要回答的是「同一份实现被整篇抄了一遍」；
 * 而用例之间「结构像、断言不同」是常态，把它们放进面只会得到一堆要人逐个豁免的噪音
 * （§12.18 那条「别为『该不该通用』写启发式扫描器」的同一条理由）。
 *
 * 代价当场量过一次（放宽成「src+tests 且**包含**测试文件」）：新报 3 对 ——
 * `annotate-consumer-gate` / `task-meta-consumer-gate` / `test-todo-gate` 三份门禁用例
 * 互 0.84~0.89；而 #2173 点名的那五份契约测试**一对都不报**，因为它们真正同形的只有
 * 十来行的 mock 样板，摊进两百行的文件里远够不到 75%。
 * ⇒ 结论：**块级样板不是这一层能抓的东西**。那种重复的出路是抽共享实现体
 * （`tests/helpers/wire-mock-boundary.ts` 就是那次抽的），不是把本判据的根扩到 tests/。
 * 记在这里而不是记成 bug，是因为放宽的方向与上面的读数是反的。
 * 顺带一条容易被那句「盲区在 tests/ 目录」的说法盖掉的事实：这条排除按**文件名**判，
 * 所以 `src/` 里那几百份 `.test.ts` 与快照同样不在面上。
 */
const isTestFile = (/** @type {string} */ rel) =>
  /\.test\.[cm]?[jt]sx?$/.test(rel) || rel.endsWith(".snap") || rel.includes("/__tests__/");

/** 归一化：去首尾空白；丢掉空行与整行注释(缩进/注释差异不构成差异)。 */
function normalizedLines(/** @type {string} */ text) {
  const out = [];
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (!t) {
      continue;
    }
    if (t.startsWith("//") || t.startsWith("/*") || t.startsWith("*") || t === "*/") {
      continue;
    }
    out.push(t);
  }
  return out;
}

function walk(/** @type {string} */ dir, /** @type {string[]} */ out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".next") {
        continue;
      }
      walk(p, out);
    } else {
      out.push(p);
    }
  }
  return out;
}

const relOf = (/** @type {string} */ p) =>
  p
    .split(path.sep)
    .join("/")
    .replace(`${ROOT.split(path.sep).join("/")}/`, "");

/* ── 采集 ────────────────────────────────────────────────── */

/** @type {{rel: string, lines: string[], set: Set<string>}[]} */
const files = [];
for (const abs of walk(path.join(ROOT, SCAN_DIR))) {
  const rel = relOf(abs);
  if (!SOURCE_EXT.test(rel) || rel.endsWith(".d.ts")) {
    continue;
  }
  if (isTestFile(rel)) {
    continue;
  }
  if (CANDIDATES && isStoryFile(rel)) {
    continue;
  }
  const lines = normalizedLines(fs.readFileSync(abs, "utf8"));
  /* 硬闸面按 `MIN_LINES` 收；候选面要更松那一档，所以 `--candidates` 时整份收下来，
   * 收窄的活交给下面两条循环各自的门槛(同一份归一化、同一份文件清单，不建第二套)。 */
  if (lines.length < (CANDIDATES ? CANDIDATE_MIN_LINES : MIN_LINES)) {
    continue;
  }
  files.push({ rel, lines, set: new Set(lines) });
}

/** 一对文件的重合判据：以行数少的那个为基准 —— 比例要回答的是「小的那半
 *  有多少能在大的那半找到」，而不是反过来(否则 5000 行的文件会被 200 行吸收)。
 * @param {{rel: string, lines: string[], set: Set<string>}} a 左侧文件
 * @param {{rel: string, lines: string[], set: Set<string>}} b 右侧文件
 */
function similarity(a, b) {
  const [small, big] = a.lines.length <= b.lines.length ? [a, b] : [b, a];
  let hit = 0;
  for (const line of small.lines) {
    if (big.set.has(line)) {
      hit++;
    }
  }
  return {
    ratio: hit / small.lines.length,
    hits: hit,
    total: small.lines.length,
  };
}

/* 标识符族：从归一化后的行里抽 `foo.bar(` / `const foo` 这类词根。
 *
 * 只用来回答一个问题 —— 「这两份文件说的是不是同一件事」。行文本可能被改名、改格式，
 * 但共用一整套标识符(`createTask` / `jobId` / `queued`)说明它们围着同一个领域转。 */
const IDENTIFIER = /(?<id>[A-Za-z_$][\w$]{2,})/g;

/**
 * 一份文件里出现过的标识符集合(去重后交给集合运算)。
 *
 * @param {string[]} lines
 * @returns {Set<string>}
 */
function identifiersOf(/** @type {string[]} */ lines) {
  const out = new Set();
  for (const line of lines) {
    for (const m of line.matchAll(IDENTIFIER)) {
      if (m.groups?.["id"]) {
        out.add(m.groups["id"]);
      }
    }
  }
  return out;
}

/**
 * 两份文件的标识符重合度（Jaccard：交集 / 并集，天然带 0~1 上界）。
 *
 * @param {Set<string>} a
 * @param {Set<string>} b
 * @returns {{shared: string[], jaccard: number}}
 */
function identityOverlap(a, b) {
  const shared = [...a].filter((id) => b.has(id));
  const union = new Set([...a, ...b]).size;
  return { shared, jaccard: union === 0 ? 0 : shared.length / union };
}

const twins = [];
const candidates = [];
for (let i = 0; i < files.length; i++) {
  for (let j = i + 1; j < files.length; j++) {
    const a = files[i];
    const b = files[j];
    if (!a || !b) {
      continue;
    }
    const { ratio, hits, total } = similarity(a, b);
    const pair = [a.rel, b.rel].sort();
    const pa = pair[0] ?? a.rel;
    const pb = pair[1] ?? b.rel;
    if (ratio >= MIN_SIMILARITY) {
      twins.push({ a: pa, b: pb, ratio, hits, total });
      continue;
    }
    if (!CANDIDATES || ratio < CANDIDATE_MIN_SIMILARITY) {
      continue;
    }
    /* 两个都是 shadcn 原件 ⇒ 天然相似，不是重复债（理由见上面的登记表那段）。 */
    if (isShadcnPrimitiveFile(a.rel) && isShadcnPrimitiveFile(b.rel)) {
      continue;
    }
    const { shared, jaccard } = identityOverlap(identifiersOf(a.lines), identifiersOf(b.lines));
    if (jaccard < CANDIDATE_MIN_JACCARD || shared.length < CANDIDATE_MIN_SHARED) {
      continue;
    }
    candidates.push({
      a: pa,
      b: pb,
      ratio,
      hits,
      total,
      shared: shared.length,
      jaccard,
      /* 样本只留前几个：候选是给人读的线索，不是一份要逐个过完的清单。
       * 排序后再截，否则样本随 Set 的插入顺序漂 —— 同一份树两次跑出两行读数。 */
      sample: [...shared].sort().slice(0, 5),
    });
  }
}
twins.sort((x, y) => y.ratio - x.ratio || (x.a + x.b).localeCompare(y.a + y.b));
candidates.sort((x, y) => y.jaccard - x.jaccard || y.ratio - x.ratio);

/* ── 报告 / 判定 ────────────────────────────────────────── */

const listLine = (/** @type {{a?:string,b?:string,ratio:number,hits:number,total:number}} */ t) =>
  `  · ${t.a}\n    ⇄ ${t.b}\n    ${(t.ratio * 100).toFixed(1)}%（${t.hits}/${t.total} 行可对应）`;

if (CANDIDATES) {
  /* 候选档：**只出读数、恒退 0**。零命中不报错(可能是框架名、也可能是真没重复)，
   * 定性归人读语境 —— 与 `pnpm doc:stale-scan` 同一条纪律(§12.18 末句)。 */
  console.log(
    `[duplication] 候选（逐行重合 ${CANDIDATE_MIN_SIMILARITY * 100}%~${MIN_SIMILARITY * 100}%、` +
      `标识符重合 ≥${CANDIDATE_MIN_JACCARD * 100}% 且 ≥${CANDIDATE_MIN_SHARED} 个）：${candidates.length} 对`,
  );
  console.log(
    candidates.length
      ? candidates
          .map(
            (c) =>
              `  · ${c.a}\n    ⇄ ${c.b}\n    ${(c.ratio * 100).toFixed(1)}%（${c.hits}/${c.total} 行可对应）` +
              ` · 标识符重合 ${(c.jaccard * 100).toFixed(0)}%（${c.shared} 个，如 ${c.sample.join(" / ")}）`,
          )
          .join("\n")
      : "  （无）",
  );
  console.log(
    "[duplication] --candidates 模式：只出候选 + 行数 + 命中数，不判红、不自动改。" +
      "「这是不是同一件事」机器判不了，定性归人（§12.18 末句）。",
  );
  process.exit(0);
}

if (REPORT_ONLY) {
  console.log(
    `[duplication] 扫描 ${files.length} 个文件（≥${MIN_LINES} 行），相似度 ≥${MIN_SIMILARITY * 100}% 的孪生对：`,
  );
  console.log(twins.length ? twins.map(listLine).join("\n") : "  （无）");
  console.log("[duplication] --report 模式：只出清单，不判失败 ✓");
  process.exit(0);
}

if (twins.length) {
  gateFail("跨文件重复块", twins.map(listLine), {
    subject: "src/**",
    detail: `${twins.length} 对跨文件孪生（逐行重合 ≥${MIN_SIMILARITY * 100}%，§12.12）`,
    hint:
      "修法是把共享逻辑抽到一个模块（两份各自只留自己的差异），而不是「两边一起改」。\n" +
      "共享内核里不许放任何一侧的传输层代码（§18.4）。\n" +
      "本判据是硬闸（无基线、无 --update）：孪生对的存量已清零，新增一对即阻断。",
  });
  process.exit(1);
}

gatePass("跨文件重复块", `${files.length} 个文件（≥${MIN_LINES} 行）无孪生对`, {
  subject: "src/**",
});
