/**
 * 「全规则档」存量挂账 · `max-classes-per-file`（ISSUE #6455）。
 *
 * 读数：2026-12-10 探针实测 6 处 / 6 份；2026-12-11 清掉 4 份（`async-mutex` 与 `errors` 拆成
 * 一文件一类 + 入口 re-export，两份用例的替身搬进 `tests/helpers` / 收成工厂），余 **2 处 / 2 份**——
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "src/lib/core/repository-film.ts": 1,
  "src/lib/core/repository-user.ts": 1,
};
