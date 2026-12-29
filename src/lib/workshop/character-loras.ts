/* ── 镜头出场角色的 LoRA 绑定收集（纯函数，客户端 / 服务端共用）──
 *
 * 出场顺序以 `shot.characterIds` 为准（不是角色卡数组顺序），同名 LoRA 去重保留
 * 第一个；强度缺省 1（角色编辑器允许 0~2，0 是有效值，不能按假值丢掉）。
 */
import { asRecord } from "~/lib/is-record";

export type CharacterLora = {
  name: string;
  strength: number;
};

/** 按镜头出场顺序收集角色卡上的 LoRA 绑定（去重；无绑定 / 无角色返回空数组）。 */
export function collectCharacterLoras(
  characters: ReadonlyArray<unknown>,
  characterIds: ReadonlyArray<string> | undefined,
): Array<CharacterLora> {
  if (characterIds === undefined || characterIds.length === 0) {
    return [];
  }
  const byId = new Map<string, Record<string, unknown>>();
  for (const raw of characters) {
    const rec = asRecord(raw);
    if (rec !== null && typeof rec["id"] === "string") {
      byId.set(rec["id"], rec);
    }
  }
  const seen = new Set<string>();
  const out: Array<CharacterLora> = [];
  for (const id of characterIds) {
    const rec = byId.get(id);
    if (rec === undefined) {
      continue;
    }
    const name = typeof rec["loraName"] === "string" ? rec["loraName"].trim() : "";
    if (name === "" || seen.has(name)) {
      continue;
    }
    seen.add(name);
    const rawStrength = rec["loraStrength"];
    const strength =
      typeof rawStrength === "number" && Number.isFinite(rawStrength) ? rawStrength : 1;
    out.push({ name, strength });
  }
  return out;
}
