## Added

- **渲染态设计审计补两个可选媒体档（ISSUE #6168）**：
  - `pnpm design:audit:render --forced-colors`：在 `forced-colors: active` 下额外跑一遍，
    读「图标 / 文字与有效底色同色（不可辨）」与「纯色块无边框无文字」的处数。
    同色不可辨的图标 / 文字逐处给 P0 候选（`文件路径` + 前景 / 底色原文）；
    纯色块只计读数（逐块提单会变成噪音）。
  - `pnpm design:audit:render --reduced-motion`：在 `prefers-reduced-motion: reduce` 下
    额外跑一遍，读「此刻仍在跑的 animation / transition」与「声明了非零时长的元素」。
    仍在跑的逐处给 P2 候选；非零时长声明只计读数（静态动效契约在运行时的那一半）。
  - 两档都只出候选与读数，**不改变缺省的两个主题态**；缺省不跑。每个媒体档单独开一个
    Playwright context（`forcedColors: "active"` / `reducedMotion: "reduce"`），
    截图与读数按状态命名，互不覆盖。
  - 分层：页内探针 `scripts/devtools/screen-render-media-probes.mjs`（自包含）、
    编排 `screen-render-media.mjs`、派生 `screen-render-derive.mjs` 的两个 `derive*`；
    axe 取数同时从主入口搬到 `screen-render-axe.mjs`（主入口回到 900 行硬闸之内）。
  - 用例：`tests/screen-render.test.ts` 补参数解析 / 两个派生函数 / 报告读数；
    `tests/screen-render-page.test.ts` 补两个页内探针的 DOM 读数。
