## Fixed

- Tauri `open_comfyui_window` 仅允许回环 http(s) 地址，并在窗口导航失败时返回错误，不再把失败误报为成功。
- Tauri 远程 capability 注册强制要求应用 URL 为回环来源；`withGlobalTauri` 关闭以减少全局 Tauri API 暴露面（远程旧回环 origin 在进程内残留风险已记录）。
