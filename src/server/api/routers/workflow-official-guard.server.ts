/**
 * 官方工作流固件的写闸门（#5869）：身份由「版本库固件里有这个 id」判定，
 * 不是宽泛的 `origin === "official"`（本机另存出的 official 行不是固件）。
 *
 * 从 workflow-mutations.ts 拆出（该文件贴着行数硬闸，新增能力一律拆模块）。
 * 正式包只读、开发检出才放行 —— 与 UI 的开发版按钮共用 isDevCheckout 判据，
 * 不能只靠 NODE_ENV 把按钮藏起来就算挡住（直接调 tRPC 会绕过 UI）。
 */
import { TRPCError } from "@trpc/server";
import type { WorkflowTemplate } from "~/server/db/schema";
import { isDevCheckout } from "~/lib/shell/dev-checkout.server";
import {
  isOfficialFirmwareId,
  saveBuiltinWorkflow,
} from "~/lib/workflow/builtin-workflows/store.server";

/** 固件行的写闸门：非固件行 / 开发检出放行；正式包的固件行大声拒绝。 */
export async function assertOfficialWritable(row: WorkflowTemplate): Promise<void> {
  if (row.origin !== "official" || !(await isOfficialFirmwareId(row.id))) {
    return;
  }
  if (!isDevCheckout()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "官方工作流随版本库发布，正式包不可修改（请在开发检出维护）",
    });
  }
}

/** 「存为官方版」只在开发检出可用：整行内容要写进版本库固件。 */
export function assertOfficialConvertAllowed(): void {
  if (!isDevCheckout()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "存为官方版只在开发检出可用（官方工作流随版本库发布）",
    });
  }
}

/** 开发检出下，把改过的官方固件行写回版本库，让内容随版本库发布（#5869）。
 *  写回失败不让写操作成功一半：异常直接抛出，调用方不会误以为已持久化到仓库。 */
export async function syncOfficialFirmware(row: WorkflowTemplate): Promise<void> {
  if (row.origin !== "official" || !(await isOfficialFirmwareId(row.id))) {
    return;
  }
  await saveBuiltinWorkflow({ row });
}
