## Changed

- 打开 `allowUnreachableCode` 与 `allowUnusedLabels` 两枚严格开关：不可达代码与未使用标签进入类型检查判据，删除 `check-reformat-only.cjs` 中 `process.exit(...)` 后多余的 `return;`，运行时行为不变。
