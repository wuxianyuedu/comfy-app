## Added

- **存量待迁移脚本的分批计划**（`scripts/lib/runtime-migration-batches.mjs`）：五批 —— B1 小域
  （1~3 份，风险低，第 1 周）→ B2 运维 / 产物 / 交付 / 文档 → B3 `ci` / `devtools` →
  B4 判据本体 `gates`（风险高）→ B5 顶层单件与 `launcher-core`（含壳运行期按路径引用的入口，
  风险高，最后做）。政策里**不抄份数**（抄了就是第二份实测值），每批剩余份数、命中形态、
  域清单都由现算读数合并出来；未归批的域会被点名（漏掉的域从此没有任何一批对它负责）。
- **每批的验收口径（完成定义）与净收益判据**写进 `scripts/lib/runtime-migration-plan.md`：
  一批算做完只认四条（该批剩余归零 / `--update` + `--write-plan` 落账 / 该批脚本仍过各自用例 /
  changelog 写清各形态降了多少份）。
- **`--report` 出进度**（`scripts/lib/runtime-metrics.mjs` 的 `progressOf()`）：已迁 / 仍待迁 /
  一条形态都不占 三个口径分开念（`cleanFiles = face − pendingFiles`，与 `face − migrated`
  不是一回事），三条形态各带「上一批 / 较上批」；`--json` 给同一份读数 + 每批剩余。
- **基线的 `previous` 字段**：`--update` 把**收紧前**的份数记进去，`--report` 的「较上批下降」
  才可复核；只在**真降了**的那次 `--update` 才换（没降就跑不收尾，那一格不被抹成 0）。
- **`NET_BENEFIT_HELPER_KEYS`**：净收益判据的六格从 `DUPLICATE_HELPER_PATTERNS` 现取键名，
  「加一条量法却没人判它下降」不会发生。

## Changed

- **复核 `after.totalLines` 高于 `before`**：迁移那一提交是**净删**的
  （6889 → 6846），之后这 12 份里被后续功能提交改过三份（`verify-changed` +104、
  `check-issue-refs` +12、`ship` +3 ⇒ 6846 → 6965）—— 那不是迁移回退，也不能当收敛判据
  （它会随正常开发上下跳）。归因写进 `runtime-migration-metrics.json` 的 `totalLinesNote`，
  净收益只看 `duplicateHelpers` 六格逐格下降。
- `scripts/README.md` 的「公共运行时」一节：三条约束 → 四条约束（补「按域分五批推进」与
  「进度可复核」），命令表更新 `--report` / `--write-plan` 的读数口径；13 章 D 组同款注释同步。

## 测试

- `tests/scripts-runtime-ratchet.test.ts` 补 7 条：四个进度数各答一件事且 `cleanFiles` 与
  `face − migrated` 确实不是同一个数、逐形态 `delta` 可复核、基线带 `previous`、
  分批计划覆盖每一个域且一份域只归一批、每批份数与形态计数据现算、五批各有风险 / 周节奏 /
  理由；沙箱里再补一条「`previous` 只在真降了才换」。
- `tests/scripts-lib-runtime.test.ts` 补 1 条：迁移账带 `totalLinesNote`（既要说到净收益看哪几格，
  也要说清行数为什么不能当判据），且账上的格与 `NET_BENEFIT_HELPER_KEYS` 是同一批。
