## Added

- **`workflow:validate --comfy-url` 缺失节点类加最接近匹配建议**（#6408）：当 ComfyUI
  `object_info` 中没有工作流引用的节点类时，`NODE_CLASS_MISSING` 仍按 error 失败，但会在
  `message` 与新增 `suggestions` 字段中返回最多 3 个已注册且相近的节点类；JSON 输出只做
  additive 扩展，不自动改名、不放宽存在性判据，无足够相近候选时不编造建议。
