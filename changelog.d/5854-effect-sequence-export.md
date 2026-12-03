## Added

- 特效库新增「导出 PNG 序列」：把精灵图按帧切片，打包为含 `frames/frame-0001.png` … 与 `metadata.json` 的 ZIP。
- 新增「下载 JSON」：输出帧数、列行、FPS、循环、总时长与每帧文件名 / 持续时间。
- 浏览器下载基元新增 `downloadBlob`，文本下载复用同一出口；跨域或损坏图片导出失败时显示明确错误。
