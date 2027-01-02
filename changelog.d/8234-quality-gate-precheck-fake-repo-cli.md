## Fixed

- `tests/quality-gate-ps-precheck.test.ts` 的假检出补上 `scripts/lib/cli.mjs`：`diff-cli.mjs`
  在公共运行时迁移后多了一条 `import { scriptArgs } from "../lib/cli.mjs"`，假检出是手抄的文件
  清单、没有跟着长，于是子进程一加载就 `ERR_MODULE_NOT_FOUND` —— 「找不到模块」与「判出差异」
  在退出码上同形（都非 0），这条判据在干净主干上就被读成「依赖陈旧、去重装」。
