/**
 * 时代与题材风格（美术站分类整理，Slug 均带 anime- 前缀避免与既有种子撞号）。
 *
 * #6444 拆件：36 条按原顺序分成两段（各 18 条）住 `-1` / `-2` 两份，本文件只做拼接 ——
 * 数组顺序与 `sortOrder` 一字未动，导出名与形状不变。
 */
import type { SkillSeed } from "~/lib/core/repository-skill";

import { skillsSeedAnimeWorldPart1 } from "./skills-seed-anime-world-1";
import { skillsSeedAnimeWorldPart2 } from "./skills-seed-anime-world-2";

export const skillsSeedAnimeWorld: Array<SkillSeed> = [
  ...skillsSeedAnimeWorldPart1,
  ...skillsSeedAnimeWorldPart2,
];
