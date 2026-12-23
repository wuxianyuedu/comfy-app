## Fixed

- MCP 生图/生视频不再走绕开应用任务系统的直投执行栈：`/api/mcp` 注入应用内媒体执行器，stdio/HTTP 入口经应用 HTTP 入口提交；超时不再调用 ComfyUI `/api/interrupt`，避免误伤应用正在跑的任务。生图走 `synthesizeFirstFrame` 创建真实任务并回写镜头产物，可在应用历史中查看与取消。
- MCP 生图支持参考图与角色一致性输入：工具可传 referenceImages/referenceRoles，应用侧执行器会按镜头与角色参考图（定妆照/三视图/表演参考）注入；ComfyUI 自定义图模板支持 `{{image}}`/`{{imageN}}` 与 `{{width}}`/`{{height}}` 占位。
