## Fixed

工作流库左列表的二级分组行不再横向溢出（#6221）：此前那一行是 `w-full` + `ml-2` —— 外边距不计入 `width:100%`，于是它的右边界比父容器多出 8px，行尾（计数、来源徽标）被推出可视区，滚动区还多出一条横向滚动条。右移改由 `pl-4` 表达，滚动区补 `overflow-x-hidden` 兜住将来再有行超宽；树容器的聚焦环从 `ring` + `ring-offset` 换成 `outline` + `outline-offset`（前者在没有底色的容器上会把环挖断，聚焦时看不出焦点在哪）。

## Added

工作流库「下载」会说清文件落到了哪里（#6221）：提示改成「已下载：<文件名>」+ 第二行「已保存到本机下载目录：<绝对路径>」，并在详情头部「下载」旁边新增「下载目录」按钮，一键在文件管理器里打开该目录。桌面壳里的下载发起自应用内部，用户看不到浏览器那条下载记录 —— 只说文件名等于让他自己去找。落点判据是新地基 `~/lib/shell/download-path`（Windows 读系统 `User Shell Folders` 里 downloads 那条、macOS 取 `~/Downloads`、Linux 读 `XDG_DOWNLOAD_DIR`），目录不存在时如实标注「还没创建」而不是编一个地址；「打开下载目录」走新增的 `setting.revealDownloadDir`，入口不接受任意路径 —— 服务端自己算出目录再交给文件管理器，比 `revealPath` 的「在检出目录内」那一道更窄。

## Fixed

工作流库报的下载落点不再是「拼出来的默认目录」（#6221）：此前 `~/lib/shell/download-path` 的 Windows 分支直接拼 `<用户目录>\Downloads`，而**在系统里改过下载目录**的机器上，浏览器跟的是系统那份配置 —— 于是界面报 `C:\Users\<名>\Downloads`、文件却落在自定义目录，点「下载目录」打开的是一个空目录。现在 Windows 分支读 `User Shell Folders` 里 `{374DE290-123F-4565-9164-39C4925E467B}`（= `FOLDERID_Downloads`，系统「属性 → 位置 → 移动」改的就是这一条）并展开 `%USERPROFILE%` 一类变量；读不到 / 值不是绝对路径才回退默认 `~/Downloads`。`setting.downloadDir` 与 `setting.revealDownloadDir` 改走 `resolveDownloadDirAsync`，每次现读、不缓存（用户随时可能在系统设置里改）。
