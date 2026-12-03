## Fixed

- **间距等价改写的硬闸此前没有自动执行者，存量已漂 6 处（ISSUE #5742）**：
  `scripts/tw4/tw4-spacing-canonical.mjs --check` 是一条硬闸，但它只登记在
  `scripts/gates/.gate-executor-ledger.json` 的 `onDemand` 里 —— `.githooks/pre-commit`
  与 CI 都不调它。于是「px 任意值 → spacing 倍数」这条纪律事实上无人守，`--check`
  在 `master` 上就是红的：`min-w-[220px]`（AppContextMenu）、`size-[10px]` ×3
  （BrowserStatusBar 与其用例）、`max-w-[1120px]` ×2（HistoryDetailModal）。
  这 6 处都是**逐像素等价**的改写（`min-w-55` / `size-2.5` / `max-w-280`），
  所以不是判据太严，是判据没人跑。
- **修法**：脚本增 `--staged`（只判暂存面里 `src/**` 的 `.ts` / `.tsx`；读不到清单退 2、
  没碰扫描面明说「跳过」，与 `gate-scan-read.cjs` 的 `--staged` 一族同语义），
  `.githooks/pre-commit` 的 D0 挂上 `--check --staged`（成本从「起引擎扫全库 6s」
  降到 1~2s），台账删掉那条与事实相反的 `onDemand` 登记，`--write` 落盘清零。
- **视觉零变化**：6 处改写逐像素等价，产物里的类名换名不换值。
