## Fixed

- **详情产物下载链接键盘聚焦时可见**（#5703）：`HistoryDetailModal` 的「下载 /
  下载视频」链接在 `opacity-0` 基础上补 `group-focus-within`、`focus-visible`
  与 `@media(hover:none)` 三档可见形态，并给 `focus-visible:ring` 焦点框；
  Tab 到该链接即可看清焦点位置，触屏 / 无 hover 环境默认可见。下载行为与文件
  链接不变。
