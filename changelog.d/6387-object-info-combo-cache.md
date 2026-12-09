## Fixed

- **工坊/模型测试执行本地工作流报「工作流校验未通过：节点 N 的「aspect_ratio」输入 valid options …」的间歇性必错载荷（#6387）**：两条根因叠加。① `raw.ts` 按类拉取把 `/api/object_info/{class}` 的 `{类名: 定义}` **信封**整个当类定义缓存（本机实测复核），下游 `oi[classType].input` 永远取不到，按类路径的 COMBO 候选静默解析失败 —— 已解开信封再入缓存，`object-info-classes.test.ts` 的桩同步改成真实信封形态（裸定义桩正是放过这一缺陷的口子）。② 候选缺失时 `aspectLabelForDims` 回落标准短标签（"16:9"），必不在端口候选表（"16:9 (Widescreen)"）里，ComfyUI 停机窗口期必然走到这条回落 —— 现在显式 COMBO 的 `size-aspect` 口拿不到候选时**不再派短标签**，封装层如实报 `blocked`，`generation-client.buildLibraryWorkflowInput` 与 `workflow-run.server.buildWorkflowRunParams` 两个入队收口直接抛错拦下（文案对齐现有校验格式），自由文本口旧连线不误伤。

## Added

- **object_info 的两层磁盘缓存，COMBO 候选离线可得、全员开箱即得（#6387）**：新增 `src/lib/comfyui/object-info-disk-cache.ts` —— 编译期基线 `src/lib/comfyui/object-info-baseline.json`（入库跟代码走，已播种内置工作流涉及的 15 个节点类）+ 本机快照 `data/object-info-cache.json`（在线时随每次成功拉取 write-behind 刷新，不入库），读取时本机条目按新鲜度盖过基线；`workflow-detail-combo.ts` 的 `ensureObjectInfo` 在线成功即刷新、失败回落缓存。基线更新走 `tools/scripts/object-info-baseline-sync.mjs`（把本机快照合并进基线再提交）。
