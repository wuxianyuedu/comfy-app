## Fixed

- `scripts/ci/ci-dependency-update-pr.mjs` 的 `run()` 删掉 `shell:` 之后在 Windows 上
  起不动子进程（ISSUE #5535）：`pnpm` / `git` 命中的是 `.cmd` 批处理垫片，Node 直起
  批处理必然 `EINVAL`（规范 §2.1.1 的实测，与 Node 版本无关），于是那一格只在 Linux
  上看起来正常。修法是给 `resolveCommandInvocation` 加一枚 `mjsBinRoot`：先问
  `node_modules/.bin` 里那份垫片「指向哪儿」（与 `scripts/lib/package-bin-entry.mjs`
  的 `resolveBinEntryByName` 同一口径），拿到包真身的 JS 入口就用 `process.execPath`
  起，**恒 `shell: false`**；解析不到（`cargo` 那类原生可执行文件）照原样起这个名字，
  不退回 shell。同批删掉那段声称「Windows 上 `.CMD` 垫片也能被 Node 直起」的注释
  （它正长在一个后来者会照着改的位置上）。两侧实现由 `tests/bin-entry-parity.test.ts`
  对拍。
