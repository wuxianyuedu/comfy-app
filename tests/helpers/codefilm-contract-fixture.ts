/**
 * 代码成片测试夹具（P4-B）：一份两镜的合法 blender 合同 + 立面合同编织器。
 *
 * 只放「实现体」，不放 `vi.mock` 声明（那份留在各用例文件里，§12.12 的边界）。
 * 两镜各 1s @24fps（帧 0–24 / 24–48），场景/道具/机位都齐，能过静态 QA。
 */

import { codeFilmContractSchema, type CodeFilmContract } from "~/lib/codefilm/contract-schema";
import {
  starterCodeFilmContractRaw,
  type CodeFilmContractRawDraft,
} from "~/lib/codefilm/starter-contract";

/** 两镜合同（原始 JSON 形状；需要打补丁的用例直接改它再 parse）。 */
export function twoShotBlenderContractRaw(): CodeFilmContractRawDraft {
  return starterCodeFilmContractRaw();
}

/** 两镜合同（已 parse，默认值补齐）。 */
export function twoShotBlenderContract(): CodeFilmContract {
  return codeFilmContractSchema.parse(twoShotBlenderContractRaw());
}
