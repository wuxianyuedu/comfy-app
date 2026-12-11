## Changed

- **灰字用档第六批（按目录）：`src/app/(main)/settings/components` 128 处清零（ISSUE #6565，续 #6459 / #6537 / #6541 / #6549 / #6555）**。口径一字不改：承载整句说明的阅读位提亮到 `text-ink-soft`（≥6:1），其余辅助位收成规范名 `text-ink-muted`（与 `text-muted-foreground` 逐字同值 ⇒ 渲染零变化）。
  - **正文提亮 54 处**：设置项旁的整句解释（备份/恢复两步说明、退出行为的四种组合、ComfyUI 目录与端口说明、日志分类与行头元信息、页签切走保留）、空态引导（「还没有备份…」「没有匹配的节点类」）、按所选档位变化的 `CPU_LIMIT_HINTS` 与字段级 hint。
  - **辅助换名 74 处**：计数与时间戳（`N 类 · 播种版本…`、`已启用 3/5`）、状态播报（「正在读取…」「检测 Ollama 服务…」「正在下载更新…」）、按钮与胶囊标签、`data-unchecked:` 分支配色、`placeholder:` 占位、截断的元信息行。
  - **`/70` `/60` `/40` 的弱提示保持辅助**（`docs/DESIGN.md §Typography` 推论 2：那类透明度是在辅助档上再削一档，不该当正文提亮），只换名不动亮度 —— 典型如 `SettingsPrimitives` 的图片预览失败提示（`/70`）与 `UsageTestDialog` 的禁用上传按钮（`/40`）。
  - **2xs/3xs 的说明句按内容判、不按字号一刀切**：颜色档与字号档正交（既有 `text-ink-soft` 与这两档共现 78 处），所以「给用户读的整句」提亮（如 `ProviderDetail` 的预置供应商说明、`UsageTestDialog` 的字段引导与空态），计数/状态仍留辅助。
  - `src` 全仓 `text-muted-foreground`：**228 → 100**；该目录归零（余量从 128 处降到 0）。
- 审计报告 `docs/audits/2026-12-11-text-tier-audit.md` §2.1 换成**按最深一层目录**的地图（并写明「上一版的 `src/app/(main)` 128 处其实 100% 落在 `settings/components`，粗桶会读错优先级」）：余 `components/ui` 52 / `CustomNodesSettings` 29 / `research` 9 / `assets` 4 / 错误页 3 / `logs` 2 / `data-location` 1。
- 判据未新立：四档下限仍由 `tests/text-tier-contrast.test.ts` 守着（12 条全绿）；`src/components/ui` 那 52 处**不在本单**，它是共享原语，改默认灰档会一次改到全 App 所有屏的渲染 —— 属设计契约决定，需先出 `design:audit:render` 读数再单独一批。
