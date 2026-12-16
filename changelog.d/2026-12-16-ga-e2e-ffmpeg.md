## Fixed

- **GA 每日档全量 E2E 红在代码成片「快速预览」等视频**：three 首帧预览把逐帧 PNG 合成 mp4 要 ffmpeg，而 Ubuntu runner 镜像不带它、浏览器安装那一步也只取 headless shell（playwright 自带的 ffmpeg 下载物刻意不取）。缺件时渲染器抛「未检测到 ffmpeg」的 PRECONDITION_FAILED，工作台只显示提示、永远不出 `<video>`，用例等视频 150s 三次全红；本机装了 ffmpeg 测不出来。修法是在 `daily.yml` 与 `oneshot-e2e.yml` 的全量 E2E 之前各加一步装 ffmpeg（沿用既有的 apt 两步 + 有界超时重试口径），并把这条前置写成用例断言，缺一步当场红在配置层而不是等第二天每日档。E2E 判据本身一字未改。
