## Fixed

- **MCP `workshop_generate_image(channel: "comfyui")` 的 seed 缺省改为随机，回包带实际 seed，
  显式传入可复现**：此前 `buildTxt2ImgWorkflow` 把缺省 seed 写死为 `0`，同提示词重出必得
  同一张图；现在缺省走 `randomSeed()`，显式传 `seed` 原样落进 KSampler 与自定义模板，并在
  直投编排 / 应用媒体执行器的回包里返回实际 `seed`。
- **内置默认图改为动漫向 SDXL 预设**（`animagineXL40_v4.safetensors`、28 步、cfg 5.5、
  `euler_ancestral` / `normal`、动漫默认负面词），checkpoint / steps / cfg / samplerName /
  scheduler 可通过 `workshop_set_comfy_workflow` 或 `data/workshop-comfy-settings.json`
  覆盖；默认底模在 ComfyUI 中不存在时报错给出可行动指引（模型库 / `search_models` /
  `workshop_set_comfy_workflow`）。
- **自定义 `imageWorkflow` 模板新增占位符**：`{{seed}}`、`{{steps}}`、`{{cfg}}`、
  `{{checkpoint}}`、`{{samplerName}}`、`{{scheduler}}`（`{{width}}` / `{{height}}` 原有），
  整格数字占位保留 number 类型；模板未写占位符时不动对应节点。
