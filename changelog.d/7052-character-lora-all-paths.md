## Fixed

- **角色 LoRA 在所有生成入口按出场顺序下发（#7052）**：新增 `character-loras` 统一收集（按 `shot.characterIds` 顺序、同名去重、强度缺省 1 且保留 0）；界面手动生图（工坊单镜 / ShotStudio）、自主 run 逐镜生图与成片逐镜视频（含首帧合成）共用同一份 LoRA 列表；封装层支持 `loras` 多槽（`lora-name` / `lora-strength`、后续 `-2`…），工作流只提供一个槽时按序截断并回 warnings，不静默丢；口型模板通道不下发 LoRA 时也给可见 warning。
