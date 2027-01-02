import type { LedgerEntry } from "./no-platform-ci-fixtures-2";
import { stageScriptLine } from "./no-platform-ci-fixtures-4";

export const GATE_TIER_LEDGER: Array<LedgerEntry> = [
  // ── PR 档（COMFYAPP_CI_GATES）──
  /* ISSUE ＃3378 收尾（08:25 指令）：`镜像身份` / `工作区复用读数` / `缓存槽读数` /
   * `环境前提` 四格是**自托管节点事实读数**（恒退 0、问的是这台 runner 的镜像 / 工作区 /
   * pnpm 槽根 / 工具链），过去 CNB 侧承重时才每个 PR 判；GA `pr-gate.yml` 承接全部代码
   * 判据之后，这条 `pull_request` build 只剩「站内读 GA 送回的结论」一件事，四格没有
   * 消费者 ⇒ 摘掉，档位登记进 retired 段（逐项写明「现在谁跑」）。 */
  /* 主列末尾的承重档（已摘 `--readout`，ISSUE ＃3051 期望第 3 条已落地）：镜像格派发的
   * 同一笔 head_sha，GitHub Actions 跑完没有、结论是什么。有结论且红 ⇒ 拦合；没跑起来 ⇒
   * exit 2 同样拦合；只有读到绿才放行。无跨档对应物，不进 CROSS_LANE_SCRIPT_MIRRORS。 */
  /* ISSUE ＃3378 转正（§13.5.33 逐笔对账）：出站轮询 GitHub conclusion 的五格
   * （`GitHub 判决回读` / `日志分块 ×3` / `GitHub 判决判定`）随老轮询主列一起停用，
   * 档位登记在 retired 段（每一项的 note 写明「现在谁跑」）。这一格是它们的执行者：
   * 站内读 GA 送回 commit-statuses 的结论，承重退码仍落在 `pull_request` build 上。
   * 它排在 `环境前提` 之后、`格式化提交分离` / `零消费导出`（两条无 stage 的登记）之前 ——
   * 与 `.gates` 的实际执行序同处。 */
  { name: "GitHub 镜像同步", tier: "PR" },
  { name: "GA 判决回读", tier: "PR" },
  /* 这两条**没有自己的 stage**（登记在 `COMFYAPP_CI_GATES_ELSEWHERE`）：原本由 PR 档的
   * `重档静态判据` 那一格跑，2026-11-05 整格搬到 GA 的同名 job —— 名字仍在 PR 清单里，
   * 因为它们在 PR 上仍然被判，只是换了一台 runner。 */
  { name: "格式化提交分离", tier: "PR" },
  { name: "零消费导出", tier: "PR" },
  /* `schema⇄迁移等价`（ISSUE ＃3599）：**L1** —— §13.5.30 的三条门槛（确定性 / 快 /
   * 本地可复现）逐条评过，逐条读数与裁决见规范 §13.5.40。
   * 形状与上面两条同形：**没有自己的 stage**（登记在 `COMFYAPP_CI_GATES_ELSEWHERE`，
   * 入口路径 = `tests/db-migrate-equivalence.test.ts`），执行者是 GA `pr-gate.yml` 的
   * `typecheck-db-format` job 里那一步 —— 判据 `scripts/gates/check-gate-name-executors.mjs`
   * 的**第四处执行面**（GA PR 门禁的 `run:` 行）就是为它补的：另三面一处都不在 GA。 */
  { name: "schema⇄迁移等价", tier: "PR" },
  // ── push 档（COMFYAPP_CI_PUSH_GATES）──
  /* ISSUE ＃3378 收尾：push 主列整条撤掉。文档链两格由 GA `master-gate.yml` 同款逐字
   * 承接（§13.5.34 并行期已验），`安装依赖` 只被那两格吃、`合并形态复核` 是形态留痕
   * （真防线是平台分支保护，check-branch-guard.cjs 头注自承）、`工作区出处` 是自托管
   * 专有读数 ⇒ 五格全摘，档位登记进 retired 段。`COMFYAPP_CI_PUSH_GATES` 键随主列
   * 一起删除（见下面那条判据的收口）。 */
  // ── 每日档（执行者 = GA `.github/workflows/daily.yml` 的 step，名字逐字，＃3504）──
  /* CNB 侧的 `COMFYAPP_CI_DAILY_GATES` 随构建执行退役；这一档的名字换成 GA step 名
   * （「哪一步」的账跟着执行者走）。与 daily.yml 的 step 名双向对账由门格总账那条判，
   * 检出 / 装 pnpm / 装 Node / 环境证据四行前提设施豁免（见 GA_DAILY_INFRA_STEPS）。
   * `第三方许可证合规（license:check）` 那一格此前只在按需档，新增依赖带进禁入许可时没有执行者。 */
  { name: "失败立案（补洞：GA 每日档跑红 ⇒ CNB 单，按格名去重）", tier: "daily" },
  { name: "安装依赖（allowBuilds 清单见 pnpm-workspace.yaml）", tier: "daily" },
  { name: "同步数据库表结构（cnb 同款判据一字不改）", tier: "daily" },
  { name: "新鲜度账（cnb 同款判据一字不改）", tier: "daily" },
  { name: "生产构建（cnb 同款判据一字不改）", tier: "daily" },
  { name: "第三方许可证合规（license:check）", tier: "daily" },
  {
    name: "ESLint 零警告（cnb 同款判据一字不改：pnpm run lint，不是 eslint .）",
    tier: "daily",
  },
  { name: "浏览器安装（cnb 同款入口；npmmirror 镜像源同 CNB）", tier: "daily" },
  { name: "全量E2E（cnb 同款判据一字不改）", tier: "daily" },
  { name: "仓库内容的 tracker 引用核对（新增行不留号）", tier: "daily" },
  { name: "单元测试（排最后：唯一会因机器负载而红的一档，同 CNB 口径）", tier: "daily" },
  /* 上面这一格自 ISSUE ＃5444 起**同时判覆盖率门槛**（step 的命令带 `--enforce-coverage`）：
   * §18.6 的「按目录 / 按文件登记的棘轮」从此有了自动执行者 —— 在此之前只有按需的
   * `pnpm check:all` 会算它，而那是「要人记得跑」的档，不是出勤。
   * ⚠️ **不为此加一格**：同一份脚本、同一个 step、同一个退码，拆开只会把「一条用例红」
   * 与「门槛没达到」变成两条彼此独立的红，而它们本来就该由同一份读数回答
   *（`full-suite-run.mjs` 的 `reportOnFailure` 就是为「红与覆盖率各自记账、但同一跑」写的）。
   * 判据只认 step 名（`GA_STEP_RE`）⇒ 多登记一条会当场红（清单多一格），这也正是本账
   * 要拦的那一形态：账上多一格与少一格同样是「账 ⇄ 事实」不一致。 */
  { name: "覆盖率报告（artifact；对位 CNB 的 `覆盖率上报` 格）", tier: "daily" },
  { name: "镜像漂移判据（CNB master vs GitHub master）", tier: "daily" },
  // ── ga-pr 档（执行者 = GA `.github/workflows/pr-gate.yml` 的 step，名字逐字，＃3662）──
  /* 这一段是 **2026-11-13 补的第四个面**（ISSUE ＃3662）：PR 主列的代码判据全在 GA 侧
   * （`.cnb.yml` 的 PR 档自 ＃3378 起只剩「站内回读结论 + 红了立案」两件纯 API 动作），
   * 而在此之前总账只认三份清单（CNB 的 PR / push / GA daily.yml）—— **GA 的 PR job 不在
   * 任何一个面里** ⇒ 「记成 retired 却仍在 PR 上跑」这一形态对判据是隐形的
   * （`受影响用例` / `固定结构用例` 两格就是这样：账上写着「2026-11-02 撤到每日全量单测」，
   * 而 `pr-gate.yml` 里两个 job 每个 PR 都跑、且在判决的 `needs:` 里）。
   *
   * **名字取 GA step 名（逐字），与 daily 段同一口径**（§13.5.30 的「哪一格属哪一级」
   * 跟着执行者走）。本段的名字 = `pr-gate.yml` 的 step 名清单（减去前提设施豁免），
   * 由 `gaPrGateSteps()` 现算 ⇒ 「GA 的 PR 侧跑了什么」从工作流文件本身读出来，
   * 不靠人抄一份（§12.18）。
   *
   * ⚠️ **同一格在两个名字空间各有一条**：`PR` 段用 CNB 清单的名字（本仓自己起的短名），
   * 本段用 GA step 的名字（逐字）—— 同一格的两条登记面，不是两格。
   * 例：`schema⇄迁移等价`（PR 段，CNB 清单名）+ `schema⇄迁移等价（cnb 同款判据一字不改）`
   * （本段，GA step 名）—— 一格，两个名字空间各一条。
   */
  { name: "分支守卫（cnb 同款判据一字不改）", tier: "ga-pr" },
  { name: "提交声明核对（cnb 同款判据一字不改）", tier: "ga-pr" },
  { name: "同步数据库表结构（cnb 同款判据一字不改）", tier: "ga-pr" },
  { name: "类型检查（cnb 同款判据一字不改）", tier: "ga-pr" },
  { name: "标题行让位", tier: "ga-pr" },
  { name: "文件结构硬规则", tier: "ga-pr" },
  { name: "跨平台动作对照", tier: "ga-pr" },
  { name: "import 别名统一", tier: "ga-pr" },
  { name: "ComfyUI 端口口径", tier: "ga-pr" },
  { name: "内联样式注入", tier: "ga-pr" },
  { name: "跨文件重复块", tier: "ga-pr" },
  { name: "函数长度 TS", tier: "ga-pr" },
  { name: "函数长度 Rust", tier: "ga-pr" },
  { name: "端口推导跨语言一致性", tier: "ga-pr" },
  { name: "CHANGELOG 碎片", tier: "ga-pr" },
  { name: "主题色扫描", tier: "ga-pr" },
  { name: "UI/逻辑分离", tier: "ga-pr" },
  /* ISSUE ＃5445：GA 的 PR 侧新增的那一格（执行者 `scripts/gates/check-ts-nocheck-ledger.cjs`）。
   * `@ts-nocheck` 是全仓唯一「新增即豁免」的通道，判据必须在引入它的那一笔上拦住 ——
   * 本地在 pre-commit 的 D0、平台在 GA 的 PR job，两处同一个入口。 */
  { name: "`@ts-nocheck` 台账", tier: "ga-pr" },
  /* ISSUE ＃5551：**全量 lint 回到 PR 档**（2026-10-19 撤到每日档 → 2026-12-01 撤回来）。
   * 它此前只在 `daily.yml` 的同名 step 上跑 ⇒ 任何 PR 合入前都没有全量 lint 判决面，
   * 暴露窗口最长 24h（＃5539 / ＃5551 是同一根因的两次现身）。
   * ⚠️ 与每日档那一条**不是重复登记**：名字空间不同（这边是 GA step 名、那边是 CNB
   * 逻辑名经 `DAILY_GATE_EXECUTORS` 映射），两档判的也是两件事 —— PR 档判「这个 PR
   * 能不能合」，每日档判「今天的 master 全量健康」。撤档的前提消失（oxlint 单档，实测 20s）
   * 不等于把每日那一格摘掉。 */
  { name: "ESLint 零警告（cnb 同款判据一字不改：pnpm run lint，不是 eslint .）", tier: "ga-pr" },
  { name: "lib Node-only 声明（cnb 同款判据一字不改）", tier: "ga-pr" },
  { name: "oxfmt 格式（cnb 同款判据一字不改；基线 = CNB_PULL_REQUEST_TARGET_SHA）", tier: "ga-pr" },
  { name: "Patch 覆盖率门槛（PR 增量，漏测即红）", tier: "ga-pr" },
  {
    name: "oxfmt 格式（全量档：硬闸「未过 oxfmt 的文件一个都不许有」）",
    tier: "ga-pr",
  },
  { name: "重档静态判据（cnb 同款判据一字不改）", tier: "ga-pr" },
  {
    name: "受影响用例（cnb 同款判据一字不改）",
    tier: "ga-pr",
    note: "ISSUE \u00233662 出口 B：**这一格在 GA 的 PR 侧仍在跑**（`pr-gate.yml` 的 `affected-tests` job，2026-11-12/13 实测墙钟 37~135s / 10 跑全绿），账上曾写「2026-11-02 撤到每日全量单测」—— 那句只对 **CNB 侧**成立。撤档理由在 GA 侧**不成立**（逐条读数见规范 §13.5.41）：45m 预算从未被接近，GA 侧那 4 次红全是**真红**（真断言红 ×3 / 真缺陷红 ×1），没有一例是 CNB 共享节点上的「墙钟掐断 → 未判定」或 AggregateError 那一族。",
  },
  {
    name: "固定结构用例（cnb 同款判据一字不改）",
    tier: "ga-pr",
    note: "ISSUE \u00233662 出口 B：同上，**这一格在 GA 的 PR 侧仍在跑**（`pr-gate.yml` 的 `fixed-structural-tests` job，2026-11-12/13 实测墙钟 87~133s / 10 跑全绿）。撤档理由（45m 预算 / 冷节点 25m+ / AggregateError 假红）在 GA 侧不成立 —— 逐条读数与那 4 次红的形状见规范 §13.5.41。",
  },
  { name: "schema⇄迁移等价（cnb 同款判据一字不改）", tier: "ga-pr" },
  /* PR 档补回构建 / 体积预算 / 关键 E2E（「回归要等每日档才红」那张单）：
   * 三件同进 `test-gates` job，判定只跑既有判据（`pnpm run build` 收尾的
   * `check-bundle-budget` 硬档 + `e2e-run.mjs --grep @critical`），不新增判据本体。 */
  { name: "生产构建与 bundle 预算（PR 档：next build + 体积预算判定）", tier: "ga-pr" },
  { name: "关键 E2E（PR 档 @critical 子集；全量仍在每日档）", tier: "ga-pr" },
  {
    name: "CI 配方核对（base/head/merge_tree）",
    tier: "ga-pr",
    note: "ISSUE \u00234300：镜像档每个门禁 job 检出后打印 base/head/merge_tree 配方并核对检出树 == payload.merge_tree（不一致 fail-closed 红 —— 判的不是 CNB 侧那棵树）。它判的是「这跑的输入对不对」，不是代码缺陷，故四个 job 各跑一次、总账记一名。",
  },
  // ── retired（降级登记，必须带理由；§13.5.30）──
  /* ISSUE ＃3378 收尾（08:25 指令）：CNB 侧从承重平台退成「站内回读结论 + 平台池镜像出口」，
   * 只为过去 CNB 承重 / 自托管节点环境存在的格子整批摘掉。降级 ≠ 删除，逐条登记「现在谁跑」。 */
  /* ── ＃3504：每日档迁 GA，七格在 CNB 与 GA 两侧都没有了执行者 ── */
  {
    name: "每日失败立案",
    note: "\u00233504：立案对象（本机执行的每日跑）不存在了。GA daily.yml 的下游 job `daily-failure-issue`（`失败立案` step，CNB 单子，\u00233436 同通道）承接本档这一跑自己的立案；格名进 `DAILY_GATE_EXECUTORS`",
    tier: "retired",
  },
  {
    name: "每日令牌权限读数",
    note: "\u00233504：读的是自托管节点 `CNB_TOKEN` 的能力面；触发口在平台池容器里只带 GITHUB_MIRROR_TOKEN 且不装依赖，读数没有消费者。脚本留手动档（npm script 直跑）",
    tier: "retired",
  },
  {
    name: "每日工具链自证",
    note: "\u00233504：GA runner 的工具链由镜像与 setup-* 钉死（daily.yml 头注原文），自证在 hosted runner 上是空转；本地钩子的对应档不随本次变动",
    tier: "retired",
  },
  {
    name: "每日镜像出勤立案",
    note: "\u00233504：脚本要 `cnb` CLI（node_modules），触发口不再装依赖。出网信号由镜像出口的红 + GA daily.yml 的 `镜像漂移判据` step 接住；`check:mirror-attendance` 留手动档",
    tier: "retired",
  },
  {
    name: "每日 YAML 真解析",
    note: "\u00233504：actionlint 二进制钉在节点常驻根，平台池容器里没有。workflows 的真解析改由 `tests/ci-ga-trigger-map.test.ts` 的结构判据 + GA runner 自身的 workflow 校验接住",
    tier: "retired",
  },
  {
    name: "每日 Python 可用性",
    note: "\u00233504：GA runner 事实读数（Python 由 ubuntu-24.04 镜像钉死），daily.yml 头注写明「刻意不承接」；相关单测用例的 env 档跳过逻辑不随本次变动",
    tier: "retired",
  },
  {
    name: "每日 Python 探针读数",
    note: "\u00233504：同上，自托管宿主机事实读数在 hosted runner 上没有对象",
    tier: "retired",
  },
  {
    name: "镜像身份",
    tier: "retired",
    note: "PR 档自托管节点镜像身份读数（恒退 0）。GA 承接代码判据后这条 build 不再判节点事实，无消费者 ⇒ 摘。脚本 ci-image-identity.mjs 留盘，每日档同名读数仍在",
  },
  {
    name: "工作区复用读数",
    tier: "retired",
    note: "PR 档 ephemeral 工作区复用形态读数（恒退 0）。CNB 主列不再有吃工作区热态的判据，无消费者 ⇒ 摘。脚本已随 \u00233480 退役",
  },
  {
    name: "缓存槽读数",
    tier: "retired",
    note: "PR 档 pnpm 缓存槽命中读数（恒退 0）。PR 档早不装依赖（GA 各 job 自己装），本格自承「假如这一档装会命中哪档」，无对象 ⇒ 摘。脚本 ci-cache-slot.mjs 留盘",
  },
  {
    name: "环境前提",
    tier: "retired",
    note: "PR 档自托管节点工具链 / 浏览器下载根前提读数（几秒、mostly 不判红）。它问的是这台节点能不能跑到下载根，而 PR 主列的判据全在 GA runner 上跑 ⇒ 摘。脚本 ci-env-probe.mjs 与 tests/ci-env-probe.test.ts 留盘（每日档环境判据仍用它）",
  },
  {
    name: "合并形态复核",
    tier: "retired",
    note: "push 档形态留痕（check-branch-guard.cjs --merge-commit）。脚本头注自承「真正的防线是平台分支保护，本条是形态留痕、不是那条防线」；主列撤掉后无对象 ⇒ 摘。平台分支保护设置不动",
  },
  {
    name: "生成态文档与源同步",
    tier: "retired",
    note: "push 档文档链格（--check --autofix）⇒ 挪 GA .github/workflows/master-gate.yml 同名 step（同款入口、同款旗标，§13.5.34 并行期已跑过若干轮逐格比对）",
  },
  {
    name: "文档引用与权威源一致",
    tier: "retired",
    note: "push 档文档链格 ⇒ 挪 GA .github/workflows/master-gate.yml 同名 step（check-doc-references.cjs 逐字一致）",
  },
  {
    name: "工作区出处",
    tier: "retired",
    note: "push 档自托管工作区出处判据（跑哪份源码 / 谁写脏过 tracked 面）。CNB 侧不再有写盘判据，GA runner 无此概念（ga-migration-checklist G-19）⇒ 摘。脚本已随 \u00233480 退役",
  },
  {
    name: "GitHub master 镜像",
    tier: "retired",
    note: "ISSUE \u00233426（\u00233378 后续指令）：与 PR 出口同形，镜像推送从自托管主列挪成 `push` 事件下第二条平台池流水线（`GitHub master 镜像（平台池）`），摘 `--readout`、退码生效；不再占 `COMFYAPP_CI_PUSH_GATES` 主列。失败出口 = 该流水线自己的 error + 每日 `镜像漂移判据` 跨仓兜底",
  },
  {
    name: "core 骨架单一事实源",
    tier: "retired",
    note: "执行者即固定结构用例的固定清单（scripts/affected-tests/fixed-structural-tests.mjs）；固定结构用例 2026-11-02 撤档后这一格随之退休，由每日单元测试全量套件覆盖",
  },
  {
    name: "core 出口纪律与基类纯度",
    tier: "retired",
    note: "执行者即固定结构用例的固定清单（scripts/affected-tests/fixed-structural-tests.mjs）；固定结构用例 2026-11-02 撤档后这一格随之退休，由每日单元测试全量套件覆盖",
  },
  {
    name: "工具链自证",
    tier: "retired",
    note: "2026-10-19 撤到每日档（每日工具链自证）：只判节点事实，不必每 PR 判（§13.5.23）",
  },
  {
    name: "Python 可用性",
    tier: "retired",
    note: "同上，撤到每日 Python 可用性",
  },
  {
    name: "Python 探针读数",
    tier: "retired",
    note: "同上，撤到每日 Python 探针读数",
  },
  // ── 2026-11-13（ISSUE ＃3662 出口 B）：下面这些 **CNB 时代的老名字**撤了 ──
  /* 它们的格**仍在跑**，只是执行者换了地方、名字也换了：
   *   · `浏览器安装` / `ESLint 零警告` / `新鲜度账` / `生产构建` / `单元测试` /
   *     `E2E 关键流程` / `API 文档生成与自检` ⇒ 执行者是 GA `daily.yml` 的同名 step，
   *     **已在 daily 段逐字登记**（daily 段是 GA step 名，账跟着执行者走）。
   *   · `分支守卫` / `提交声明核对` / `同步数据库表结构` / `类型检查` / `标题行让位` /
   *     `文件结构硬规则` / `跨平台动作对照` / `import 别名统一` / `ComfyUI 端口口径` /
   *     `内联样式注入` / `跨文件重复块` / `函数长度 TS` / `函数长度 Rust` /
   *     `模块循环依赖` / `端口推导跨语言一致性` / `CHANGELOG 碎片` / `主题色扫描` /
   *     `UI/逻辑分离` / `lib Node-only 声明` / `oxfmt 格式` / `重档静态判据` /
   *     `受影响用例` / `固定结构用例` ⇒ 执行者是 GA `pr-gate.yml` 的同名 step，
   *     **已在 ga-pr 段逐字登记**。
   * ⇒ 留着这些老名字当「retired」就是**账上写着不再跑、实际每个 PR 都跑**
   * （ISSUE ＃3662 的现场：`受影响用例` / `固定结构用例` 两格）⇒ 撤。
   * 「降级 ≠ 删除」那条规矩管的是**降级登记**（档位降了、名字要在册），
   * 管不到「名字与执行者不同名空间」这一族 —— 那一族的登记面是**逐字名的那一段**。
   */
  // ── 2026-11-05 薄化：GA `.github/workflows/pr-gate.yml` 承接（同一个 PR 事件、
  //    同一个镜像仓；PR 档只留平台读数 + 判决链，结论 2026-11-08 起由 `GA 回调结论回读` 承重读回）。
  //    逐项归属与「为什么不在这边跑」写在 `.cnb.yml` 的 `.gates` 顶部那段。──
  /* 这一段原来的 CNB 时代老名字（`Install dependencies` / `分支守卫` / `提交声明核对` /
   * `同步数据库表结构` / `类型检查` / `标题行让位` / `文件结构硬规则` / `跨平台动作对照` /
   * `import 别名统一` / `ComfyUI 端口口径` / `内联样式注入` / `跨文件重复块` /
   * `函数长度 TS` / `函数长度 Rust` / `模块循环依赖` / `端口推导跨语言一致性` /
   * `CHANGELOG 碎片` / `主题色扫描` / `UI/逻辑分离` / `lib Node-only 声明` /
   * `oxfmt 格式` / `重档静态判据`）**全部撤了**（ISSUE ＃3662）：它们的格在 GA 的 PR 侧
   * 仍在跑，登记面换成 ga-pr 段的**逐字 step 名** ⇒ 同一格在两个名字空间各一条，
   * 而不是「老名字记成 retired + 新名字记成在跑」那种两处各说各话。
   *
   * ⚠️ 唯一留在 retired 段的是 **push 档**那个安装格（名字加 `（push 档）` 后缀）——
   * push 主列早已撤掉，它没有执行者；而 GA 的 PR 侧那几个 `安装依赖` step 是**前提设施**
   * （每个 job 自己装一次），不是一格 ⇒ 不进 ga-pr 段（见 `GA_PR_INFRA_STEPS`）。
   */
  {
    name: "安装依赖（push 档）",
    tier: "retired",
    note: "push 档安装格，只被同档文档链两格吃 node_modules；两格挪 GA master-gate.yml（它自己 pnpm install）之后无消费者 ⇒ 摘。单跑单测·安装依赖 的逐字相同真身改向 每日安装依赖。⚠️ 名字带 `（push 档）` 后缀是为了不与 ga-pr 段的 `安装依赖`（GA 各 job 自己的前提设施 step）撞名",
  },
  //    `GA 回调结论回读`（§13.5.33）。原文按注释形态留在 `.gates`，恢复动作照旧。
  // ── 2026-11-08 转正（ISSUE ＃3378）：老轮询主列五格停用，执行者换成站内的
  //    `GA 回调结论回读`（§13.5.33）。原文按注释形态留在 `.gates`，恢复动作照旧。
  {
    name: "GitHub 判决回读",
    tier: "retired",
    note: "ISSUE \u00233378 转正：出站轮询 api.github.com 的 conclusion 换成站内读 `GA 回调结论回读`（`ci-ga-verdict-readout.mjs` 读 commit-statuses）；出站轮询链仍留在盘上供 `pnpm ship --gh-logs` 按需复验与快速回退",
  },
  {
    name: "日志分块 1/3",
    tier: "retired",
    note: "同上：gzip+base64 全量日志分块通道随出站回读一起停用；GA 判红日志改 `pnpm ship --gh-logs <run-id|pr号>` 按需取，不再占 PR 档三格",
  },
  { name: "日志分块 2/3", tier: "retired", note: "同 `日志分块 1/3`，随老轮询主列停用" },
  { name: "日志分块 3/3", tier: "retired", note: "同 `日志分块 1/3`，随老轮询主列停用" },
  {
    name: "GitHub 判决判定",
    tier: "retired",
    note: "同上：`ci-github-verdict-decide.mjs` 读 decision.json 折退码那格停用，承重退码改由 `GA 回调结论回读` 直接给出（fail-closed 三态：绿 0 / 红 1 / 没判过 2）",
  },
];

