## Changed

- 拆分剩余 4 个超 2000 行测试文件（`check-ui-primitives`、`no-platform-ci-config`、`ship` 的 `main()`、`use-model-test`），超 2000 行测试文件归零；新建拆分文件均 ≤ 500 行。
- `pnpm test:budget` 增加「用例体无断言」读数档：只列出 `file:line :: 用例名` 候选、恒退 0，候选由人逐条确认（对应单 7125）。
