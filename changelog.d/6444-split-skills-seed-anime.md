## Changed

- **拆文件第三十七刀：三份内置画风种子各 729 → 三份**（`skills-seed-anime-manga` /
  `-studio` / `-world`）。
  - 每份 36 条按**原顺序**分成两段（各 18 条）住 `-1` / `-2` 两份（各约 370 行），
    主文件只做拼接：`export const skillsSeedAnimeX = [...Part1, ...Part2]`。
  - 数组顺序、`sortOrder`、导出名与形状一字未动 —— `skills-seed.ts` 的汇总与
    `ensureBuiltIns` 的按 slug 补缺都不受影响。

  这三份是纯数据文件，「按职责切」在这里就是「按原有顺序对半切」：没有第二个可切轴，
  而单文件 729 行已经读不动。

## Fixed

- **三条挂账归零**：`max-lines` × 3。

## 顺带

- `scripts/gates/file-structure-rules.cjs` 的 `DOMAIN_EXEMPT` 补登记六份新文件（R13 要求
  `src/lib` 根目录模块必须归子域，这三份种子本来就在豁免名单里，拆件同批补齐）。
