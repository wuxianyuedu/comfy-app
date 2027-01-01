## Changed

- **渲染 / MSW / 测试 router 三份实现迁入 `tests/harness`**：`render-with-providers`、`trpc-msw`、`test-trpc` 的实现落到 `tests/harness/`，`tests/helpers/` 侧那三份只剩 `@deprecated` 转发层（与数据面的 `test-db` 同形），harness 成为名实相符的单入口。
- **补结构用例 `tests/harness/dependency-direction.test.ts`**：钉住 harness 不得 import 已迁走的那四份旧入口，且对 `tests/helpers/**` 的依赖只能落在登记在册的共享专项夹具（`trpc`、`git-sandbox-env`）上。
- 测试规范 §11.29 / 测试指南与 11 章、storybook 两份文档里指向旧路径的说明同批改到 `tests/harness`。
