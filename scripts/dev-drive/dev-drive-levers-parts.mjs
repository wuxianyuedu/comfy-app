import { thirdPartyEngineUsage } from "./dev-drive-bench.mjs";

/**
 * @typedef {import("./dev-drive-probe.mjs").ProbeReport} ProbeReport
 * @typedef {import("./dev-drive-probe.mjs").CacheEntry} CacheEntry
 * @typedef {import("./dev-drive-probe.mjs").VolumeProbe} VolumeProbe
 * @typedef {import("./dev-drive-probe.mjs").WorkdirEntry} WorkdirEntry
 * @typedef {import("./dev-drive-probe.mjs").IndexMarking} IndexMarking
 * @typedef {import("./dev-drive-bench.mjs").BenchReport} BenchReport
 */

/**
 * @typedef {"ok" | "actionable" | "blocked" | "na"} LeverStatus
 *   ok         已经就位，不动它；
 *   actionable 一条命令 / 一个配置项就能吃到红利；
 *   blocked    需要管理员权限、或需要重格式化卷（判定权在人）；
 *   na         与本仓这条链路无关。
 */

/**
 * @typedef {object} LeverAction
 * @property {string} label 给人看的一句话（这条动作为什么要做）
 * @property {string} command 可直接复制的命令
 * @property {"admin" | "user" | "repo"} scope 谁来做（管理员 / 用户 / 仓库级）
 */

/**
 * @typedef {object} Lever
 * @property {string} id
 * @property {string} title
 * @property {LeverStatus} status
 * @property {string} detail 判据与后果（这一条为什么是这个状态）
 * @property {LeverAction[]} actions
 */

/**
 * @typedef {object} LeverSummary
 * @property {number} ok
 * @property {number} actionable
 * @property {number} blocked
 * @property {number} na
 * @property {number} total
 */

/**
 * 探测结果 + 派生出来的动作矩阵（报告的完整形状）。
 * @typedef {ProbeReport & { levers?: Lever[], summary?: LeverSummary, bench?: BenchReport | null }} DevDriveReport
 */

/**
 * Defender 实时保护：开发盘上最大的隐性开销；受信任的开发驱动器走性能模式。
 * @param {VolumeProbe} volume
 * @param {ProbeReport["defender"]} defender
 * @returns {Lever}
 */
export function defenderLever(volume, defender) {
  const drive = volume.root;
  if (!drive) {
    return {
      id: "defender",
      title: "Defender 实时保护（扫描每个新写入的文件）",
      status: "na",
      detail: "没读到卷信息，本条不判。",
      actions: [],
    };
  }
  if (!defender.known) {
    return {
      id: "defender",
      title: "Defender 实时保护（扫描每个新写入的文件）",
      status: "na",
      detail: "读不到 Defender 策略（多半是权限不足），本条不判。",
      actions: [],
    };
  }
  if (volume.devDrive === "yes") {
    if (/受信任/.test(volume.devDriveLabel)) {
      return {
        id: "defender",
        title: "Defender 实时保护（扫描每个新写入的文件）",
        status: "ok",
        detail: "该卷是**受信任的开发驱动器** → Defender 走性能模式（异步扫描），不逐文件拦。",
        actions: [],
      };
    }
    return {
      id: "defender",
      title: "Defender 实时保护（扫描每个新写入的文件）",
      status: "actionable",
      detail:
        "该卷是开发驱动器但**未标信任** → Defender 按实时保护全量扫它。" +
        "标成受信任即走性能模式（管理员）。",
      actions: [
        {
          label: "把这块卷标为受信任（管理员）",
          command: `fsutil devdrv trust ${drive.replaceAll(/[:\\]/g, "")}:`,
          scope: "admin",
        },
      ],
    };
  }
  if (volume.devDrive === "unknown") {
    return {
      id: "defender",
      title: "Defender 实时保护（扫描每个新写入的文件）",
      status: "na",
      detail:
        `实测：Defender 实时保护${defender.realTime ? "开着" : "关着"}；` +
        "但**这块卷的开发驱动器指定与信任状态查不到**（`fsutil devdrv query` 需要管理员），" +
        "而它恰恰决定 Defender 走不走性能模式 —— 这一条判不了，不猜。" +
        "（若管理员查出来是「受信任」，性能模式就已生效，**不需要**再加排除项。）",
      actions: [
        {
          label: "用管理员查一下信任状态（只读）",
          command: `fsutil devdrv query ${drive.replaceAll(/[:\\]/g, "")}:`,
          scope: "admin",
        },
      ],
    };
  }
  if (defender.exclusions.some((item) => item.toUpperCase() === drive.toUpperCase())) {
    return {
      id: "defender",
      title: "Defender 实时保护（扫描每个新写入的文件）",
      status: "ok",
      detail: `该卷已在 Defender 排除项里（${drive}）→ 写入不再逐文件扫描。`,
      actions: [],
    };
  }
  return {
    id: "defender",
    title: "Defender 实时保护（扫描每个新写入的文件）",
    status: defender.realTime ? "blocked" : "na",
    detail:
      `实测：Defender 实时保护${defender.realTime ? "开着" : "关着"}，该卷不是开发驱动器、也没有排除项` +
      " → node_modules / .next / 构建产物每写一个文件都被扫一遍，这是开发循环里最贵的一笔隐形开销。",
    actions: [
      {
        label: "给该卷加 Defender 排除项（管理员）",
        command: `Add-MpPreference -ExclusionPath "${drive}"`,
        scope: "admin",
      },
    ],
  };
}

