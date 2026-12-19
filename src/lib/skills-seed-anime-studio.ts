/**
 * 工作室与监督风格（美术站分类整理，Slug 均带 anime- 前缀避免与既有种子撞号）。
 *
 * #6444 拆件：36 条按原顺序分成两段（各 18 条）住 `-1` / `-2` 两份，本文件只做拼接 ——
 * 数组顺序与 `sortOrder` 一字未动，导出名与形状不变。
 */
import type { SkillSeed } from "~/lib/core/repository-skill";

import { skillsSeedAnimeStudioPart1 } from "./skills-seed-anime-studio-1";
import { skillsSeedAnimeStudioPart2 } from "./skills-seed-anime-studio-2";

export const skillsSeedAnimeStudio: Array<SkillSeed> = [
  ...skillsSeedAnimeStudioPart1,
  ...skillsSeedAnimeStudioPart2,
];
