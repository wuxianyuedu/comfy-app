## Changed

- `tests/ship.test.ts` **第三批分片**：`ship-claim`（1343 行，含两个嵌套 describe）与 `reapCheckoutInstances` 搬进 `tests/ship/` 下 8 份（`ship-claim-1..7` + `reap-checkout-instances`，最大 430 行）。用例体逐行搬移、不重排。
- `ship-claim` 的 describe 内 helper（假平台 `issueIo` / 临时根 `scratch` / `slug` / `handle` / `opts`）抽到 `tests/helpers/ship-claim-fixtures.ts`。
- **嵌套 describe 必须按缩进深度整体切**：按「到第一个两空格 `});`」切会把嵌套块截断，实测丢 15 条用例（541 只跑到 526）。改为按单元（顶层 `it` 与可嵌套 `describe`）累计缩进深度后装箱。
- 主文件 9404 → 7984 行（只减不增）。用例数守恒：541 = 242（`tests/ship/` 16 份）+ 299（主文件）。
