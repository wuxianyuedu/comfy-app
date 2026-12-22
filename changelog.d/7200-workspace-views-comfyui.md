## Fixed

- **`WORKSPACE_VIEWS` 白名单补上 `comfyui`**（`src/components/studio/hooks/use-workspace-tabs.ts`）：此前联合类型与导航注册表里都有它，唯独白名单漏了，于是 sessionStorage 存过 ComfyUI 页签时 `parseWorkspaceTabs` 按「有一项不合法」整份丢弃（全部常驻页回到只首页），`workspace:navigate` 发 `comfyui` 也被静默收敛。补上后该页签能正常存盘恢复。
- **同批加全集对账用例**（`use-workspace-tabs.test.ts`）：`WORKSPACE_VIEWS` 的集合 == `NAV_ITEMS` + `PROJECTS_ENTRY` 的 id 集合（双向核对、且白名单无重复项），新增视图只改注册表不改白名单即红；另加一条「存着 ComfyUI 页签的存储值能原样恢复」。补白名单前两条用例是红的、补完后是绿的。
