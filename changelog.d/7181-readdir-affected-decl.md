## Fixed

- **readdir 自扫仓库子树的用例必须写 `@affected-source`，并接进「受影响用例」图（ISSUE 7181）**：受影响用例层的图只看静态 import + 用例文件头 `// @affected-source` 显式声明；一批门禁型用例运行期用 `readdirSync` 遍历 src / scripts / docs / tests 等真实仓库目录做全树断言，静态图看不见这种消费 —— 改了被扫目录，这份用例不会进提交/PR 的受影响档，漂移要等全量档才暴露（立案即台账 E1：88+ 份 readdir 用例只有个位数写了声明）。新增判据 `scripts/gates/check-affected-readdir.cjs`（pre-commit D0，改到 `tests/**` 才对账；重档剥 `--staged` 走全量形）：
  - 解析的是 **readdir 的目标**而非「文件里出现过目录字面量」：仓库根锚（`process.cwd()` / `resolve(<dirname>,"..")` / `REPO_ROOT`）与 mkdtemp/tmpdir 沙盒变量分开追踪，派生变量（`const SRC = join(ROOT,"src")`）、单参遍历辅助（`walk(dir)` 跟一层调用点，深度感知取实参）与目录名字面量数组（`SCAN_ROOTS = ["src","tests"]` + for..of）各自可解析；命中的每个顶层目录必须被对应 `// @affected-source <目录>/` 覆盖（只声明子路径不算覆盖整树）；
  - 刻意不判的边界写在判据头：只扫沙盒的（多数 readdir 用例）、「数仓库根清单」那一形（触发器是根布局，没有子树声明可写）、多跳变量/动态拼名（静态认不出即放行，宁漏不误报）；判据自己的用例带夹具字符串，走 `affected-readdir:ignore` 显式豁免（同 `issue-refs:allow` 口径）；
  - 本单同批把判据当时点名的 35 份补齐声明（逐份核对过 readdir 目标确为仓库子树），并把 `@affected-source` 登记进 `.declaration-readers.json`（读者 `affected-graph.mjs` ⇄ 本对账判据，§11.23 索引）；重档期望表登记平台形态（full-tree）；
  - 台账 E1 翻成已修：原文「`check:all` 只有 4 项」那半本就过期（现 18 项：10 在跑 / 8 按需），随本单删述。
  - 判据接进受影响面后**当场抓出一批存量红**（正是该机制存在的意义）：`tests/ui-primitives-coverage.test.ts` 四条「基元应导出 X」的断言把声明形态钉死成 `function X`，而 lint 清零批早已把 `dialog` / `sheet` / `disclosure` / `option-list-popover` 改成 `const X = () => {}` + `export { … }` —— 该用例此前 readdir 自扫仓库却不写声明，改这些文件从不触发它，红一直藏在主干。断言改为按**导出面**判形态无关（`exportsSymbol`：function 形 / const 形 / export 块任一即过），守住「符号确实对外可 import」的原意。
