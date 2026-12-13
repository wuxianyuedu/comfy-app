## Added

- **应用内可查看 object_info 缓存（#6427）**：设置页「诊断」组新增「object_info 缓存」分区，只读展示编译期基线 / 本机快照 / 运行时内存三层缓存的类数、播种的 ComfyUI 版本与刷新时间；类清单按类名与 python 模块搜索，每行标出生效来源（编译基线 / 本机快照）、候选字段数与最近确认时间；点开某类才按类读取完整 def 用 JSON 查看器展开，首屏不下发全量 object_info（实测 ~4.7 MB）。数据出口是 `object-info-disk-cache.ts` / `raw.ts` 的只读 accessor 与 `setting` router 的两个只读 procedure，视图与 IO 按规范 17 分层。

## Changed

- **基线结构收窄 + 同步脚本冲突提示（#6427）**：`object-info-baseline.json` 只保留消费方真正读取的 def 字段（input / input_order / python_module / name），从 46 KB 降到 36 KB，并写入播种时的 `comfyui_version` 与生成时间 meta，便于升级后判断候选是否过期；`tools/scripts/object-info-baseline-sync.mjs` 合并本机快照时对同名类候选的实质变化给出冲突提示（不同机器装不同自定义节点包会互相覆盖），不再静默用 `at` 盖过。
