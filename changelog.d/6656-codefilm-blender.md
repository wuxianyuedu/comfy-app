## Added

- **代码成片 · Blender 生产后端（P4-A）**：制片合同扩展 v2（`render` / `sets` / `props` / `shots[].cameraSpec` / `shots[].actions`，全部带默认值、旧合同零变化）+ 内置词汇表（程序化动作 / 配色 / 天穹 / 场景预设，合同只引用 id）+ 合同→`BlenderJob` 纯映射 + 仓库固定载荷 `scripts/renderer/blender/**`（Python 引擎 + 唯一驱动）+ `render-blender` 执行器（`blender --version` 探版本、headless 渲帧、超时整树回收、帧数核对、ffmpeg 合成、产物落 `generated/films/`）+ 设置项「Blender 可执行文件」（默认 `COMFYAPP_BLENDER`）。不执行用户代码：合同是 Zod `.strict()` 校验的声明式数据，渲染器固定。本次**未接界面与安装包分发**（新 tRPC 口需真实消费者、载荷进包要同改三处白名单，与 P4-C 工作台同批）。
