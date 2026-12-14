## Fixed

- **`check-issue-refs.mjs` 的全仓档读 git 路径没关 `core.quotePath`（master 存量红，ISSUE #6709）**：
  `allTrackedTextFiles()` 用 `git ls-files` 列落点后，对着 git 默认的八进制转义串判扩展名 / 判
  skip 名 ⇒ 全仓档**静默漏掉每一份中文路径**（不报错，读数看着正常）。改成
  `run("git", ["-c", "core.quotePath=false", "ls-files"])`，与
  `tests/git-path-quoting.test.ts` 那条静态判据要求的形态一致；不动豁免、不动阈值。
  这条在 `origin/master` 上就是红的（那一行与判据文本两边都逐字未变），会拦下每一个 PR，
  按硬规则 14 在 #6708 的分支上一并收掉。
