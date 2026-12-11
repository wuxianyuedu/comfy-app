## Fixed

- **ship 合并态复算对「给门禁加新常量」的 PR 假红（#6511 暴露）**：`ship-merge-state.mjs` 的
  `materializeMergeSnapshot` 用基线树打底、只把各 gate 的 `reads`（账本）换成合并态版本。于是当一个 PR
  同时改了账本**和**账本所引用的门禁源码（新增 `R5_RECOMMENDED_LINES` / `R5_SHRINK_STEP` 这类顶层常量并入账）时，
  快照退化成「基线源码（没有该常量）+ 合并账本（有该条目）」，`check-gate-thresholds` 报「账里定位不到源码」、
  `check-ts-nocheck-ledger` 对新文件的台账同理 —— 是假红，任何加门禁常量的 PR 都会撞上。
  修法：叠加「基线 ↔ 合并树」的全部差异文件（不只 `reads`），判据据此看到的是真合并态；账本仍保留
  「取不到即无结论」的硬语义，差异文件在合并树里不存在则视为被删、从快照移除。
