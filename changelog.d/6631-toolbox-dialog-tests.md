## Fixed

- **工具台两条用例跟上「真弹窗」那一改（#6631）**：#6536（`6b4ab06ba`，`no-alert` 换 `<dialog>` 真弹窗）
  改了 `tools/toolbox/public/app.js` 却没同步 `tests/toolbox-page.test.ts`，在主干留下 **2 条基线红**：
  确认从 `window.confirm` 变成页内 `<dialog id="confirm">`（`#confirm-body` / `#confirm-ok`），
  而用例还在桩 `window.confirm` ⇒ 桩永不被调用（`message` 恒空），且建议命令那一跑卡在待确认上
  **根本没启动**，等 `#output` 出现「建议执行完成」只会超时。因为「受影响用例」的依赖边没把
  `tools/toolbox/public/app.js` 连到这条用例（用例是 `readFileSync` + `pathToFileURL` 动态加载，
  不是静态 `import`），#6536 自己那一跑没扫到它 ⇒ 红漏到主干，此后**任何改 `package.json` 的 PR**
  都会被这两条拦住（现网：PR #6432 的 `test-gates/受影响用例`，GA run 49064514699）。
- 用例改驱动真实交互，产品文件一字未动：读 `#confirm-body` 的正文、用
  `dialog.returnValue = "ok" | "cancel"` + 派发 `close` 来回答（`confirmAction()` 认的就是这两件事；
  happy-dom 对 `<form method="dialog">` 的提交回写不作保证，不拿它赌）。第二跑改等**只有那一跑才会带来**
  的夹具输出行，不再等 `#verdict` 的「完成（退出码 0」—— 第一跑就已把它写上，那条断言会立刻为真、
  什么都没证明；顺带删掉用例里那条已失效的 `window.confirm = () => true` 桩。
- 取消那一支现在还被真正钉住：回答 `cancel` 后断言 `/api/run` **一次都没发**（默认保守，只有
  `returnValue === "ok"` 算确认）。`tests/toolbox-page.test.ts` 7 条全绿。
