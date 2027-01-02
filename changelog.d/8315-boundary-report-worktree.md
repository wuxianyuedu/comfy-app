## Fixed

- **边界 mock 存量读数不再逐文件起 `git show`（#8315）**：`check-test-boundary-mocks.cjs --report` 改为一次 `git ls-files` 后直接读工作树当前内容；此前 2000+ 份测试逐文件起 git 子进程，本机 Windows 超 240 秒跑不完。修复后本机约 10.5 秒出全仓读数（业务模块 mock 785 处 / 322 份测试），并补 `--report` 读工作树当前内容而非索引旧版本的回归用例。
