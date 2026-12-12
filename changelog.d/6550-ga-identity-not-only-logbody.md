## Fixed

- **GA 回调回读的身份不再只挂在日志正文上（#6550）**：这一格此前唯一的归属证据是回调日志里
  那行 `echo`（`get-build-stage` 的 `content`），而它在 CI 容器里时读时骨架 —— PR #6521 现场
  （`cnb-8gu-1k9idtpaq`）**同一枚令牌、同一版 CLI（1.25.25）**，CI 拿到骨架、开发机同一格 89 行，
  于是每次抖动都被折成「没判过」拦合。#6550 的实测同时**否掉了「应答形状随 CLI 版本变」这个
  旧假定**（`ci-ga-verdict-executor.mjs` 文件头此前就这么记的，已改为「版本只是读数、不是成因」）。
  本轮补上首选的那一半：**派发侧把本条回调绑定的预合并 sha 写进 build 标题**
  （`buildTitle(title, pr, sha)` → `… (#N) · sha=<40hex>`），回读侧新增 `shaFromTitle` 认法，
  并在**构建记录的 `sha` 字段缺席**时（现场出现过「记录带 title 而 sha 为 null」）回落标题那枚 ——
  `identityFromBuildRecord` 与环 1 的 `ownerOf` 同一条口径（接 #6563 收成的一处读法）。
  `prOfBuild` 的尾锚同步容忍这段尾缀，号仍只从 `(#N)` 认，不另起第二份来源。
  退码一个字不改（认不出仍是 2，fail-closed 拦合）——这是**补证据链**，不是放宽判据。
