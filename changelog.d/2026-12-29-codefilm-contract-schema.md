## Fixed

- MCP `codefilm_validate_contract` / `codefilm_preview_shots` / `codefilm_start_render` 的 `contract` 入参暴露真实制片合同 schema（不再是空壳）；补齐 `set_meta.title/type/tone/logline`、`submit_video.negative/frames/fps`、`preview_shots.fps` 描述，并将 `multiple` 对齐为 8/16/32/64 枚举。
