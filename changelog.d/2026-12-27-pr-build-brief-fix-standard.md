## Changed

- **新增开发规范：提 PR 后构建判红先看 `pnpm ship --gh-logs pr:<号> --brief`；brief 看不清是哪些文件出问题、出什么问题，就直接改掉**（`AGENTS.md` 硬规则 36 / 规范 §13.10.18 / `.qoder/skills/ship/SKILL.md` 用法表同步登记）。看不清时先读完整日志 / `--diagnose` / `--stage-log` 定位：当前 PR 分支仍可续写（未合并、可 push）就在当前分支补提交，已合并 / 关闭 / 冲突解不开或修复应独立成单就开新分支走 PR；若根因是摘要抽取面漏识别证据形状，同批补 `scripts/ship/ship-ga-logs-digest.mjs` 与用例，不把模糊 brief 当结论。
