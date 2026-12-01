/**
 * 受控返修 → G-QA-VER 本机版本库落地（ISSUE #5506 / #5593）。
 *
 * 纯适配在 `controlled-rework.reworkVersionRecord`；本模块只负责把它交给
 * `content-version-store.recordVersion`。返修落一个**新版本**（父 = 原版本），
 * 不覆盖原产物、不抹历史；reason 空 / 父锁定被拒时 `recordVersion` 返回 false、不写库。
 */
import { recordVersion } from "./content-version-store";
import { reworkVersionRecord, type ReworkPlan } from "./controlled-rework";

/** 把 `ReworkPlan` 落成新版本；versionInput=null → false；appendVersion 判据不过 → false。 */
export function recordReworkVersion(plan: ReworkPlan): boolean {
  const record = reworkVersionRecord(plan);
  if (record === null) {
    return false;
  }
  return recordVersion(record);
}
