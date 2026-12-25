## Fixed

- 下载目录判据的默认档（`resolveDownloadDir`）改为按**注入的 platform** 拼默认目录：`win32` 走 `path.win32.join`、其余走 `path.posix.join`。此前用宿主平台的 `path.join`，在 Windows 检出上跑 darwin / linux 档时 POSIX 的 home 被拼成反斜杠路径（`\Users\me\Downloads`），4 条用例红。真实运行行为不变（各宿主上两种 join 与该平台一致），同批把 Windows 默认档用例的期望值改为 win32 形态。
