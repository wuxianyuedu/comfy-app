## Fixed

- 已清零 oxlint 规则集 `--staged` 快检不再把已删除源码算进输入面，修复「提交里只要删了源码文件就退 2」的误红（#7400）：`readCommitFace()` 返回的暂存路径含删除项，原实现只按扩展名过滤，导致 `number_of_files`（实际只能扫现存文件）小于 `requestedFiles` 而判「没跑起来」。`filterStagedSourcePaths()` 增加存在性判定，`stagedSourcePaths()` 传入工作树文件检查；补单测覆盖删除路径被排除。
