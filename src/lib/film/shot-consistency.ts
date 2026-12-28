/**
 * 成片镜头的跨镜一致性纯函数：稳定首帧种子（角色 + 场景派生，可逐镜覆盖）。
 * 不碰 IO，服务端编排与测试共用同一份派生口径。
 */

const FNV_OFFSET = 0x81_1c_9d_c5;
const FNV_PRIME = 0x01_00_01_93;

function isSeedNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function hashText(text: string): number {
  let hash = FNV_OFFSET;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash;
}

/** 同角色 + 同场景的首帧稳定种子；逐镜显式 seed 优先。
 *  `rev` 也参与派生：镜头被退回重做（`applyShotRedo` 清掉已存种子并把 rev + 1）后，
 *  同一镜按新 rev 得到不同的种子（同提示词换一张），而 rev=0 / 不传时与旧派生逐位相同。 */
export function stableShotSeed(input: {
  characterIds?: ReadonlyArray<string>;
  override?: unknown;
  rev?: number;
  sceneHeading?: string;
  sceneId?: string;
}): number {
  if (isSeedNumber(input.override)) {
    return input.override;
  }
  const ids: Array<string> = [];
  const seen = new Set<string>();
  for (const raw of input.characterIds ?? []) {
    const id = raw.trim();
    if (id !== "" && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  ids.sort();
  const sceneId = (input.sceneId ?? "").trim();
  const scene = sceneId === "" ? (input.sceneHeading ?? "").trim() : sceneId;
  const rev =
    typeof input.rev === "number" && Number.isSafeInteger(input.rev) && input.rev > 0
      ? `:rev=${input.rev}`
      : "";
  return hashText(`film-shot:${ids.join(",")}:${scene}${rev}`);
}
