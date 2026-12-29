import type { Shot } from "~/lib/workshop/types";

/** 省略值为 undefined 的 approved，满足 lib 评审判据的窄约束。 */
export function shotApprovalShapeOf(shot: Shot): Omit<Shot, "approved"> & { approved?: boolean } {
  const { approved, ...rest } = shot;
  return approved === undefined ? rest : { ...rest, approved };
}
