## Changed

- **AGENTS.md 精简为「最短操作约定 + 硬红线」（708 行 / 96 KB → 177 行 / 16 KB）**：
  36 条硬规则逐条压成一行要点 + 指向唯一出处的章节指针（复述的机制细节、A/B 实测、
  退役沿革全删，规则一条没少）；「改动前必读文档」那段长导航换成「三步 + `pnpm gates:which`」；
  lint 那一节只留「唯一判决口 + 规则数 + 两个回归判据」；快速排障压成六条短句。
- **「强制先读规范文档的改动范围」表改为渲染产物**：新增 `scripts/docs/doc-reading-table.mjs`
  （`pnpm doc:reading-table` 刷新 / `--check` 判定），AGENTS.md 那段表由围栏标记包住、
  由 `scripts/docs/doc-reading-map.mjs` 渲染；表里不再手抄长说明（只留 范围 / 路径·触发条件 /
  文档+章节 三列）。数据仍是唯一出处，登记一行只改数据文件。
- **docs/README.md 精简为纯导航（332 行 / 88 KB → 72 行 / 5 KB）**：总览表只留「文档 / 路径 /
  强制级别」，长说明移到各自文档；主规范↔文档集映射表与重叠冲突表删掉（两处重复的主题改成
  「以对应 standards 章为唯一出处」，不再约定「两处同步」）；章节导航改为指向
  `docs/standards/README.md` 的目录（不再抄第二份）。
- **生命周期与季度巡检拆出为 `docs/doc-lifecycle.md`**：原 `docs/README.md` §7 / §8 两节
  （过程文件何时删、台账季度巡检流程）搬到独立文件并重编号；引用处同批改指。
- **主规范删掉与 standards 重复的段落**：§2.3 数据层 / §2.4 认证 / §4.2 组件 / §4.4 UI·UX /
  §4.5 注释 / §4.6 React 19 / §6.1 画布 / §6.2 列表 各自改为「唯一出处 + 一句总纲」；
  §6.4 优化点归档的长表搬到 13 §13.9、§11 疑难排查搬进 15.6（两处都只留指针）；
  §7 测试 / §9 文档 改成指针 + 总纲。481 行 / 47 KB → 332 行 / 38 KB。
- **产品计数改为单一出处**：`product.domains.count` / `product.requirements.count` 只写在
  `docs/product/README.md` 一处（`docs/README.md` 不再抄第二份）；`scripts/docs/doc-facts.cjs`
  的 `onlyDocs` 同批收窄，`tests/product-doc-counts.test.ts` 增一条「其它文档不再抄这两个计数」。
- **交叉引用的锚与「唯一出处」同批订正**：13 §13.7 / §13.8 / §13.9 的标题里去掉了「对齐主规范 §x」
  （对应主题的唯一出处已在 13 章，主规范那几节改成了指针），六处 `#137-…` / `#138-…` / `#139-…`
  锚同批改写；02 / 08 / 01 / 12 / 19 与 glossary 里「对齐主规范 §x」的说法改成「主规范 §x 指向本节」。
- **`src/lib/comfyui/launch-path.ts` 这条路径订正**：`doc-reading-map.mjs` 的「跨平台行为 / 端口与文档」
  行此前写 `src/lib/process/launch-path.ts`（那个文件早已搬进 `src/lib/comfyui/`），同批改正；
  `DOC_GATE_PROBE_SPARSE` 补上该文件（AGENTS.md 引用它 ⇒ 稀疏探针里要物化）。

## Added

- `tests/doc-reading-table.test.ts`：渲染结果带围栏 + 每个登记一行 + 动作行不落空单元格 +
  AGENTS.md 逐字一致（手改即红）+ 围栏缺失退 2 + `replace` 幂等 + `--check` 退 0。

- **合并 master 的冲突处理**：上游同批动了 AGENTS.md / `docs/README.md` / 主规范（TypeDoc 链退役、`doc:check`
  回到 D0）。冲突三份都取了本分支的精简版，再把上游事实并进来：`docs/README.md` 的 API 文档那行改成
  「TypeDoc 链已整体删除」、AGENTS.md 硬规则 7 补上 D0 含 `pnpm doc:check`。

- **第二次合并 master（清理 audits/superpowers 历史过程文档）**：`docs/doc-lifecycle.md` 同步上游那两节的
  新判据（过程文档去留只看「还有没有未闭环诉求 / 还有没有人引用它」；结论留下、流水不留）；
  `docs/README.md` 的审计台账 / 设计规格两行改成「只留仍被引用的 / 仍在推进或被引用的」。
