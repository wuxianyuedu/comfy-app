import type { Character, Scene, StyleRef } from "~/lib/workshop/types";

/** 按 id 取场景。 */
export function findSceneById(scenes: Array<Scene>, id: string | undefined): Scene | undefined {
  return scenes.find((scene) => scene.id === id);
}

/** 按 id 集过滤角色列表。 */
export function charactersById(
  characters: Array<Character>,
  ids: ReadonlyArray<string>,
): Array<Character> {
  const wanted = new Set(ids);
  return characters.filter((character) => wanted.has(character.id));
}

/** 按 slug 取风格。 */
export function findStyleBySlug(
  styles: Array<StyleRef>,
  slug: string | undefined,
): StyleRef | undefined {
  return styles.find((style) => style.slug === slug);
}
