import { PR_GATE_YML, readFileAt, ROOT, stepNames } from "./no-platform-ci-fixtures-1";

/**
 * GA pr-gate.yml 里**不进门格总账**的前提设施 step（与 `GA_DAILY_INFRA_STEPS` 同角色）。
 *
 * 逐条理由：
 *   · 检出 / 装 pnpm / 装 Node / cargo 缓存 —— 工具链准备，恒不判红（daily 段同款）。
 *   · `装 Tauri 的 Linux 系统依赖（壳门禁要在本机编 Tauri）` —— 前提铺装（＃3572 /
 *     ＃3580）：它装的是壳门禁的**编译期依赖**，判红的是它后面那一步。
 *   · `这次改没改壳输入（没改就不白付 apt，＃4309）` —— 上一格的**开关读数**（＃4309）：
 *     判这次 PR 要不要装那批 apt 包，恒退 0、一步也不判红（fail-open，读数拿不到
 *     一律按「要装」）。判定面与壳门禁同源（changed-scope + `SHELL_INPUT_RE`），
 *     误跳只会让壳门禁红在缺库上，不会静默放行。
 *   · `deb 档目录交给缓存步（＃4480）` / `恢复 Tauri 的 Linux 系统依赖 deb 缓存（＃4480）` /
 *     `deb 档目录交回缓存步（＃4513）` / `保存 Tauri 的 Linux 系统依赖 deb 缓存（＃4480）` ——
 *     上一格的**缓存四件套**（＃4480 建、＃4513 补落档权限）：restore 前的 chown 是 restore
 *     能写进 root 目录的功能前提；apt 以 root 落包后把 partial/ 重建为 root 属主，
 *     save 前的 chown 把目录交回 runner（＃4513 之前 save 恒 Permission denied，缓存
 *     永远存不进去）；restore/save 只搬 deb 档，恒不判红（save 带 `!cancelled()`，
 *     落不进只影响下一跑的速度，不影响本跑结论）。
 *   · `安装依赖`（3 个 job）与 `安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）`
 *     （1 个 job）—— **每个 job 自己装一次**的前提设施：装不上 ⇒ 那个 job 红，
 *     读数已经在账上（daily 段那一条 `安装依赖（…）` 是**整跑一次**的安装 ⇒ 是门格）。
 *   · `Storybook 开发期资源（postinstall 不重跑时现生成）` —— test-gates 的前提补齐（＃3748）：
 *     缓存命中时 pnpm 不重跑 postinstall ⇒ 这三张 svg 不存在；它补生成、恒不承重，
 *     缺了由后面那两格用例自己红。
 *   · `失败时上传诊断产物` —— `if: failure()` 的诊断动作，恒不判红。
 *   · `把结论送回 CNB` / `把 GA 判红日志正文搬到 CNB` —— **判决的运输腿**
 *     （`continue-on-error: true`，不承重；承重退码在 CNB 侧的 `GA 回调结论回读`，
 *     那一条在 PR 段）。
 *   · `记下 PR 标题（自动档）` / `按需档补 PR 标题` —— **判决的显示面**（＃3981）：
 *     它们只把 PR 标题写进 `GITHUB_ENV` 供 `把结论送回 CNB` 拼 build 标题，
 *     一步也不判红（后者带 `continue-on-error`）。标题取不到 ⇒ 那条 build 回落
 *     平台缺省标题，与判决内容无关。
 */
export const GA_PR_INFRA_STEPS: ReadonlyArray<string> = [
  "检出（按镜像 payload 的 sha）",
  "检出（relay 脚本在仓库里）",
  "装 pnpm（按 package.json 的 packageManager 钉死版）",
  "装 Node（engines 下限 26.12.1；镜像预装只到 24，必须显式）",
  "装 Node（engines 下限 26.12.1；脚本只吃 node:*）",
  "装 Tauri 的 Linux 系统依赖（壳门禁要在本机编 Tauri）",
  "这次改没改壳输入（没改就不白付 apt，\u00234309）",
  "deb 档目录交给缓存步（\u00234480）",
  "恢复 Tauri 的 Linux 系统依赖 deb 缓存（\u00234480）",
  "deb 档目录交回缓存步（\u00234513）",
  "保存 Tauri 的 Linux 系统依赖 deb 缓存（\u00234480）",
  "cargo 缓存",
  /* Rust 静态面组件（ISSUE ＃5422）：与 apt 同一条 shell-face 触发面，只装
   * `rustup component add clippy rustfmt`，一步也不判红 —— 判定在后面的
   * 「重档静态判据」（shell-gate 的 --base 形态）。 */
  "Rust clippy / rustfmt 组件（壳门禁的静态面，ISSUE \u00235422）",
  "恢复 node_modules 缓存（灰度）",
  "安装依赖",
  "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）",
  /* 类型检查的前置（ISSUE ＃6327）：只生成 `.next/types`，自己不判红；判定仍在
   * 下一格「类型检查（cnb 同款判据一字不改）」。 */
  "生成路由类型（typedRoutes 的前置，ISSUE \u00236327）",
  "Storybook 开发期资源（postinstall 不重跑时现生成）",
  /* 关键 E2E 的两步前置（PR 档）：ffmpeg 与浏览器只铺环境、自己不判红 ——
   * 判红的是后面的「关键 E2E（PR 档 @critical 子集）」。 */
  "装 ffmpeg（关键 E2E 前置）",
  "浏览器安装（关键 E2E 前置）",
  "失败时上传诊断产物",
  "把 GA 判红日志正文搬到 CNB",
];

