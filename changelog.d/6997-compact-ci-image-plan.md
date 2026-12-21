## Changed

- 将 `scripts/ci/ci-image-plan.mjs` 实现收敛到 `max-lines` 上限内并移除全仓最后一份文件级
  `oxlint-disable max-lines`；保持「只 import `node:` 模块」的独立运行契约与命令语义不变。
