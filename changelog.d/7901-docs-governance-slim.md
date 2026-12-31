## Changed

- 文档治理工具链收敛：删除 TypeDoc / `docs/api` 链（`docs`、`docs:check` 两个命令、生成与自检脚本、`typedoc.json`、每日档那一格与 typedoc 依赖），需要 API 说明时直接查源码与 JSDoc。
- `pnpm doc:check` 回到 pre-commit 的 D0 形态前置档（秒级、纯文本、零网络），GA `master-gate.yml` 每笔 master push 仍跑同一份作第二层。
- 命令面收敛：删掉 `doc:gen`（串联 check+render 的第三个入口），只留 `doc:check` / `doc:render` / `doc:toc` / `doc:stale-scan`。
- 占位符收敛：壳 exe 名、启动页名、shadcn registry 目录改为直接写真实值或说明，只对版本号 / 端口这类高风险事实保留机器校验。