/**
 * 开发卷上挂的文件系统筛选器：谁**能看见**这块卷上的文件，以及它有没有在拖慢 I/O。
 *
 * 判据分两件事，不混：
 *   ① **能看见**（安全面）：卷上挂了哪个筛选器，这是机器状态，读得到就是事实；
 *   ② **在拖慢 I/O**（性能面）：Defender 的性能模式**只对 Defender 生效**，
 *      第三方端点防护挂在开发卷上并不吃那一套 —— 但「它挂着」**推不出**「它在扫」。
 *      这一条只能靠负载下的 CPU 归因（`--bench`）才说得清，所以：
 *      没实测 → 记「不判」并给出复测命令；实测到它没干活 → 明说它没在扫；
 *      实测到它在扫 → 才给「改安全策略」那两条路（都是不可逆取舍，判定权在人）。
 * @param {VolumeProbe} volume
 * @param {BenchReport | null} bench
 * @returns {Lever}
 */
export function filtersLever(volume, bench) {
  if (!volume.filtersKnown) {
    return {
      id: "dev-drive-filters",
      title: "开发卷上挂的文件系统筛选器（谁能看见这块卷上的文件）",
      status: "na",
      detail: "读不到筛选器清单（`fsutil devdrv query` 需要管理员），本条不判。",
      actions: [],
    };
  }
  const thirdParty = volume.filters.filter((name) => name.toLowerCase() !== "wdfilter");
  if (thirdParty.length === 0) {
    return {
      id: "dev-drive-filters",
      title: "开发卷上挂的文件系统筛选器（谁能看见这块卷上的文件）",
      status: "ok",
      detail: `只挂了 Defender（${volume.filters.join("、")}）→ Defender 的性能模式覆盖到整块卷，没有第三方扫描源。`,
      actions: [],
    };
  }
  const usage = thirdPartyEngineUsage(bench, thirdParty);
  if (usage.state === "busy") {
    return {
      id: "dev-drive-filters",
      title: "开发卷上挂的文件系统筛选器（谁能看见这块卷上的文件）",
      status: "actionable",
      detail:
        `除了 Defender，还挂了第三方筛选器：${thirdParty.join("、")}。` +
        `实测：负载窗口内它的引擎（${usage.label} / ${usage.process}）消耗了 ${usage.seconds} 秒 CPU` +
        " → 它确实在扫，是真开销。Defender 的性能模式对第三方端点防护不生效，" +
        "所以这一段开销拿不到那套红利。两条路都是安全策略变更，判定权在人：",
      actions: [
        {
          label: "更精准：在那个第三方客户端里把开发卷加进它的排除/信任列表",
          command: String.raw`（在联想电脑管家 / Lenovo Windows Security Center 的设置里排除 G:\）`,
          scope: "user",
        },
        {
          label: "更彻底：收窄整台机器的开发卷筛选器策略，只留 Defender（影响所有开发卷）",
          command: "fsutil devdrv setfiltersallowed WdFilter",
          scope: "admin",
        },
      ],
    };
  }
  if (usage.state === "idle") {
    return {
      id: "dev-drive-filters",
      title: "开发卷上挂的文件系统筛选器（谁能看见这块卷上的文件）",
      status: "ok",
      detail:
        `除了 Defender，还挂了第三方筛选器：${thirdParty.join("、")}。` +
        `实测：负载窗口内它的引擎（${usage.label} / ${usage.process}）CPU 增量为 0` +
        " → 它**没有在扫**，不构成性能瓶颈。它只是能看见这块卷上的文件（安全面），" +
        "要不要收窄是安全策略的取舍，不是性能问题 —— 没实测到开销，就别为提速去改安全策略。",
      actions: [],
    };
  }
  /* `busy` / `unknown` / `idle` 三支都已各自 return，这里是**词表之外的形态**。
   * 别再插一层 `else if (usage.state === "idle")`：收窄之后 `tsc` 会当场给 TS2367
   * （`tsconfig.scripts.json` 是硬闸），而它给得对 —— 那条分支必然成立。 */
  return {
    id: "dev-drive-filters",
    title: "开发卷上挂的文件系统筛选器（谁能看见这块卷上的文件）",
    status: "na",
    detail:
      `除了 Defender，还挂了第三方筛选器：${thirdParty.join("、")}。` +
      "「它有没有在拖慢 I/O」只能靠负载下的实测说话（挂着 ≠ 在扫），本轮没跑实测，不判。",
    actions: [
      {
        label: "跑一次 I/O 实测（含 CPU 归因；会真的写几百 MB 数据，跑完即删）",
        command: "pnpm dev:drive --bench",
        scope: "user",
      },
    ],
  };
}
