## Changed

- **文档中心索引补全（`docs/` 全量整理）**：`docs/README.md` 此前有 20 份文档从索引不可达
  （`docs/audits/` 10 篇、`docs/superpowers/specs/` 5 篇、`docs/guides/` 4 篇、
  `docs/guides/reviews/` 1 篇）。本次补齐：
  - §1 总览表补 4 篇缺失指南（`a11y-pages` / `ui-screenshot` / `multi-checkout-collaboration` /
    `ga-migration-checklist`）；「审计整改报告」「设计规格」两行改为当前事实（旧文案还写着
    「当前仅架构风险审查」）；
  - 新增 §9 归档索引：审计台账 10 篇 / 设计规格 5 篇 / 评审归档 1 篇，逐篇一行入口；
  - 新增 §6.1「按角色直达」表（新成员 / 功能开发 / UI 评审 / 服务端 / 启动构建 / 排障 /
    提交 PR / 翻历史结论 / 维护文档）；
  - §7.3 补一句：新增审计文档要在 §9.1 登记一行（索引闭环）；
  - 修 `docs/product/` 三处断链（`guides/codefilm-usage.md` → `../guides/codefilm-usage.md`）。
- **`docs/audits/2026-11-04-oxlint-t1-burndown.md` 章节号去重**：原文有两个「## 四」
  （`四、维护规则` 与 `四、全规则档缺口`）。把「全规则档缺口」提到 §四 的位置（4.1–4.5
  编号不动），原 四/五/六 顺延为 五/六/七（维护规则 / T2 结构规模类 / vitest 插件）；
  `oxlint.config.ts` 与 `oxlint.parity.config.mjs` 里「台账 §五/§六」的引用同步改成 §六/§七。
