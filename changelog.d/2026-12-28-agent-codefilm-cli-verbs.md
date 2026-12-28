## Fixed

- `agent:codefilm` 补齐 `validate` / `generate` / `cancel` / `result` 四个动词，并统一失败出口：`--json` 时所有失败路径输出 `{ok:false,code,error}`，人读模式下启动失败不再误打印“已启动”
