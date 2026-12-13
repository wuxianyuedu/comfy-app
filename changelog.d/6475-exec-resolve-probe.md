## Fixed

- **修 `executable-resolve.test.ts` 里那条在 Windows 上恒红的用例（#6475）**：「裸名字 `.bin` 里没有 ⇒ 照原样起」用 `platform: "linux"` 模拟 POSIX、造了一个 `#!/bin/sh` 夹具，却没注入假探针 ⇒ `whichCommand()` 走默认的 `realUsabilityProbe` 会真去 exec 那个夹具：Linux 认得 shebang 所以绿，Windows 上恒 `ENOEXEC` ⇒ 候选被判「不可用」跳过 ⇒ 返回裸名字 ⇒ 红。修法是给这条用例注入「只看候选名、不真起进程」的探针（与同文件 `passthrough()` 同形），**被测实现逐字不动** —— 这条判的是「PATH 上解析到什么」，不是「它真能跑」。
- 归因留痕：同一条断言在 `origin/master`（`9b6168248`）的干净 worktree 上同样失败（36 passed / 1 failed），是存量红而不是某次改动引入；根因、修法与反控写在 #6475。