/**
 * **同一份实现长在另一条流水线上**的那几格（另一档名 → PR 名），比逐字同形：名字不同是刻意的（按名取块会撞车），同一件事只能由 script 相同保证。
 * 左边不一定是每日档（这里现在是每日档，push 档 `安装依赖` 在右边）；判据管「一条链被几条流水线各抄一份」，不管抄到第几条都要对账。
 * ⚠️ 只留两边都在的：`Python 可用性` / `浏览器安装` 已于 2026-10-19 撤出 PR（见 `PR_MOVED_TO_DAILY`），拿不存在的块比相同性只会教会人忽略红。
 * 2026-11-05 薄化后 PR 档不再有安装格，`Install dependencies` 那一对面换成「每日 ⇄ push」；
 * `同步数据库表结构 ⇄ 每日同步数据库表结构` 随 PR 格撤出一起消失。
 */
export const CROSS_LANE_SCRIPT_MIRRORS: Array<[string, string]> = [
  /* ISSUE ＃3378 收尾：push 主列撤掉后，`安装依赖` 那一格不再存在。
   * 「每日 ⇄ push 安装格逐字相同」这一对随之失效（§13.5.34 的切换三处里
   * 早就写明这一对要同批消失）。＃3504 再撤掉单跑/桌包的 CNB 前提格后，
   * CNB 配置内已没有任何跨档副本 —— 同形判据换宿主到 GA workflow 之间
   * （daily.yml ⇄ oneshot-*.yml 的 `run:` 行），见「单跑口」describe。 */
];

