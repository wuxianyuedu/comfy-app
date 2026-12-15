## Added

- **代码成片 · 硬切与转场混用（#6726）**：合成不再拒绝混合切点——同一条 filter 图里硬切边界用 `concat` filter、软切边界用 `xfade`（fade / fadeblack），不用临时片段；期望时长扣全部软转场。用例：3 镜（硬切 + 叠化）断言 concat 与 xfade 并存、probe 2.8s。
