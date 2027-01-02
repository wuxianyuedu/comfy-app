## Fixed

- 19 章 §19.3 状态列按现役接线改正：patch coverage 由「读数档」改为硬闸（PR 档 `--strict 60`，接线在 `.github/workflows/pr-gate.yml`）；「仓库内容不留 tracker 号」改动面由「仅评审」改为硬闸（pre-commit D0 `--staged`）。§19.7 移出已确认的 patch coverage 行，并注明以 §19.3 为准。
- 19 章 §19.4 第 4 条去掉重复粘贴的一整段（同段原文出现两遍）。
- 主规范抬头不再写死某台机器的盘符路径：`适用仓库` 由旧盘符路径改为「仓库根，检出路径不写死盘符」。
- `docs/standards/README.md` 补收 `launch-and-build.md` 母章入口。
- `AGENTS.md` 规则条数口径改成实测值：由「874 条规则」改为「约 875 条规则（判决配置实测引用 876 个规则键，其中 1 个仅以 `off` 出现）」。
