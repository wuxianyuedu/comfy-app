## Fixed

- **故事面基线与磁盘对齐：`ui/` 可预览文件 119 → 120、有 story 的 104 → 105（不是本 PR 引入的）**：
  `origin/master @ af6ac62d0` 上 `tests/storybook-component-coverage.test.ts` 已是红的
  （`node scripts/gates/base-check.mjs "pnpm exec vitest run --no-file-parallelism tests/storybook-component-coverage.test.ts"`
  → `baseline-red（本检出 1，origin/master @ af6ac62d0 1）`），而这条用例在**固定结构用例**这一档里、
  与暂存改动无关也会跑 ⇒ 从它分出的每个 PR 都会被它拦住。基线是棘轮的起点、不是事实源，事实每次现算：
  实测 `uiSurfaces=120` / `covered=105`，基线停在 119 / 104 说明「有人加了组件却没同批抬基线」。
  这里只把基线的两个数抬到实测值（判据一条没松，棘轮仍只许升不许降）。
