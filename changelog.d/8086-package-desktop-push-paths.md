## Fixed

- **桌包 `push` 触发面补上依赖与 Next 构建配置**：`package-desktop.yml` 的
  `on.push.paths` 此前只列壳与装配链脚本，漏掉了会改变内嵌 standalone 载荷的输入 ——
  依赖升级或 `next.config.js` 改动合入 master 后不触发 Windows 桌包构建，最长要等
  次日 03:37 的定时档才有新包，这期间 master 上的桌包与源码不一致。现补进
  `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`next.config.js`
  （与 `scripts/ci/ci-deps-face.mjs` 的 `DEP_FILES` 同一份依赖面），以及 `pnpm build`
  收尾的三道判据脚本（`check-standalone-contents.cjs` / `check-bundle-budget.cjs` /
  `smoke-executor-host-standalone.mjs`）。`src/**` 仍刻意不收（前端由每日定时档刷新）。
- 文件头注释改写为「为什么会触发 / 为什么不触发」四类面 + 代价读数：
  `git log --since=2026-12-02 --until=2027-01-01` 的 1,247 笔合并里旧面命中 49 笔、新面
  117 笔（有触发的日子平均 2.3 → 4.3 笔，单日峰值 16 笔），同一把 `package` 并发锁
  `cancel-in-progress` 只留最新一跑；不往 `scripts/lib/**`、`scripts/ci/**` 这类目录通配符
  扩面（扩则 224 / 223 笔）。
- 判据 `tests/ci-ga-trigger-map.test.ts` 同步钉住新增的 paths 条目，并补一条反面断言
  （`src/**` 不许进 push 触发面）；规范 §7.7 那张触发面表补上四类面的取舍与读数。
