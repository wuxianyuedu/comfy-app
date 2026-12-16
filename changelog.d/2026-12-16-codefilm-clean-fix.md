## Fixed

- **代码成片 · 干净墨线档渲染崩溃**：线压感按样式档开关后，`fac` 只在启用分支里赋值，默认档渲染抛 `UnboundLocalError`（1080p 三镜片第一镜实测）。修复为分支前初始化 `fac`；补「去掉 lineStyle 的干净档」冒烟复现（本地 `SMOKE PASS`）。
