/** 产品规格分域详述目录与 26 篇分域篇（与 feature-catalog.md §2.1–2.26 一一对应）。
 *  单一出处：SCOPED_DOCS、产品状态一致性判据与编号对账用例都从这里取，不各抄一份。 */
const FEATURE_SPECS_DIR = "docs/product/feature-specs";
const FEATURE_SPECS_PARTS = Object.freeze([
  "specs-01-ws.md",
  "specs-02-au.md",
  "specs-03-cv.md",
  "specs-04-wp.md",
  "specs-05-wf.md",
  "specs-06-gn.md",
  "specs-07-qe.md",
  "specs-08-op.md",
  "specs-09-md.md",
  "specs-10-cs.md",
  "specs-11-cu.md",
  "specs-12-lm.md",
  "specs-13-st.md",
  "specs-14-mc.md",
  "specs-15-sr.md",
  "specs-16-qa.md",
  "specs-17-ag.md",
  "specs-18-al.md",
  "specs-19-cl.md",
  "specs-20-sl.md",
  "specs-21-fl.md",
  "specs-22-co.md",
  "specs-23-ac.md",
  "specs-24-ef.md",
  "specs-25-tm.md",
  "specs-26-cf.md",
]);
const FEATURE_SPECS_FILES = Object.freeze(
  FEATURE_SPECS_PARTS.map((name) => `${FEATURE_SPECS_DIR}/${name}`),
);

