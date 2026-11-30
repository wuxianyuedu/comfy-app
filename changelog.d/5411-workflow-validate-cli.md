## Added

- **工作流 JSON 离线校验 CLI（ISSUE #5411）**：导入前在本地判「这份 RAW 能不能用」，不用等运行时暴露问题。`pnpm workflow:validate <file.json> [--json]` 输出结构化报告（错误/警告分级、节点数、连线数、模式、已落点参数），退出码 0 全过 / 1 有错误 / 2 用法错或读不到文件，可进 CI。
  - 判据只有一份：`scripts/lib/workflow-validate.mjs` 是纯函数、零依赖，CLI 只做读文件 / 打印 / 定退出码，不复制判定（§12.12 / §12.20）。覆盖 RAW 形状（API 格式拒收）、节点 id 重复、顶层与子图连线两端引用完整、defaultMode ∈ modes、paramMap 落点在 workflowIO 中存在；子图边界节点 inputNode/outputNode 的负 id 计入合法连接点。
  - 只做**离线可判**的事：不碰 DB、不联网、「缺哪些节点类」的 object_info 在线判据不塞进来，避免把离线工具长成网络工具。纯 RAW 原件与本仓 seed 固件两种形态都收。
  - `tests/workflow-validate-cli.test.ts`（19 条）钉住两层：判据纯函数（含真实固件逐份过、断链/重复 id/模式/落点各分支）与 CLI 出口（退出码、人读/JSON 输出）。
