## Changed

- **侧栏左上角的品牌位改成矩形，图换成应用图标本体**（#6346）：外框定高 48px、占满
  侧栏可用宽（`h-12 w-full`），图在框内 `object-contain`，换过宽扁的自定义图也不会
  把下面的导航项推走；折叠成图标轨时退到 32px 方块（与菜单项图标档同口径）。
  默认图从带 `COMFY` 字样的宽扁字标（`public/brand-logo.svg`，退役）换成
  `public/app-icon.png` —— 取自 `src-tauri/icons/icon.png` 的 128px 下采样，与任务栏 /
  托盘 / 安装包上那一枚同源；不能直接引用那棵树（它不进 web 产物）。
  「设置 → 外观 → 品牌图」的换图 / 恢复默认行为不变，只是「恢复默认」现在回应用图标。
- **判据**：`tests/app-icon-source-of-truth.test.ts` 钉住副本是正方形 RGBA、边长是壳
  图标的整数分之一；`SidebarBrand.test.tsx` 补矩形形状与折叠档两条。
