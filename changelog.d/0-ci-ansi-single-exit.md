## Changed

- **ANSI 去色收敛到单一出口**：`ci-step-verdict.mjs` 原本手搓一份 SGR 颜色剥离正则（`String.fromCharCode(27)` 拼 `[0-9;]*m`），与 `ci-ansi.mjs` 重复；改为复用 `ci-ansi.mjs` 新增的 `stripAnsiSgr()`（逐行去色、不归一换行，与原行为逐字等价）。自此 ANSI 转义剥离只由 `ci-ansi.mjs` 一处维护。
- 其余「自研通用工具改用现成依赖」的候选（`globToRegExp`→picomatch、JSONC 剥离→jsonc-parser、argv→`node:util` `parseArgs`、版本比较→semver）经评估均需新增直接依赖或逐处语义对拍，本轮不换，结论记在评估单 #7922。
