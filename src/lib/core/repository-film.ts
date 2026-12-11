/**
 * `repository-film.ts` — FilmProject 与 FilmShot 业务仓储（Drizzle 版）
 * @module core/repository-film — FilmProject 与 FilmShot 业务仓储（Drizzle 版）
 *
 * 两个仓储各占一份文件（`max-classes-per-file`，ISSUE #6444）；这里是**唯一入口** ——
 * 调用方照旧 `from "~/lib/core/repository-film"`，不感知拆分。
 */
export * from "./repository-film-project";
export * from "./repository-film-shot";
