## Fixed

- **项目主页单一 controller**：`ProjectWorkspace` 只调用一次 `useProjectHome(projectId)`，把同一份 controller 注入 `ProjectHomePage`，消除同项目双份 production 请求与双份 Agent Run 轮询；`useProjectHome` 支持显式 `projectId`，独立使用主页时仍可自行创建 controller。
