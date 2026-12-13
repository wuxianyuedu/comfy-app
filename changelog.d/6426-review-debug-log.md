## Changed

- **`review.test.ts` 里那条调试打印删掉了（ISSUE #6426）**：跑该用例文件时不再往 vitest 输出里多打一行 `DEBUG row: <id>` —— 它不参与任何断言（赢家断言紧随其后自证），只把 `row` 这个中间态漏进日志。
