/**
 * `repository-codefilm.ts` — 代码成片（P4-B）两表的仓储入口。
 *
 * 两个仓储各占一份文件（`max-classes-per-file`，ISSUE #6444）；这里是**唯一入口** ——
 * 调用方照旧 `from "~/lib/core/repository-codefilm"`，不感知拆分。
 */
export * from "./repository-codefilm-film";
export * from "./repository-codefilm-render";
