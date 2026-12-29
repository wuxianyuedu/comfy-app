## Fixed

- **测试模型 · 输入方式与 JSON 文本按会话格保存（#7766）**：`ModelTestSession` 新增 `inputMode`（默认 `unified`）与 `jsonText`（默认空串）；原生 IO 输入方式从当前格派生并写回当前格，JSON 文本改为按格读写；切换模型 / 模式 / 查看或重跑记录不再串格，本地解析错误态随输入卡 key 重置。
- 回归：`use-model-test.test.ts`「输入方式与 JSON 文本按会话格各自保存，切格互不覆盖」。
