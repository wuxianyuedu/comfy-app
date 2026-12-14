## Added

- **代码成片 · 工作台与设置（P4-C 第一批）**：新视图「代码成片」（侧栏创建组）——成片列表 / 新建（内置两镜模板）/ 标题 / 校验 / 保存 / 逐镜渲染与取消 / 采用此版 / 渲染历史 / 合同 JSON 编辑 / 程序化资产目录（配色、天穹、场景预设一键写进合同）/ 合成成片与播放；渲染进度走 `GET /api/codefilm/renders/[id]/stream`（EventSource 收口在 `codefilm-client` 的 `watchCodeFilmRender`）。设置页「创作后端」新增「代码成片（Blender）」子节（`blenderPath`，复用 `setting.save`）。视图注册按 `NavItems` / 页签白名单 / 懒加载 / 视图栈 / 截图视图表 / 侧栏默认行为六处同改。本次**未接**：Blender 载荷进安装包与 e2e（见 issue #6668 的未做清单）。
