## Changed

- 收编 4 项与 oxlint 重复的自研判据，删除对应脚本、自测与门禁接线：
  - 模块循环依赖：改用 oxlint `import/no-cycle`（全规则档已判 error），移除 `check-circular-deps.cjs` 及 pre-commit / pr-gate / 聚合档接线；
  - 重复属性：`oxlint` 判决配置补 `no-dupe-keys`（测试夹具按文件类豁免），移除 `check-ts-duplicate-keys.cjs`；
  - 非空断言：改用 oxlint `typescript/no-non-null-assertion`，移除 `check-non-null-assertions.cjs`；
  - 点击键等价物：改用 oxlint `jsx_a11y/click-events-have-key-events` + `jsx_a11y/no-static-element-interactions`，移除 `check-click-keyboard.cjs`。
- `check-format.cjs` 已评估：本体是 oxfmt 包装，`--staged` / `--changed` / `--report` 判面由现有测试钉住，本轮保留该包装入口，不另造第二套格式判据。
