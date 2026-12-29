## Fixed

- **LLM 回包 JSON 抽取改为字符串感知的括号深度扫描**：多段 JSON、尾随散文不再整次失败；
  数组抽取按段合并，对象取第一段并在结果里给出分段提示。
- **截断回包给出可行动错误**：未闭合的 JSON 识别为「回包在 N 字符处被截断，请提高 maxTokens
  或缩短输入」，不再笼统报「不是合法 JSON」。
- **提取失败保留原始回包**：失败时把原始回包写入工坊提取日志（generation-log），错误与 MCP
  错误信封给出日志指针 `extractionLog`。
- **结构化输出优先开启 JSON 模式**：工坊本地 Ollama 同时带 `response_format` 与 `format: json`，
  远端模型带 `response_format`；界面提取链路透传 `responseFormatJson`。
