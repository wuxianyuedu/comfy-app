## Fixed

- **API 文档自检的两条 typedoc warning 清零（#6542，GA 每日档「API 文档生成与自检」连续红）**：
  这一档只在 `daily.yml` 跑（PR 档不跑），所以漂移能一路进主干、第二天才被每日档抓出——
  该单从 12-11 挂到 12-13、两次跑红都是同一步。
  - `src/lib/media/size-presets-clarity.ts`：注释里的 `{@link SIZE_RATIO_PRESETS}` 指向**父模块**
    的符号，子模块看不见 ⇒ `Failed to resolve link`。这条是我 #6495 拆文件时把符号连同注释搬过去
    留下的。改成无链接的同形表述（写清「与 `size-presets.ts` 的 `SIZE_RATIO_PRESETS` 同一形态」）——
    **不为了让链接解析而反向 import 父模块**：那会造出模块环，只为注释取一条链接不值。
  - `src/lib/comfyui/reaper-core.ts`：导出常量 `reaperState` 的类型 `ReaperGlobal` 没导出 ⇒
    typedoc 报「引用了但没收进文档」。把该类型导出（它本就是这一格的公开契约面）。
    修完本地 `node scripts/gates/check-docs-api.cjs` 由 `[红] 0 errors / 2 warnings` 变 `[ok] 已生成并自检
    通过：4405 份产物（625 个模块页）`。
