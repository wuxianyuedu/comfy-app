/**
 * 条目表 —— 「这一格里到底跑哪些判据」的唯一出处。
 *
 * ## 这张表**只能**收这一格真会跑的条目（2026-10-22 订正）
 *
 * 原来的表里写着 9 条，而这一格**只跑其中 3 条** —— 2026-10-20（`0c6c8897`）把
 * `生成态文档与源同步` / `API 文档生成与自检` / `文档引用与权威源一致` / `覆盖率上报`
 * 在 `.cnb.yml` 里的原文注释掉了（理由是「收进聚合档」），而**这一格读的是钩子注册表**
 * ——那几条在 2026-10-16（`8d0d0b23`）就已经从钩子里撤走 ⇒ 两次搬动方向相反、在中间
 * 对穿 ⇒ 从 2026-10-20 起那 4 条**一个执行者都没有**，而表上写着它们在。
 *
 * 代价是实打实的：`docs/api/**` 在无人看管下漂了 32 份（本地
 * `node scripts/gates/check-docs-api.cjs --check` 现在退 1，墙钟 491.2s）。
 *
 * ⇒ **表里每一条都必须能被这一格真跑**，而「能不能真跑」只有一件事能回答：
 * **它的 `argv` 逐字出现在钩子的 `run` 步骤行里**。`heavyGateRegistryProblems()`
 * 判的就是这件事，且**这一格在跑之前先自证**（对不上 ⇒ 判红、什么都不跑）。
 * 表与执行面互核而执行面缺席的那次（2026-10-20）就是这么溜过去的 ——
 * 登记表之间互核全绿，缺的是「表 ⇄ 执行面」这一对。
 *
 * ⚠️ 改这张表 = 改钩子（条目必须与钩子那一步逐字一致），**或者**改执行者（把它挪到
 * 自己的 stage 那一格，见 `.cnb.yml` 的「文档面与上报这几格」那段）。
 *
 * ## 每条 `argv` 的形态
 *
 * 都是**仓库相对**的入口 + 参数（`node` 与 `node_modules/.bin/*` 两种形态都原样保留：
 * 本地 node 起 `.bin` 下的垫片在 Windows 上起不来，那是 `ci-cp936-exit.mjs` 文件头
 * 记着的老坑，这里不重蹈），且与 `.githooks/pre-commit` 里那一步**逐字相同** ——
 * 含 `--staged`（跑的时候由 `fullTreeArgv()` 剥掉：平台侧没有暂存区，留着它判的是
 * 「空提交」= 一条**恒绿**的判据）。
 *
 * @typedef {{name: string, argv: readonly string[], why: string}} HeavyGate
 * @type {ReadonlyArray<HeavyGate>}
 */
export const HEAVY_GATES = [
  {
    name: "地基层零消费导出(硬闸)",
    argv: ["node", "scripts/gates/check-dead-exports.cjs", "--staged"],
    why: "判地基层的零消费导出；面是 src/** + scripts/**，属于全仓不变量。",
  },
  {
    name: "格式化提交与行为改动分离",
    argv: ["node", "scripts/gates/check-reformat-only.cjs", "--staged"],
    why: "判「这次改动里有多少个文件只是被 prettier 重排过」；判据本体逐文件跑 prettier，面上有源文件才动手。",
  },
  {
    name: "CP936 字形登记（没字形的字符不许悄悄变问号）",
    argv: ["node", "scripts/gates/check-cp936-glyphs.cjs"],
    why: "判「会进 CI 日志的面里，没有 CP936 字形的字符是不是都登记了替代写法」；那一跳会把没字形的字符写成问号，于是连「这一条过了」都会变成问号（规范 §13.5.3.5 的日志乱码那一族）。",
  },
  {
    /* 名称与 argv 必须与 `.githooks/pre-commit` 里那一步**逐字一致** ——
     * `heavyGateRegistryProblems()` 在开跑前就核这件事（对不上 ⇒ 判红、一条都不跑）。 */
    name: "脚本档类型检查(tsc 的 .mjs 全量面)",
    argv: ["node", "scripts/gates/check-scripts-typecheck.cjs"],
    why: "判未被 import 的 `**/*.mjs` 脚本（主 tsconfig 收不到那一格；规范 §13.5.14）。它判的是**全仓不变量**（脚本档全量面 + 一份只降不升的基线；面的份数由判据自己从 `git ls-files` 现算（账本里没有那一格），这里不抄一个会过期的数），与「这次改了什么」无关 ⇒ 不收窄；代价是它自己起一次 tsc（本机实测 12.5–17.9s）。",
  },
  {
    name: "scripts 入口盘点（无引用/仅自身用例为零）",
    argv: ["node", "scripts/devtools/scripts-inventory.mjs", "--check"],
    why: "判 scripts/ 的入口调用图：无真实调用者且未登记为独立工具的脚本必须为零；按需召唤台账里登记的脚本算真实入口。盘点是全仓不变量，规模数只作趋势读数，不按规模判红。",
  },
];
