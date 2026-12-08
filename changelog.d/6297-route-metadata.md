## Added

- **`/settings` / `/workshop` / `/workspace` 补 server layout 的页面标题（#6297）**：三条路由的页面本体是 `"use client"`，不能导出 metadata，此前浏览器页签 / 书签标题都回落根默认「Comfy-APP」。新增三个 server `layout.tsx` 只导出 `metadata.title`（设置 / 工坊 / 工作台）并透传 children，品牌仍由根 `title.template` 统一补；`tests/app-metadata-and-csp-shape.test.ts` 增加三条断言。
