## Added

- **代码成片 · 线稿样式笔触与纸面质感**：合同 `render.lineStyle` 的 `taper` / `jitter` 真正进渲染——Sobel 档用曲率混宽与确定性噪声调制线量，`lineQuality=enhanced` 的 Freestyle 档用书法/曲率/沿描边渐变 + 去尖端与 Perlin 顶点抖动；新增可选 `paperGrain` / `paperMode`（`dots` 网点 / `watercolor` 水彩边缘）两档确定性纸面颗粒在编码一步叠加。不写 `lineStyle` 的旧合同描线与编码滤镜保持原样。
