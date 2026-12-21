## Changed

- **PRODUCTION-GAPS 台账自身漂移一批收口**：① 把仍指向已删 `eslint.config.js` 的叙述与证据（E4 / E8 的叙述行、F3 / F10 的证据行）全部改到 oxlint 判决面（`oxlint.parity.config.mjs` + `scripts/lib/oxlint-parity-*.mjs`），`no-restricted-syntax` 那条判「selector 真的会响」的验法从「eslint 自带 `Linter`」改写成 oxlint 探针（`tests/helpers/oxlint-probe.ts`）；
  ② 逐条复算 38 条未勾项：已不符的勾掉或改写现值（A1 / B4 / C3 / F8 / F10 已收，B2 / B3 / B6 / C5 / E1 / F2 / F5 / F11 / F12 / P3 按现值重写，A9 / C1 / F3 / F7 等改写后保留）；仍成立的挂承接单（平台单号以链接形式写进条目 + 文末「未勾项承接单索引」，不写 `#号` —— 硬规则 34）；
  ③ 钉死项（`minimumReleaseAge` / `allowBuilds` / `next.config.js` 的 `experimental.useTypeScriptCli`）在条目里点明「动它前先读规范 §6 并给理由」；
  ④ 新增「灰度与计划中（需求侧）索引」一节：补收 FR-QE-02 执行器 host 档（灰度）等已知灰度项，只给一句 + 承接单，不复制功能目录清单；
  ⑤ `docs/README.md` §8.4 补「未勾项必须挂承接单」的口径：单是状态唯一出处、细节搬单里、核状态走既有只读读路径（`pnpm dev:next` / `pnpm ship --status`），不新写扫描器。
- **同批建单（承接单，全部带回读）**：P0 三张（Sentry 客户端 DSN / Sentry release+source map / 代码签名公证）、P1 十七张、P2 九张、P3 两张 —— 每条症状 / 当场读数 / 根因 / 期望 四段，读数均为本检出的实测。