/**
 * GA pr-gate.yml 里**判红的那几格**的 step 名（逐字）—— ga-pr 档的名单。
 *
 * 取法与 daily 段同一份：`GA_STEP_RE` 现读工作流文件（不抄第二份，§12.18），
 * 再减掉前提设施豁免 ⇒ 「GA 的 PR 侧跑了什么」**从工作流文件本身读出来**。
 *
 * @returns {string[]} 逐字 step 名（重复的 job 同名 step 会在这里重复出现，判据侧用集合）
 */
export function gaPrGateSteps(): Array<string> {
  return stepNames(readFileAt(ROOT, PR_GATE_YML)).filter(
    (name) => !GA_PR_INFRA_STEPS.includes(name),
  );
}

/** 桌包档的 GA workflow（GA artifact + nightly Release + ＃3607 CNB 站内回传，＃3504 起不再回写常驻目录）。 */
export const PACKAGE_YML = ".github/workflows/package-desktop.yml" as const;

/**
 * 2026-10-19 从 **PR 那一条撤到每日档**的几格：`[PR 旧名, 每日逻辑名, 入口, 旗标]`。
 * 业主口径「只判断环境的不必每次都判断」。撤的是节奏不是账 —— 判据是这句的机器形式：
 * PR 清单不许再有旧名，每日档（现在是 GA daily.yml 的对应 step，见
 * `DAILY_GATE_EXECUTORS`）必须真有一格、点同一入口与旗标。
 * ⚠️ 每日名是**写出来的**：真实名 `每日 Python 可用性`（含空格），用 `每日${旧名}` 拼会得到 `每日Python 可用性` 让判据恒红（第一版就这么错）。
 *
 * ＃3504 起三格**随自托管执行面退役**（连 GA 都刻意不承接，`daily.yml` 头注写明理由
 * ——「GitHub runner 的工具链由镜像与 setup-* 钉死，无需自证」）：`每日工具链自证` /
 * `每日 Python 可用性` / `每日 Python 探针读数` 从这张表摘掉；它们的退役登记在
 * `GATE_TIER_LEDGER` 的 retired 段（每条带「为什么现在没人跑也不算丢账」），
 * 「退役决定有原文」由 `每日单元测试` 那条判据对着 daily.yml 头注钉住。
 */
export const PR_MOVED_TO_DAILY: Array<[string, string, string, string]> = [
  ["浏览器安装", "每日浏览器安装", "scripts/ci/ci-toolchain-selfcheck.mjs", "--playwright-only"],
  /* ⚠️ `ESLint 零警告` 曾在这张表里（2026-10-19 撤到每日档），**ISSUE ＃5551 已把它摘掉** ——
   * 全量 lint 回到了 PR 档（GA `pr-gate.yml` 的 `typecheck-db-format` job），表约束的
   * 「PR 清单不许再有」当场变成假话。撤档的前提条件消失是**判据面**的事：
   * 2026-10-19 那份读数（节点侧 256~274s、挂满 20m 与 8640s）是 eslint 时代的数，
   * `＃3157` 起 lint 是 oxlint 单档，＃4904 诊断出的大头（boundaries 插件建整棵依赖图，
   * 占规则执行时间 ~90%）随 eslint 退役一并消失，实测 20s。两处都留着不是重复判定：
   * PR 档判「这个 PR 能不能合」，每日档判「今天的 master 全量健康」。
   * ⚠️ 所以**不许**把它加回本表 —— 加回意味着「PR 清单不许再有它」，而它现在就在那里。 */
  /* `新鲜度账` 是**第三种理由**（ISSUE ＃2300 主体分权）：PR 上下文读的是**主干的账**（`FRESHNESS_TRACKS[*].subject` 三档都是 `master`，权威副本在 `ci/freshness-ledger`）。
   * 它判的是「机器 / 主干怎么被调度」，不是某次 PR 的缺陷；第四元组留空（不共用脚本、无分档参数），GA 那格的差别在 env（`COMFY_CI_SUBJECT`），env 不在比较面里。 */
  ["新鲜度账", "每日新鲜度账", "scripts/freshness/freshness-gate.mjs", ""],
];

/**
 * 门格总账（＃2640，2026-10-31）：每格「在哪个档跑」的权威登记。§13.5.30 的档位归属是工程判断，但「撤出后必须登记、登记名不许还在跑」可以判（否则「悄悄删掉」与「降级登记」逐字同形）。
 * 判据：① 三份清单（PR / push / 每日）各自 ⇄ 总账双向相等（清单多/少一格而总账没同批改 ⇒ 红）；② `retired` 的格不许再出现在任何清单里（降级≠删除）且必须带理由。
 * 三条门槛（确定性 / 快 / 本地可复现）仍只在规范 §13.5.30 由人判，本账不碰。
 */
export type GateTier = "PR" | "push" | "daily" | "ga-pr" | "retired";
export type LedgerEntry = {
  name: string;
  note?: string;
  tier: GateTier;
};
