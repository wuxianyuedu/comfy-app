/**
 * 漫画流派与混合技法（美术站分类整理，Slug 均带 anime- 前缀避免与既有种子撞号）。
 * 静态数据文件：新增画风只加一条；汇总在 skills-seed.ts，走 Skill 系统补缺。
 *
 * #6444 拆件：36 条按原顺序分成两段（各 18 条）住 `-1` / `-2` 两份，本文件只做拼接 ——
 * 数组顺序与 `sortOrder` 一字未动，`skillsSeedAnimeManga` 的导出形状不变。
 */
import type { SkillSeed } from "~/lib/core/repository-skill";

import { skillsSeedAnimeMangaPart1 } from "./skills-seed-anime-manga-1";
import { skillsSeedAnimeMangaPart2 } from "./skills-seed-anime-manga-2";

export const skillsSeedAnimeManga: Array<SkillSeed> = [
  ...skillsSeedAnimeMangaPart1,
  ...skillsSeedAnimeMangaPart2,
];
