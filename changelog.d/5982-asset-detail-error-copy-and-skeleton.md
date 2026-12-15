## Fixed

- 资产详情弹窗的读取失败不再是「停在读取中…」（#5982 P0）：`use-asset-library` 新增 `detailError`（`detailQ.isError && !isFetching` 时用 `errorText` 给出原因）与 `retryDetail`（透传 `detailQ.refetch`），`AssetDetailModal` 接这两件按「错误 / 加载 / 内容」三态互斥渲染，错误条就地给「为什么 + 重试」出口（形状照 HistoryDetailModal），不再让网络失败或 404 冒充加载态。
- 资产详情的两枚复制按钮不再静默（#5982 P1-a）：`useCopyResult` 换成 `useCopyFeedback`，成功切「已复制」，失败在按钮下方补一行 `role="alert"` 的 `copyFailureText("参数 JSON" / "参考提示词")` —— 打包后的 http:// 环境剪贴板被拒时，用户看得到「请手动选中后复制」的替代出口。
- 「参数是否完整」只走一个口径（#5982 P1-b）：徽标、右侧表格 / 空文案、下方尾注、复制按钮显示都改看 `hasParams = paramRows.length > 0`（此前徽标看 `asset.params !== null`，`{}` 或只含空串的对象会被判「完整」，与右侧「没有保存生成参数」同时出现给出相反结论）；无参数时尾注换成「没有保存生成参数，无法 1:1 复现。」，同时隐藏「复制参数 JSON」。
- 资产详情的加载态是与真实内容同形的骨架（#5982 P2-a）：不再把整个两列布局换成一行居中「读取中…」；用 `ui/skeleton` 铺出左侧 `aspect-square` 方形预览占位 + 名称 / 副标占位 + 右侧参数表头与三行 KeyValue 占位，`DialogHeader` 的「正在读取资产…」保持不变。
- 资产详情的图标回到 16/20/24 档（#5982 P2-b）：两枚 `Copy` 与 `Check` 从 `size={13}` / `size-3.5`（14px）统一提到 `size-4`（16px），尾注行也从 `text-2xs` 调到 `text-xs` 以免行盒被图标抬高。
