## Changed

- 底部状态栏移除显存 / 显存·ComfyUI / 内存资源区，只保留地址、服务状态与 FPS。
- 右下角「执行总控」悬浮按钮显示 CPU 占用率，展开面板新增「系统资源」：CPU、显存、显存·ComfyUI、内存。
- `/api/comfy/stats` 新增 CPU 占用率：`os.cpus()` 相邻采样差分，跨平台；首拍无基线不伪造 0%，ComfyUI 离线时仍更新。
