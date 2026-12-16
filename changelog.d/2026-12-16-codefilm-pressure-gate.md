## Changed

- **代码成片 · 线压感按样式档开关**（成本闸门）：1080p 实测带线压感约 2.37 s/帧（干净档 1.71，+38%），超 15% 预算 ⇒ 默认干净档关闭；仅漫画档（width≥3）与速写档（opacity<1）启用。`setup_post` 增 `line_pressure` 参数，driver 按 `BlenderJob.outline` 判定。
