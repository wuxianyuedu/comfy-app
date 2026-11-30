# 页面级 a11y 审计指南

> 一句话：`pnpm a11y:pages` 在真浏览器 + 真 CSS 下，对关键页面与一个弹窗打开态跑
> `@axe-core/playwright`，只把 serious / critical 计入判据；违规与负债台账双向对账，
> 每一次跑的完整原始读数落 `log/e2e/a11y-pages-<时间戳>.json`。

## 它解决什么

`tests/a11y-axe-stories.test.ts` 在 jsdom 里逐故事跑 axe，覆盖的是组件裸渲染；
布局组合、动态挂载、弹窗打开态这类**只有真页面 + 真 CSS 才成立**的问题它覆盖不到。
这一档补的就是那半边：

- 页面：首页 `/`、模型库 `/models`、工坊 `/workshop`、设置 `/settings`；
- 弹窗打开态：首页上的全局命令面板（Ctrl/⌘+K 的 `CommandDialog`），这是真实用户
  会打开、且带 `role=dialog` 的浮层。

## 怎么跑

```bash
pnpm a11y:pages
```

它走 `scripts/e2e/e2e-run.mjs` 的完整前置（端口 / 浏览器 / schema），与全量 E2E 同一套
webServer。**PR 档不跑 E2E**（AGENTS 硬规则 7 / 规范 §11.3.1）——这一档的执行者是每日
全量档；改了 `e2e/a11y-pages.spec.ts` 或 `e2e/support/a11y-audit.ts` 时，合并前按
`pnpm e2e:which` 自跑本文件一次，把读数写进 PR 描述。

## 判据与台账

- 过滤：`A11Y_IMPACTS = ["critical", "serious"]`，起步只判这两档（ISSUE #5390）；
  moderate / minor 记进原始报告但不进判据，存量评估后再决定要不要纳入。
- 对账：`scripts/gates/a11y-pages-known.ts` 记 `(场景, 规则)` 对（**不记节点数**）。
  页面是异步渲染的（状态栏 `.value-tick`、队列、动态页签、悬浮提示），同一条规则这一跑
  命中 1 个节点、下一跑 3 个、再下一跑那一页还没挂载 —— 节点数是噪声，写进判据等于造一扇
  永远随机红的门。只有**新出现的 (场景, 规则)** 才红：要人读过当轮 log 原文再逐条粘贴。
  已登记规则没在这一跑命中只作读数提示（可能修好了，也可能异步没渲出来，人确认后再撤账），
  不参与退码。**没有 `--update`**：判据不许有「跑一下就绿」的出口。
- 报告：每次跑落 `log/e2e/a11y-pages-<时间戳>.json`，含每页每条违规的 help / impact /
  命中 target，供判红时定性「是组件缺陷，还是这一页渲出来的形态」。

报告落点目录名 `e2e/` 属于本机 `log/`（已 gitignore），按次命名不覆盖、可随时删。
纯函数（过滤 / 对账 / 报告落点）由 `tests/a11y-pages-audit.test.ts` 钉住，不依赖浏览器。
