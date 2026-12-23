## Changed

- react-doctor 55 条有存量规则的挂账从死豁免补开为活判据：原挂账只写了 `files + rules: off` 的 override，漏了「规则本体开在 `src/**` 档」这一步，导致这 55 条从未启用（判决面 820 / 875）、挂账名单永远匹配不到诊断。现按预设 severity（48 warn + 7 error）把本体补开进 `scripts/lib/oxlint-react-doctor-ledger.mjs` 的 `reactDoctorLedgerRules`，与逐字路径挂账同住、`reactDoctorLedgerBody` 排好「本体先开、逐字路径 `off` 后豁免」的顺序；主干两周新增的 92 个「规则 × 文件」命中补进 `-p3` 分份（25 条规则），全量 `pnpm lint` 仍 0 错 0 警。新增确定性用例 `tests/oxlint-react-doctor-ledger.test.ts` 钉死「挂账每条在判决面至少有一处非 off」，范式同 35 条非插件面的存量用例；台账 §4.4 同步补正。
