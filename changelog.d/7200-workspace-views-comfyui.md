## Fixed

- **`WORKSPACE_VIEWS` 白名单补上 `comfyui`**（`src/components/studio/hooks/use-workspace-tabs.ts`）：此前联合类型与导航注册表里都有它，唯独白名单漏了，于是 sessionStorage 存过 ComfyUI 页签时 `parseWorkspaceTabs` 按「有一项不合法」整份丢弃（全部常驻页回到只首页），`workspace:navigate` 发 `comfyui` 也被静默收敛。补上后该页签能正常存盘恢复。
- **同批加全集对账用例**（`use-workspace-tabs.test.ts`）：`WORKSPACE_VIEWS` 的集合 == `NAV_ITEMS` + `PROJECTS_ENTRY` 的 id 集合（双向核对、且白名单无重复项），新增视图只改注册表不改白名单即红；另加一条「存着 ComfyUI 页签的存储值能原样恢复」。补白名单前这两条用例是红的、补完后是绿的。
- **该文件登记进 `coverage.include`**（`scripts/gates/coverage/include.mjs`）：PR 档 patch coverage 的分母是 `src/**` 全量，不在收集面里的文件 lcov 没有条目、改动行会被判「读数缺失 = 全部未覆盖」而红（与既有 `error-boundary.tsx` / `json-columns.ts` 同形处理）。只让它进面、**不设门槛桶**（规则仍在 `workspace-tabs.ts`，给薄接线设门槛等于替别人记账）。分母与收集面口径不一致这一系统性问题另立单（`fix(ci): PR 档 patch coverage 的分母含 coverage.include 之外的文件`）。
