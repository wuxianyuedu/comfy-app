## Fixed

- **测试模型/工作流尺寸：FLOAT 百万像素口不再把小像素量塌成 0 丢弃（#6474）**：`megapixelsForSize` 按端口 `defaultValue` 判小数位取整，但百万像素是 FLOAT 连续量、Flux 等工作流的默认值是 `1.0`（JS 里 `Number.isInteger(1.0)===true`），于是用户选的 0.1M 被 `Math.round` 塌成 0、判 `null`、连了线的口也不下发（请求详情 `workflowInputs` 里根本没有 `megapixels`）。改为取整塌 0 时补小数位到能表达非零值（上限 3 位）。实测：设 0.1M 后 `workflowInputs` 出现 `megapixels: 0.1`。落点 `src/lib/media/size-presets.ts`。
