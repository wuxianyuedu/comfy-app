## Fixed

- **CI：`size-presets.ts` 不再撞 R5 硬闸（#6495）**：`#6474` 的 FLOAT 百万像素修复给 `megapixelsForSize` 加了 12 行，把这一份从 896 行推到 908 行，超了 R5 的 900 行硬闸（无基线、无 `--update`）。清晰度档目录那一面（`SIZE_CLARITY_PRESETS` / `RESOLUTION_TIERS` / `MEGAPIXEL_TIERS` / 标签 ⇄ 数值往返）拆到 `src/lib/media/size-presets-clarity.ts`，`size-presets.ts` 原样 re-export 全部出口，调用点一处未改。判据与口径一个字没动。
