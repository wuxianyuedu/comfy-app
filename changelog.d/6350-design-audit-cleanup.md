## Fixed

- 按 `pnpm design:audit` 候选清单清理评审项（#6350）：80 处 `primitive-override`（`ui/button` 去掉 `h-auto` / `p-0` 覆盖，改用 `size` 档；两处缩略图按钮改 `icon-lg`/`icon-xs` + 内层撑满）、2 处 `panel` 空态补 `description`、4 处文案按 PRODUCT.md 词表统一为「新建项目」。复算 `pnpm design:audit` 候选 0 处、文案候选 0 处；历史 / 队列 / 工坊 / 项目屏明暗真实运行截图已回帖 #6350。