/**
 * 两格 env 之间**唯一被登记过的差别**：`每日安装依赖` 不接槽（ISSUE ＃2081）；键按左边格子名取，所以「哪格可少这行」一表说清。push 档 `安装依赖` 不在表里（理由的主语是「后面有没有 `next build`」，＃2851）。
 * ⚠️ 钉的是更窄的形状：名单键在**右侧那一格**里必须**正好置一行** `KEY: "1"`；每日侧**一个字都不出现**（写 `"0"` 也算违规）。
 * 2026-11-05 起右侧是 push 档（PR 档的安装格已撤到 GA），符号名沿用旧名以免牵动调用面，
 * 语义看这条注释与 `CROSS_LANE_SCRIPT_MIRRORS` 的配对。`toEqual` 未松，否则判不出
 * 「不相同的那一行正是被允许的那一行」。
 */
export const DAILY_ENV_ONLY_ON_PR: Record<string, Array<string>> = {
  /* ISSUE ＃3378：push 安装格已撤 ⇒ 不再有「哪格可少 COMFY_CI_SLOT 这一行」的
   * 两格对照。表留空壳是让「跨档同形」判据仍有对象，不静默跳过。 */
};

/** 一行 env 赋值的键名；不是赋值形状（如脚本行 `$enc=…` / `node …`）回 `null`。 */
export function envAssignmentKey(line: string): string | null {
  const m = /^(?<key>[A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(line.trim());
  return m?.groups?.["key"] ?? null;
}

/** 判「PR-only 例外」的形状；回 `null` = 合法，回一句字符串 = 下一动作。 */
export function checkPrOnlyEnvExceptions(
  dailyEnv: Array<string>,
  prEnv: Array<string>,
  onlyOnPr: Array<string>,
): string | null {
  for (const key of onlyOnPr) {
    const onPr = prEnv.filter((l) => envAssignmentKey(l) === key);
    const onDaily = dailyEnv.filter((l) => envAssignmentKey(l) === key);
    if (onPr.length !== 1) {
      return `登记为「只在 PR 那一格」的 ${key}，在 PR 那格读到 ${onPr.length} 行 —— ${
        onPr.length === 0
          ? "名单过期了：要么把键从 DAILY_ENV_ONLY_ON_PR 里删掉，要么把配置改回去"
          : "同一个键写两遍是 YAML 的静默覆盖，谁都不知道生效的是哪一行"
      }`;
    }
    const prLine = onPr[0] ?? "";
    if (!/:\s*"?1"?\s*$/.test(prLine)) {
      return `PR 那一格的 ${key} 不再是「置着」的形状（原文：${prLine}）—— 这条例外钉的是「PR 接槽、每日不接」，不是「这几行可以随便漂」`;
    }
    if (onDaily.length > 0) {
      return `每日那一格又写上了 ${key}（原文：${onDaily[0] ?? ""}）—— 接槽把作业里的 node_modules 接成指向项目根之外的链，而每日档后面背着 next build（两臂读数与因果见 ISSUE \u00232081、规范 §13.5.3.4.3）`;
    }
  }
  return null;
}

/** 剥掉登记为 PR-only 的那几行，剩下的才拿去逐字比。 */
export function dropPrOnlyEnvLines(env: Array<string>, onlyOnPr: Array<string>): Array<string> {
  return env.filter((l) => !onlyOnPr.includes(envAssignmentKey(l) ?? ""));
}

/** `45m` / `30m` / `3h` → 分钟的换算随「CNB stage `timeout` 预算」判据一并退役：\u00233504 起重档预算都长在 GA workflow 的 `timeout-minutes` 上（整数分钟，无需换算）。 */

/**
 * 某一格里**真正会执行**的命令行（丢掉空行与 shell 注释）：不比整块 —— 散文解释本就该不同，要求逐字只会逼人删注释，而漂移只藏在命令行。
 * 返回数组而非拼好的字符串，红的时候差在哪一行一眼可见。
 */
export function executableScriptLines(text: string, name: string): Array<string> {
  return stageScriptLine(text, name)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

/**
 * 「这一格会在作业里真构建」的命令形态。接槽把 `node_modules` 接成指向项目根外的 junction，Turbopack 有硬要求 ⇒ 每日档不接（\u00232081 的 13.8s 死法）；push 档接槽的依据就是「无构建格」（\u00232851），加格者须被当场拦住。
 * ⚠️ `tauri build`（\u00232883）：桌包档经 tauri CLI 间接触发（`pnpm tauri build`），`build-desktop.mjs` 只写在 `tauri.conf.json` 的 `beforeBuildCommand` 与 `.cnb.yml` 的**注释**里。
 * 注释不在 `executableScriptLines()` 输入面上，旧三枚标记判现役桌包档会假阴性「没有构建格」，一旦用于 \u00232853 期望 1 就直接摘掉这条安全前提。
 */
export const BUILD_CONSUMER_MARKERS: Array<string> = [
  "ci-daily-build.mjs",
  "build-desktop.mjs",
  "next build",
  "tauri build",
];

/** 从「格名 → 该格真正执行的命令行」里挑出含构建消费者的那几格（名字原样回，红时指得出人）。 */
export function stagesWithBuildConsumer(scripts: Map<string, Array<string>>): Array<string> {
  const out: Array<string> = [];
  for (const [name, lines] of scripts) {
    if (lines.some((line) => BUILD_CONSUMER_MARKERS.some((marker) => line.includes(marker)))) {
      out.push(name);
    }
  }
  return out;
}
