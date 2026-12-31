## Changed

- 两份指南（`docs/guides/TESTING.md` / `docs/guides/DEV-QUERIES.md`）按现行门禁与测试分层重写过期段落：
  lint 判决统一指向 oxlint（`pnpm lint`）、本地增量入口指向 `pnpm verify:changed`、DOM 档默认
  happy-dom（jsdom 只是逐文件例外）、提交钩子默认档改为 D0 形态前置档、像素基线已撤那一句与
  「统一走 Playwright 基线」的冲突表述删掉、文件数 / 过测数快照与「最后校准 / 最后实测」日期读数一并删除。
- `.githooks/pre-commit` 里「`check-doc-references.cjs` 已挪到平台侧」的注释与 D0 的实际执行相反，改成
  与执行面同向（D0 跑、平台 `master-gate.yml` 作第二层）。
