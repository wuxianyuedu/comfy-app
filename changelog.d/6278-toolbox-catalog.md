## Changed

- **工具台目录补齐治理/取证类零参入口（#6278）**：`tools/toolbox/catalog.ts` 新增「治理与取证」组（`license:check` / `sbom:generate` / `diag:pack` / `deps:triage` / `version:set` / `tw4:scan` / `theme:scan` / `ui:primitives:report` / `code:dup-candidates` / `doc:toc`），质量门禁组补 `check:scripts-types` / `check:idempotency` / `check:comment-headers` / `check:merged-side-loss`；`sbom:generate` / `diag:pack` / `version:set` 标 danger，前两者标 longRunning。真实目录用例钉住 14 个 id 与 danger 档。
