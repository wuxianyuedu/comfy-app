## Security

- **`cross-spawn` 再升一版（7.1.0 → 7.1.1，GHSA-w3gc-668g-rf8f，high，ISSUE #6173）**：
  该包在命令不是「纯程序名或路径」时仍可被构造出命令注入（受影响 `>=7.0.0 <7.1.1`）。
  #5564 那一轮把 override 定在 7.1.0，正好落在后一条 advisory 的受影响区间里 ——
  同 major 的 `overrides` 键（`cross-spawn@7`）随之抬到 7.1.1，manifest 与 lockfile 同批更新。
  本仓没有直接 import 该包，消费方（`eslint > execa`、`@modelcontextprotocol/sdk`）声明的
  `^7.0.x` 不需要动。
