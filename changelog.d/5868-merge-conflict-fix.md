## Fixed

- 模型适配器视图与主干合并后补齐拆分文件的遗漏：`AdapterMappingRows` / `AdapterEditorPanels` 补回 `isWorkshopInputType` / `adapterInputsFromContract` 的 import；`AdapterNav` 恢复「＋ 添加模式」按当前模型类别过滤（#5897 的判据在拆分时丢了一次）。
- 同一批收掉主干新增的 oxlint 报错：筛选 / 排序 / 固定值类型三处 `as` 断言改走类型守卫；固定值文本化不再对复合值走 `String()`（那会得到 `[object Object]`）。
