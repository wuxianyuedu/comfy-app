## Added

- 模式契约新增可选字段 `sizeSource`（尺寸来源声明）：该模式的生成尺寸取某张输入图的实际像素、不接收外部尺寸值（`first-frame` / `last-frame` / `reference-image`，与 `paramMap.sizeSource` 同一份词表）。契约编辑器给出「尺寸来源」选择器（候选项只列本契约里实际存在的图片口），表单预览与契约派生条目随之带出该声明；契约里移除来源口时同步清掉声明，不留悬空引用。
- 新增统一解析入口 `resolveSizeSource`（工作流级 `paramMap.sizeSource` 覆盖 > 模式契约默认 > 不声明）。封装状态派生（`EncapsulationStatus.sizeSource`）、载荷组装（`buildEncapsulatedInputs`）、测试模型尺寸区、编辑对外参数尺寸卡、远端适配器默认映射全部改为读它，不再各处判 `=== "reference-image"`。
- 编辑对外参数尺寸卡：开关措辞与写入值随可用图片口走（首帧图生视频显示「使用首帧图尺寸」并写 `from: "first-frame"`，图生图仍是「使用首张参考图尺寸」）；测试模型尺寸区按来源口取真实图片（首帧 / 尾帧 / 首张参考图），只读显示「W × H（取自首帧图）」/「上传首帧图后自动显示生成尺寸」。
- 契约声明 `sizeSource` 时，`adapterInputsFromContract` / `expandContractInputs` 不再为 `size` 产出默认映射行，适配器页也不把它报成「未映射」。
- `paramMap.sizeSource` 的值域从 `reference-image` 放宽到同一份 `SizeSource` 词表（旧数据原样可读）。
