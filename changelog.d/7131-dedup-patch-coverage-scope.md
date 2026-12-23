## Fixed

- 这次去重抽共享改到的 13 份 `src/components/**` 文件登记进 `scripts/gates/coverage/include.mjs`（只进收集面、不立桶）：不在收集面里的文件 lcov 没有条目，PR 档 patch coverage 把「没进报告」读成「改动行全部未覆盖」——本 PR 实测 0.0% 判红，登记后同一跑 76.3%（≥ 60）。
- 评审 hook `workshop/hooks/use-review-run.ts` 的 `.then` 拒绝回调改名后不再落成 `{ error_ }` 属性（那会撞 `no-underscore-dangle`），改成 `{ ok: false, reason: error_ }`、调用点读 `outcome.reason`；参数名保持 `error_`（`unicorn/catch-error-name` 要的那个），行为不变。
