## Changed

- **pre-push 本地改为轻档，不在本机跑重档，重档放 CI（ISSUE #5576，硬规则 6 改判）**：`.githooks/pre-push` 设 `COMFY_PREMERGE_LIGHT=1`，`premerge-proof.mjs` 给 `premerge-check.mjs` 追加 `--light`，只跑本地形态档；hook 调用形态不变；跳过的重档由 `premerge-check` 逐组点名、不算「全套凭证」；重档仍在平台 PR 流水线与每日兜底；手动 `pnpm check:premerge --full` 仍可跑全套；`--full` 与 `--light` 互斥。回归守卫：`tests/premerge-push-trigger.test.ts` 钉住钩子的 `COMFY_PREMERGE_LIGHT=1`、`premerge-proof` 的 `--light` 追加与「跳过重档」读数，防止后续改动把重档悄悄放回本地。
