## Fixed

- 升级 `postcss-selector-parser` 7.1.6 → 7.1.8（ISSUE #7330）：Dependabot medium 告警 #49
  （GHSA-67xj-gfww-g738）—— 选择器解析的二次复杂度可耗尽 CPU。由 `shadcn` 传递引入
  （构建期工具链，不进产物），经 `pnpm-workspace.yaml` 的既有 override
  `postcss-selector-parser@7` 升到最小可达修复版。
