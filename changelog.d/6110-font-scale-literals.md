## Changed

- **字面字号收口到字阶档位**（ISSUE #6110）：`src/components` 生产代码里 55 处
  `text-[<数字>px]` / 11 个不同值全部归一到既有档位（12.5→`xs`、15→`sm`（标题走
  `.u-title`）、13→`xs`、13.5→`sm`、11.5→`2xs`、9.5→`3xs`、8.5/7.5→`4xs`、17→`lg`、
  22→`xl`、28→`3xl`），浮层面板标题统一 `.u-title`。新增判据 P89（`check-ui-primitives.cjs`
  的硬闸）：生产代码与 `ui/` 里再出现字面字号即阻断（注释与 stories 不计）。
