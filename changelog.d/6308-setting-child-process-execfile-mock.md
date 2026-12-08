## Fixed

- `setting.test.ts` 的 `downloadDir` / `revealDownloadDir`（#6221）两条用例在 Windows 本地红：`child_process` 桩只给了 `spawn`，而 `resolveDownloadDirAsync` 在 win32 分支会 `execFile("reg.exe", …)` 读下载目录注册表（Linux CI 不走这一支，故 CI 一直绿、只有 Windows 本地炸）。给桩补 `execFile`，默认回调一个 error（等价「注册表读不到」→ 回落默认 `~/Downloads`），Windows 本地 42 例全绿、Linux CI 不回归（#6308）。
