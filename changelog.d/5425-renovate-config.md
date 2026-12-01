## Added

- 依赖自动升级配置（ISSUE #5425）：新增仓库根 `renovate.json` —— 每周一次、按
  「pnpm devDependencies / dependencies 非 major + tauri(npm) + cargo(src-tauri)」
  分组，major 由 `separateMajorMinor` 单独出 PR，`automerge: false`（合入仍走 CNB
  门禁）；双锁面 `pnpm-lock.yaml` 与 `src-tauri/Cargo.lock` 都在管理面内。
  选用 Renovate 而非 Dependabot：源库与合并面都在 CNB，镜像仓 PR 合并不回源库。
  `PRODUCTION-GAPS` C1 同步为「配置已就位，启用待平台身份」。
