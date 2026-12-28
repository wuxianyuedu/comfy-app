## Fixed

- 根布局挂载 Base UI 的 `CSPProvider` 并传入请求 `nonce`：UI 控件总览页（`/ui-kit`）的 3 个 Slider 在 SSR HTML 中输出水合前内联初始化脚本，此前没有 nonce、被 `script-src-elem` 的 nonce + `strict-dynamic` CSP 拦截，导致全量 E2E 的 `/ui-kit 渲染完整且浏览器控制台零报错` 失败（#7654）。
- 新增 SSR 回归用例锁住「`CSPProvider` 下 Slider 初始化脚本带 nonce、缺席时不带」，并在 CSP 形态契约测试里锁住根布局传参。
