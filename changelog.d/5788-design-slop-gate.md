## Added

- **新增视觉反模式硬闸 `scripts/gates/check-design-slop.cjs`**（挂 `.githooks/pre-commit` 的 D 组）：
  ① 渐变文字（`bg-clip-text` / `background-clip: text`）硬 0；
  ② Tailwind 默认调色板裸类（`bg-slate-800` / `from-yellow-500/20` …）按文件计数棘轮、
  只许降（`scripts/gates/.design-slop-baseline.json`，18 份文件 239 处，主体是模型品牌色 /
  ANSI / 节点类别色这类内容色）。`--update` 只会写小，想抬高即 exit 2。
- 起因：`check-theme-colors.cjs` 只扫字面色值，调色板工具类走另一条编译路径，
  **此前没有任何判据看得见**；渐变文字则是 AI 生成界面的头号 tell，趁存量 0 立判据。
- 口径与「为什么不整套引入 impeccable」见 `docs/standards/03` §3.16.1 / §3.16.4。
