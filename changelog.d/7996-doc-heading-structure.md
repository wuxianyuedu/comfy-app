## Fixed

- **`docs/README.md` 首屏的重复 H1 删掉，并给文档补一条「标题结构」判据**（ISSUE #7996）：
  该文件第 12、14 行曾各有一行逐字相同的 `# Comfy-APP-T3 文档中心（统一索引）`，
  而 `pnpm doc:check` 照旧退 0 —— 那一族判据只管路径、锚点与值，不管标题本身的形状。
  - **判据** `scripts/gates/check-doc-heading-structure.cjs` 的 `checkDocHeadingStructure()`，
    接入 `check-doc-references.cjs` 的 `main()`：① 单篇最多一个 H1（同文本重复时两处行号都点出来）；
    ② 同级别同文本的标题不得重复（锚点会撞车）；③ 标题层级不跳级 —— **只判治理索引类文档**
    （`README.md` / `AGENTS.md` / `docs/README.md` / `docs/standards/README.md` /
    `docs/product/README.md`），规范分篇从 H1 直接进 H3 是承接母章小节号的既有形态，判它等于造假红。
  - 标题解析复用 `scripts/docs/doc-toc.mjs` 的 `parseHeadings()`（围栏代码块里的 `# 注释`
    与缩进四格的代码块都不算标题），那套口径只保留一份。
  - 文档口径记在 `docs/reference-facts.md` §3.11；回归用例 6 条落在新文件
    `tests/check-doc-heading-structure.test.ts`（`check-doc-references.test.ts` 已顶 R5 行数棘轮，
    新增用例不再往那一片塞）：重复 H1 判红 / 同名标题判红 / 治理索引跳级判红且规范分篇放行 /
    围栏内 `# 注释` 不误报 / 已接入 main / 基线绿且面内确有标题。
