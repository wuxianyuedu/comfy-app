## Added

- 工坊 MCP 视觉面：新增 `workshop_get_image`（按 `sessionId + shotId` / `sessionId + characterId` / `url` 读取产物图，返回 MCP `image` 内容块，默认最长边降采样到 1024），`workshop_generate_image` 新增 `returnImage` 单镜同步取图选项（回 image 块 + 文本 JSON）；MCP instructions 补「生图后先取图看一眼」推荐流程。

## Changed

- 图片引用形状统一：ComfyUI 通道产物落盘到应用产物根 `generated/workshop-outputs/` 并返回 `/api/generated/...` 地址（不再拼 Windows 上非法的 `file://G:\...`）；首帧/定妆照改回可取回的产物地址，ComfyUI input 文件名单独经 `inputImageName` 提供给后续工作流；媒体源解析支持产物根内 `file://`（根外拒绝），ComfyUI 参考图拉取支持应用产物地址。工坊 MCP 工具数 37 → 38，产品文档与工具表同步。
