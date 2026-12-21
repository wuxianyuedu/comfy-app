## Fixed

- 文档里的「引用 / 结构」漂移收口：产物落盘路径改回现布局 `generated/<媒体类型>/<模型名>/<模式码>/<taskId>/`
  （`docs/product/overview.md` / `feature-specs.md` 里残留的 `generated/projects/<projectId>/…` 是旧写法，
  projectId 早已不进路径）；`docs/product/*.md` 里 3 处断链 `guides/codefilm-usage.md` 改成 `../guides/…`；
  `launch-and-build.md` 里引用不存在的 `opencode.json` 与已删除的 `app/login/page.tsx` 各自改对；
  登录流程移除后仍按旧流程写的段落逐处订正（03 / 09 / 10 / 11 / 12 / 16 / 18 章、`DESIGN.md`、`TESTING.md`）。
- 设计稿 `docs/superpowers/specs/2026-11-28-code-driven-video-generation-design.md` 的 §5 加一行落地态注记：
  MCP 工具的实际名字是 `codefilm_generate_contract` / `codefilm_validate_contract` / `codefilm_preview_shots`，
  渲染入队走应用内 `codeFilm.render`（不改写历史表体）。
- `pnpm doc:check` 新增两条判据（`scripts/gates/check-doc-layout-and-links.cjs`）：
  ① 产物路径布局的字面量核对 —— 文档里 `generated/<X>/…` 的首段必须是布局首段或固定子层，
  权威源是 `output-layout.ts` / `output-paths.ts`（登记为 `artifact.layout`，见 `docs/reference-facts.md` §1.9）；
  ② 相对 markdown 链接的存在性 —— 从文档所在目录解析后必须存在（此前只有 AGENTS.md 有这类判据）。
- 新判据上线即抓到一处真漂移：`generated/reference-library` 是组件里写死的字面量，不在固定子层登记里；
  补 `referenceLibraryRoot()` 收口（`src/lib/media/output-paths.ts`），调用点改从 `ARTIFACT_ROOT_DIR` 拼。
