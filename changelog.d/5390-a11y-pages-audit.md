## Added

- **页面级 a11y 审计**（ISSUE #5390）：新增 `pnpm a11y:pages`，用 `@axe-core/playwright`
  在真浏览器 + 真 CSS 下对首页 / 模型库 / 工坊 / 设置与一个弹窗打开态（命令面板）跑 axe。
  只把 serious / critical 计入判据，与负债台账 `scripts/gates/a11y-pages-known.ts` 按
  `(场景, 规则)` 对账（节点数是异步渲染噪声、不进判据；无 `--update`，新出现的对才红），
  每次跑的原始读数落 `log/e2e/a11y-pages-<时间戳>.json`。
  执行者是每日全量 E2E 档（PR 档不跑 E2E）；纯函数判据在 `tests/a11y-pages-audit.test.ts`，
  用法见 `docs/guides/a11y-pages.md`。
