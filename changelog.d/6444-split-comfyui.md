## Changed

- **拆文件第四十五刀：`server/workshop/comfyui.ts` 697 → 三份**。
  - `comfyui-settings.ts`（142 行）：**设置文件层** —— 常量、`ComfySettings` /
    `ComfyPromptResult` / `SettingsFileIo` 类型与形状判据、读写 memo、口型模板。
  - `comfyui-media.ts`（98 行）：**媒体与设置写回层** —— 会话输出目录、远程媒体读取上限、
    拉取到缓冲、设置持久化。
  - `comfyui.ts`（492 行）：**网络层与工作流/运行层** —— 基础地址解析、prompt / history /
    view / upload、工作流构建与运行、生图 / 视频提交，并按原路径转出设置层与媒体层的公开符号。

  依赖方向单一：设置层是叶子，媒体层依赖设置层，网络层与工作流层依赖设置层与媒体层，无环。

## Fixed

- **四条挂账归零**：`max-lines` 1 份、`typescript/no-unnecessary-condition` 3 处
  （`getComfyView` 的 `subfolder/type ?? ""` 两处死兜底、媒体读取里 `if (value)` 的恒真分支）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
`~/server/workshop/comfyui` 的导入面零改动（设置层与媒体层的公开符号都从入口转出）。
