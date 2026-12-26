## Changed

- **恢复三条停用的门禁自测（#7148）**：`eslint-gate-canary` 改为从判决配置派生
  不含 `jsPlugins` 的临时配置（冷启动不再加载 7 个插件与 875 条规则），`base-check`
  自测改用 `git fast-import` 建一份共享真仓库夹具并按需拷贝、生产侧把上游/主干/HEAD
  解析收成单条 `git rev-parse`/`for-each-ref` 与纯决策函数 `chooseAttribution`，
  `check-bundle-budget` 自测改为共享一次 `git init` 模板后按用例拷贝；同时缓存
  `gate-repo` 默认运行时源索引。`SUSPENDED_GATE_TESTS` 清空，三条自测重新进入固定
  结构清单。
