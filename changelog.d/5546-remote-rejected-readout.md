## Fixed

- PR 镜像格在推送被 GitHub 侧以 `remote rejected` 拒绝时（ISSUE #5546），日志只把回话原样摊开并给一句「本地 `git ls-remote` / `git push --dry-run` 各定一次值」的三选一 —— PR 读者与下一个 AI 手上没有那台机器，念不出细分原因。`explainRemoteProbeFailure()` 新增一族：命中 `remote rejected` 且不是 egress / 仓库不存在 / 身份够不到 / 5xx 瞬时那几族时，明念「推得进仓库、但这一条 ref 被拒」，把回话括号里的原因词（`failed` / `pre-receive hook declined` / `protected branch hook declined` …）原样带出，下一动作收成一件 —— 去 GitHub 仓库的 Rules / rulesets 查分支保护是否覆盖 `cnb-pr-*`。退码不变（仍落 exit 2），只是把下一动作从三选一收成一选一。同批补 5 条行为用例（现场原话 / 两种 hook 拒绝 / 无括号原因词 / 5xx 不吞）。
