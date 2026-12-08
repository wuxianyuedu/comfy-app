## Changed

- **侧栏左上角的品牌位改成矩形，图换成应用图标本体**（#6346）：以前那一格躺的是
  一张带 `COMFY` 字样的宽扁字标，与任务栏 / 托盘 / 安装包上的图标是两个东西，用户
  得猜「哪个才是这个应用」。现在外框定高 48px、占满侧栏可用宽（`h-12 w-full`），
  图在框内 `object-contain` + `max-h-full`（不靠 `h-full` 撑框）——换过宽扁的自定义图
  也不会把下面的导航项推走；折叠成图标轨时，按钮与图一起退到 32px 方块
  （`group-data-[collapsible=icon]:size-8!`，与菜单项图标档同口径）。
  默认图从 `public/brand-logo.svg`（退役）换成 `public/app-icon.png` —— 取自
  `src-tauri/icons/icon.png` 的 128px 下采样，与任务栏 / 托盘 / 安装包上那一枚同源；
  不能直接引用那棵树（它不进 web 产物）。「设置 → 外观 → 品牌图」的换图 / 恢复默认
  行为不变，只是「恢复默认」现在回应用图标。
- **判据**：`tests/app-icon-source-of-truth.test.ts` 钉住副本是正方形 RGBA、边长是壳
  图标的整数分之一；`SidebarBrand.test.tsx` 补矩形形状、`h-full` 缺席与折叠档三条。

重新生成 `public/app-icon.png`（换了壳图标就必须跑一次）：

```bash
python3 -c "from PIL import Image; \
  Image.open('src-tauri/icons/icon.png').convert('RGBA') \
    .resize((128,128), Image.LANCZOS).save('public/app-icon.png', optimize=True)"
```
