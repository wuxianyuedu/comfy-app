import { asRecord } from "~/lib/is-record";
import type { Production } from "~/server/db/schema";

/** 镜头出场角色 → 生效定妆照 URL 与角色名（生图 / 视频多模态评审共用同一口径）。 */
export function characterRefsOf(
  row: Pick<Production, "characters">,
  rec: Record<string, unknown>,
): { characterNames: Array<string>; portraitUrls: Array<string> } {
  const wanted = new Set(
    Array.isArray(rec["characterIds"])
      ? rec["characterIds"].filter((x): x is string => typeof x === "string")
      : [],
  );
  const characters = Array.isArray(row.characters) ? row.characters : [];
  const portraitUrls: Array<string> = [];
  const characterNames: Array<string> = [];
  for (const raw of characters) {
    const c = asRecord(raw);
    if (!c || !wanted.has(String(c["id"]))) {
      continue;
    }
    if (typeof c["portraitUrl"] === "string" && c["portraitUrl"].trim() !== "") {
      portraitUrls.push(c["portraitUrl"]);
    }
    if (typeof c["name"] === "string" && c["name"].trim() !== "") {
      characterNames.push(c["name"]);
    }
  }
  return { characterNames, portraitUrls };
}