const SCOPED_DOCS = [
  // 试点：启动链路类（首批纳入）
  "docs/standards/launch-and-build.md",
  "docs/startup-hotreload.md",
  "docs/guide-non-developer.md",
  "docs/guide-stale-code.md",
  // 扩展：含值类引用的文档
  "docs/standards/Comfy-APP-T3-项目开发规范.md",
  "docs/standards/16-shadcn-ui与表单校验.md",
  "docs/workshop-mcp.md",
  // 全量：standards 规范正文（01~19 章，除已纳入的 16）
  "docs/standards/01-架构与状态管理.md",
  "docs/standards/02-性能规范.md",
  "docs/standards/03-样式与-tailwind.md",
  "docs/standards/04-组件设计.md",
  "docs/standards/05-类型安全.md",
  "docs/standards/06-无障碍访问-a11y.md",
  "docs/standards/07-日志系统.md",
  "docs/standards/08-异步与副作用.md",
  "docs/standards/09-路由与导航.md",
  "docs/standards/10-错误处理与降级.md",
  "docs/standards/11-测试与可观测性.md",
  "docs/standards/12-代码组织与文件结构.md",
  "docs/standards/13-提交与-code-review.md",
  "docs/standards/14-反模式速查表.md",
  "docs/standards/15-附录.md",
  "docs/standards/17-UI与逻辑分离.md",
  "docs/standards/18-lib层规范.md",
  /* 代码质量最严规范：它点名的每个执行者（`scripts/gates/**` 的判据与读数入口）都是会失效的
   * 路径，漂了就会指着一个不存在的判据说「有人守」—— 与其余各章同族，纳入校验。 */
  "docs/standards/19-代码质量最严规范.md",
  /* 03 / 07 / 12 三章按主题拆出的分篇（超单篇软预算）：与母章同样纳入值类/路径/命令引用校验。 */
  "docs/standards/style-theme-and-dark-mode.md",
  "docs/standards/style-layout-blur-and-surface.md",
  "docs/standards/style-rhythm-and-motion.md",
  "docs/standards/logs-runtime-and-panel-timeline.md",
  "docs/standards/logs-service-output-and-panel-layout.md",
  "docs/standards/logs-panel-reviews.md",
  "docs/standards/logs-startup-and-privacy.md",
  "docs/standards/code-org-import-graph-and-hygiene.md",
  "docs/standards/code-org-duplication-and-dead-code.md",
  "docs/standards/code-org-reuse-and-entrypoints.md",
  /* 超大章拆出的分篇：与母章同样纳入值类/路径/命令引用校验，避免拆出后变成静默盲区。 */
  "docs/standards/ci-gates-and-troubleshooting.md",
  "docs/standards/changelog-and-issue-workflow.md",
  "docs/standards/ship-diagnosis-and-replies.md",
  "docs/standards/ui-primitive-reuse-rules.md",
  "docs/standards/ui-storybook-governance.md",
  "docs/standards/ui-overlay-z-index.md",
  "docs/standards/testing-e2e-visual.md",
  "docs/standards/testing-shell-and-local-gates.md",
  "docs/standards/testing-vitest-patterns.md",
  /* 11 章超单篇软预算后二次拆出的分篇（§11.29–§11.31）。 */
  "docs/standards/testing-harness-and-budgets.md",
  "docs/standards/testing-env-and-concurrency.md",
  "docs/standards/testing-static-contracts.md",
  "docs/standards/testing-ratchets-inventory.md",
  "docs/standards/launch-preflight-and-process.md",
  "docs/standards/launch-logs-and-troubleshooting.md",
  /* §4–§5 按题拆出的分篇（原单篇超体量预算）：与导航篇同样纳入值类/路径/命令引用校验。 */
  "docs/standards/launch-log-layout.md",
  "docs/standards/launch-troubleshooting-startup.md",
  "docs/standards/launch-troubleshooting-runtime.md",
  "docs/standards/launch-troubleshooting-ui-and-gates.md",
  "docs/standards/build-pipeline.md",
  "docs/standards/desktop-packaging.md",
  "docs/standards/windows-and-cross-platform.md",
  // 全量：guides 规范指南（不含 reviews 评审归档、api 自动生成、superpowers 设计归档、audits 过程文件）
  // 功能流程图：与规范同样纳入，保证图里引用的路径 / 值不会随源码静默过期。
  "docs/guides/feature-workshop-flow.md",
  "docs/guides/feature-workflow-library-flow.md",
  /* CI 判决链流程图（相关记录）：图里点名的每条路径都是**执行者**（`.cnb.yml` 的格、
   * `.github/workflows/*` 的 job、`scripts/ci/**` 与 `scripts/ship/**` 的入口），
   * 纳入校验才保证「图上说有人跑」不会在脚本搬走之后继续成立。 */
  "docs/guides/ci-ga-flow.md",
  "docs/guides/DEV-QUERIES.md",
  "docs/guides/PRODUCTION-GAPS.md",
  /* 页面级 a11y 审计指南（相关记录）：里面的命令（`pnpm a11y:pages`）、落点
   * （`log/e2e/a11y-pages-*.json`）与台账路径都来自源码，纳入校验。 */
  "docs/guides/a11y-pages.md",
  "docs/guides/TESTING.md",
  "docs/guides/sync-after-pull.md",
  /* 开发期环境体检指南（相关记录）：它列出的九/十个转调对象（`scripts/**` 的路径）
   * 与三条 pnpm 命令都是会失效的引用 —— 漂了就会指着一个不存在的入口，纳入校验。 */
  "docs/guides/doctor.md",
  /* 开发下一步聚合读数指南（相关记录）：它点名的四个出处（`docs/guides/PRODUCTION-GAPS.md`、
   * `docs/product/feature-catalog.md` / `team-architecture-roadmap.md`）与实现件
   * （`scripts/dev-next/dev-next.mjs`）、`pnpm dev:next` 命令都是会失效的引用 —— 漂了就会指着一个
   * 不存在的入口，纳入校验。 */
  "docs/guides/dev-next.md",
  /* 开发状态总览指南：它点名的六个出处（`scripts/work-status/work-status.mjs`、
   * `scripts/ship/ship-branches.mjs`、`scripts/launcher-core/port-reap.mjs`）与
   * `pnpm work:status` / `pnpm dev:next` / `pnpm ship --claims` 等命令都是会失效的引用。 */
  "docs/guides/work-status.md",
  /* AI 开发过程日志与周聚合报告指南：它点名的落点（`.tmp/agent-runs/`、`scripts/agent-runs/`、
   * `scripts/agent-hooks/run-log.mjs`）、`pnpm dev:report` 命令与四态词表都是会失效的引用。 */
  "docs/guides/dev-report.md",
  /* 代码成片使用与排期指南：它点名的实现落点（`src/lib/codefilm/render-budget.ts`
   * 等）、术语分组与需求编号都是会失效的引用，纳入校验才不会在文件搬走后继续成立。 */
  "docs/guides/codefilm-usage.md",
  /* 工坊 CLI 使用指南：里面的命令 / 旗标 / 路径（`scripts/platform/agent-film*.mjs`、
   * `--help`、`generated/films/` 等）都来自源码，纳入校验才保证文档引用不随代码漂移。 */
  "docs/guides/agent-film-cli.md",
  /* 代码成片 CLI 指南：`pnpm agent:codefilm` 子命令、脚本路径、HTTP 路由与退出码都来自源码。 */
  "docs/guides/agent-codefilm-cli.md",
  /* 代码成片质量评审清单：命令、脚本路径与产品/术语引用都是会失效的落点，纳入校验。 */
  "docs/guides/codefilm-quality-review.md",
  /* 节点镜像的操作指南：它引用的四件落点（Playwright 的浏览器路径）与两条环境变量名
   * 都来自源码，漂了就会指着一个不存在的位置 —— 与 `sync-after-pull.md` 同类，纳入校验。 */
  "docs/guides/ci-node-image.md",
  /* 开发盘（ReFS / Dev Drive）红利指南：它引用的落点（pnpm store、四个缓存目录名、
   * Defender 排除项的命令形态）都来自机器配置，漂了就会指着一个不存在的位置 ——
   * 与 `sync-after-pull.md` 同类，纳入校验。 */
  "docs/guides/dev-drive-refs.md",
  /* 提交身份指南：里面的命令形态（--show-origin / includeIf）与「author 与 committer
   * 谁会被平台流程改写」都是从 git 与平台行为实测来的，写错了不会报错、只会照着
   * 一个失效的配置去配 —— 与 `sync-after-pull.md` 同类，纳入校验。 */
  "docs/guides/git-identity.md",
  /* GA 侧适配清单：逐条写着 `.github/workflows/*` 的落点与「CNB 侧不动」的边界，
   * 条目状态还挂着 PR 号 —— 漂了就会指着一个不存在的 PR 或已改名的 workflow 说
   * 「已完成」，与 `sync-after-pull.md` 同类，纳入校验。 */
  "docs/guides/ga-migration-checklist.md",
  /* UI 改动截图指南（相关记录）：里面写着的入口（`pnpm screenshot`）、落点
   * （`log/screenshots/`）、浏览器安装命令与主题持久化键都来自源码，漂了就会
   * 指着一条不存在的命令说「照这个截」—— 与 `sync-after-pull.md` 同类，纳入校验。 */
  "docs/guides/ui-screenshot.md",
  /* 性能取证指南（相关记录）：里面写着的入口（`pnpm profile`）、落点
   * （`log/profiles/`）、录制类别与浏览器安装前提都来自源码，漂了就会指着一个
   * 不存在的命令说「照这个录」—— 与 `ui-screenshot.md` 同类，纳入校验。 */
  "docs/guides/perf-trace.md",
  /* 运行时性能采集（相关记录）：指南里引用的 pnpm perf:report 与文件落点同样要
   * 参与校验（与 perf-trace 同族：命令写在文档里，就必须真实存在）。 */
  "docs/guides/perf-runtime-collector.md",
  /* comfy-cli 执行排障指南（相关记录）：里面写着的 setup 入口、执行链落点
   * （executor-cli / executor-cli-stream）、run 状态与日志文件名都来自源码，
   * 漂了就会指着一个不存在的文件排障 —— 与 `sync-after-pull.md` 同类，纳入校验。 */
  "docs/guides/comfy-cli-debug.md",
  /* 多检出协作指南（相关记录）：里面写着的四个 env 键、DB 路径形态与产物根覆盖
   * 都来自启动链与产物布局的唯一出处，漂了就会指着一个不存在的开关让多检出互相误杀。 */
  "docs/guides/multi-checkout-collaboration.md",
  /* 《出端之刃》制作 playbook（相关记录）：里面写着的 tRPC 出口、params 字段与
   * film.create 的 visualBible / negativeExtra 都来自源码，漂了会让录制口径指向不存在的开关。 */
  "docs/guides/production-playbook-chuduan-zhi-ren.md",
  /* AI 短片五步工作流通用模板（相关记录）：与实例共用同一批 tRPC 出口和 params 字段，
   * 漂了会让新项目照抄到不存在的开关。 */
  "docs/guides/ai-short-film-workflow.md",

  /* 产品需求文档（相关记录）：产品功能与需求的唯一口径。里面大量引用代码落点
   * （router / 组件 / 表名）与功能状态，漂了就会指着一个不存在的实现说需求 ——
   * 与功能流程图同类，纳入校验。 */
  "docs/product/README.md",
  "docs/product/overview.md",
  "docs/product/feature-catalog.md",
  "docs/product/feature-specs.md",
  /* 分域详述 26 篇（与 feature-catalog.md §2 同一分域边界）：逐条写状态 / 需求 /
   * 行为与验收 / 代码落点，漂了就会指着一个不存在的实现说需求 —— 与总表同批纳入校验。 */
  ...FEATURE_SPECS_FILES,
  /* 六阶段规格（相关记录）：创作主链路的验收基准。里面逐阶段写死代码落点与现状
   * 判断（角色/分镜是 JSON 列、工坊阶段⑥不产 MP4），漂了就会指着一个不存在的实现说需求。 */
  "docs/product/pipeline-stages.md",
  /* 团队化架构路线裁决（相关记录）：边界表、三阶段路径与 FR-TM 需求编号都是
   * 需求侧口径，漂了就会指着一个不存在的阶段或 capability 说「该做」 —— 纳入校验。 */
  "docs/product/team-architecture-roadmap.md",
];

module.exports = {
  SCOPED_DOCS,
  FEATURE_SPECS_DIR,
  FEATURE_SPECS_PARTS,
  FEATURE_SPECS_FILES,
};
