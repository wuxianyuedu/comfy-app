## Fixed

- 工作流库 IO 预览读取工作流自身配置的 seed 控件后行为模式（fixed/increment/decrement/random）；当存档未显式配置时从工作流 raw 配置回填，ComfyUI 的 `randomize` 归一为 `random`，已显式配置的存档值不被覆盖。
