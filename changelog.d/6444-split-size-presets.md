## Changed

- **拆文件第十二刀：`media/size-presets.ts` 821 → 两份 + barrel**。
  - `size-presets-core.ts`（394 行）：场景 / 比例档 / 分辨率表的类型与默认值、
    「比例 · 像素 · 倍数」纯换算、预设表的校验 / 合并 / 默认值解析。
  - `size-presets-spec.ts`（436 行）：`SizeSpec` 的规范化、派生与边界翻译。
  - `size-presets.ts`（37 行）：`export *` barrel + 已有的 `size-presets-clarity` 转出。

## Fixed

- `no-shadow` **2 处归零**、`no-unnecessary-condition` **2 处归零**（两处
  `table[scene]?.[…]` 保留守卫 + 理由：表可由用户编辑，缺场景键是运行期事实）。
- `max-lines` 1 条随拆分消失。
