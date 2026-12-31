/**
 * runtime-migration-batches.mjs —— 存量待迁移脚本的**分批计划**（政策数据 + 纯函数）。
 *
 * ## 为什么需要它
 *
 * 迁移棘轮一共有两向：挡新增（名单外的新命中即红）、存量只降不增。但「只降不增」
 * 这四个字本身不产生任何下降 —— `runtime-migration-plan.md` 是一份按域排好的逐文件
 * 名单，读得出「谁还没迁」，读不出「先迁谁、每批降多少、什么时候算做完」。一份没有
 * 批次与验收的名单会长期躺在那里：读数一动不动，谁也没被要求动它。
 *
 * 所以计划拆成两半：
 *
 *   · **政策**（本文件）：几批、每批哪些域、风险、周节奏、验收口径 —— 人写的判断；
 *   · **读数**（`runtime-metrics.mjs` 现算）：每批现在还剩多少份、命中哪几条形态。
 *
 * 政策里**不抄份数**：抄了就是第二份实测值，下一次有人迁完计划就过期。份数一律现算。
 *
 * ## 批次怎么切（风险 × 域）
 *
 * 同一域的脚本共用一套调用约定与依赖，一次改动能一起验 ⇒ 按域切，不按文件名字典序。
 * 顺序看两件事：
 *
 *   · **低风险先做**：小域（1~3 份）的只读工具改坏了代价最小，也正好把「一批」的
 *     流程本身跑通 —— 批次计划第一次上台最需要的是「有人真跑完一批」；
 *   · **两块最后做**：`scripts/gates/**` 是判据本体（115 份，改判据的输出协议比改
 *     工具的风险高一档），`<top>` 与 `launcher-core` 里有壳运行期按路径引用的入口
 *     （`dev-launcher.mjs` / `standalone-runtime.mjs` / `reap-process.mjs`，见
 *     `scripts/README.md` 的「迁移纪律」），那几份挪一行都影响已发行壳。
 */

/**
 * 五批：域分组 / 风险 / 周节奏。`domains` 是域短名（`scripts/<域>/…` 的 `<域>`，
 * 顶层单件入口记为 `<top>`），与 `runtime-metrics.mjs` 的 `pendingByDomain()` 同口径。
 *
 * @type {ReadonlyArray<{id: string, title: string, risk: string, week: number, why: string, domains: ReadonlyArray<string>}>}
 */
export const MIGRATION_BATCHES = [
  {
    id: "B1",
    title: "小域（1~3 份）",
    risk: "低",
    week: 1,
    why: "域小、调用面窄，改坏了代价最小；先用这批把批次流程跑通（迁 → --update → --write-plan）。",
    domains: [
      "tw4",
      "base-check",
      "dev-drive",
      "e2e",
      "freshness",
      "lockfile",
      "reformat",
      "dev-next",
      "doctor",
      "work-status",
    ],
  },
  {
    id: "B2",
    title: "中件域（运维 / 产物 / 交付 / 文档）",
    risk: "中",
    week: 2,
    why: "都有人值守的运维与交付入口，改动能被各自的用例与 CI 当场兜住。",
    domains: ["db", "affected-tests", "build", "ship", "docs", "platform"],
  },
  {
    id: "B3",
    title: "流水线与开发者工具（ci / devtools）",
    risk: "中",
    week: 3,
    why: "这两片是平台格与本地钩子的执行者，改错了会直接拦住别人的提交，所以放中段并单独一批。",
    domains: ["ci", "devtools"],
  },
  {
    id: "B4",
    title: "判据本体（gates）",
    risk: "高",
    week: 4,
    why:
      "最大的一片，且是各条门禁的判决口；它们的输出协议（三态退出码 / `--json` 形状）被钩子与" +
      "平台格读，改动要逐条对拍既有用例。",
    domains: ["gates"],
  },
  {
    id: "B5",
    title: "顶层单件与启动编排（<top> / launcher-core）",
    risk: "高",
    week: 5,
    why:
      "含壳运行期按路径引用的入口（dev-launcher / standalone-runtime / reap-process）与进程回收编排，" +
      "路径与进程树语义都不能动；放最后，此时前四批已经给出可复制的做法。",
    domains: ["<top>", "launcher-core"],
  },
];

/** 域 → 批次（一份域只归一批；`null` = 计划里没有它）。 */
const BATCH_OF = (() => {
  /** @type {Map<string, (typeof MIGRATION_BATCHES)[number]>} */
  const map = new Map();
  for (const batch of MIGRATION_BATCHES) {
    for (const domain of batch.domains) {
      map.set(domain, batch);
    }
  }
  return map;
})();

/**
 * 现算读数 ⇄ 分批计划的合并：每批还剩多少份、命中哪几条形态、哪些域落不进计划。
 *
 * 「落不进计划」必须报出来而不是悄悄漏掉：漏掉的域从此没有任何一批对它负责，
 * 而读清单的人会以为「剩下这些都是排过期的」。
 *
 * @param {ReadonlyArray<{domain: string, label: string, files: number, pending: ReadonlyArray<{path: string, lines: ReadonlyArray<string>}>}>} pendingDomains
 *   现算的按域待迁移清单（`runtime-metrics.mjs` 的 `pendingByDomain()`）
 * @returns {{batches: Array<{id: string, title: string, risk: string, week: number, why: string, files: number, forms: Record<string, number>, domains: Array<{domain: string, label: string, files: number}>}>, uncovered: string[], covered: number}}
 */
export function planBatches(pendingDomains) {
  const byDomain = new Map(pendingDomains.map((d) => [d.domain, d]));
  const batches = MIGRATION_BATCHES.map((batch) => {
    /** @type {Record<string, number>} */
    const forms = {};
    let files = 0;
    /** @type {Array<{domain: string, label: string, files: number}>} */
    const domains = [];
    for (const domain of batch.domains) {
      const found = byDomain.get(domain);
      if (!found) {
        continue;
      }
      files += found.files;
      domains.push({ domain, label: found.label, files: found.files });
      for (const item of found.pending) {
        for (const id of item.lines) {
          forms[id] = (forms[id] ?? 0) + 1;
        }
      }
    }
    return { ...batch, files, forms, domains };
  });
  const uncovered = pendingDomains
    .filter((d) => !BATCH_OF.has(d.domain))
    .map((d) => d.domain)
    .sort();
  const covered = pendingDomains.length - uncovered.length;
  return { batches, uncovered, covered };
}

/**
 * 一个域归哪一批（只给用例与读数的导航用；没归批回 `null`）。
 *
 * @param {string} domain
 * @returns {string | null}
 */
export function batchOf(domain) {
  return BATCH_OF.get(domain)?.id ?? null;
}
