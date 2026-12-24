import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { workflowModelTagRepository } from "~/lib/core/repository";
import { isSqliteUniqueViolation } from "~/lib/sqlite/sqlite-error";
import { errorText } from "~/lib/error-message";
import { isDevCheckout } from "~/lib/shell/dev-checkout.server";
import {
  addBuiltinModelTag,
  ensureBuiltinModelTags,
  readBuiltinModelTagNames,
  removeBuiltinModelTag,
  renameBuiltinModelTag,
} from "~/lib/workflow/builtin-model-tags.server";

export const workflowModelRouter = createTRPCRouter({
  /* GET /api/workflow-models —— 读：tag library（先补种应用内置标签） */
  list: authedProcedure.query(async ({ ctx }) => {
    const builtinNames = await readBuiltinModelTagNames();
    await ensureBuiltinModelTags(ctx.user.id, builtinNames);
    const tags = await workflowModelTagRepository.listByUser(ctx.user.id);
    const builtinSet = new Set(builtinNames);
    return {
      tags: tags.map((tag) => ({ ...tag, builtIn: builtinSet.has(tag.name) })),
      /* 判据与写入侧同一条 isDevCheckout：正式包没有源码可写，那颗入口跟着隐藏。 */
      builtinEditable: isDevCheckout(),
    };
  }),

  /* POST /api/workflow-models —— 新建：create tag (idempotent) */
  create: authedProcedure
    .input(z.object({ name: z.string().trim().min(1).max(64) }))
    .mutation(async ({ ctx, input }) => {
      const tag = await workflowModelTagRepository.upsertByName(ctx.user.id, input.name);
      const builtinNames = await readBuiltinModelTagNames();
      return { tag: { ...tag, builtIn: builtinNames.includes(tag.name) } };
    }),

  /* PATCH /api/workflow-models —— 局部更新：rename tag */
  rename: authedProcedure
    .input(
      z.object({
        oldName: z.string().trim().min(1),
        newName: z.string().trim().min(1).max(64),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.oldName === input.newName) {
        return { ok: true, renamed: false, reason: "same-name" };
      }
      const builtinNames = await readBuiltinModelTagNames();
      /* 内置标签在开发检出可改名（#5848），正式包仍只读 —— 判据与 list 的
       * builtinEditable 同一条 isDevCheckout，不另立第二套。 */
      if (builtinNames.includes(input.oldName)) {
        if (!isDevCheckout()) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "应用内置标签不可改名（随代码库发布）",
          });
        }
        try {
          const result = await renameBuiltinModelTag({
            userId: ctx.user.id,
            oldName: input.oldName,
            newName: input.newName,
          });
          const renamedTag = await workflowModelTagRepository.findByUserAndName(
            ctx.user.id,
            input.newName,
          );
          return { ok: true, renamed: result.renamed, tag: renamedTag };
        } catch (error) {
          const message = errorText(error, "改名内置模型失败");
          throw new TRPCError({
            code: message.includes("不存在") ? "NOT_FOUND" : "CONFLICT",
            message,
          });
        }
      }
      const existing = await workflowModelTagRepository.findByUserAndName(
        ctx.user.id,
        input.oldName,
      );
      if (!existing) {
        throw new TRPCError({ code: "NOT_FOUND", message: "标签不存在" });
      }
      if (builtinNames.includes(input.newName)) {
        throw new TRPCError({ code: "CONFLICT", message: "该名称是应用内置标签，不能占用" });
      }
      const collision = await workflowModelTagRepository.findByUserAndName(
        ctx.user.id,
        input.newName,
      );
      if (collision) {
        throw new TRPCError({ code: "CONFLICT", message: "标签名已存在" });
      }
      /* 并发改名（ISSUE #3866）：查重与更新之间没有原子边界，两个请求把不同
       * 标签改成同一新名时后到者撞 `(userId,name)` 唯一索引。捕获约束冲突转成
       * 既定的 CONFLICT 语义，不漏裸 500。 */
      let tag;
      try {
        tag = await workflowModelTagRepository.rename(existing.id, input.newName);
      } catch (error) {
        if (isSqliteUniqueViolation(error)) {
          throw new TRPCError({ code: "CONFLICT", message: "标签名已存在" });
        }
        throw error;
      }
      return { ok: true, renamed: true, tag };
    }),

  /* POST /api/workflow-models/add-builtin —— 开发版专用：把名字写进入库的
   * 内置注册表（`src/lib/workflow/builtin-model-tags.json`）并补种。
   *  正式包没有源码可写 ⇒ PRECONDITION_FAILED（与 isDevCheckout 同一条判据）。 */
  addBuiltin: authedProcedure
    .input(z.object({ name: z.string().trim().min(1).max(64) }))
    .mutation(async ({ ctx, input }) => {
      try {
        const result = await addBuiltinModelTag({ userId: ctx.user.id, name: input.name });
        const tags = await workflowModelTagRepository.listByUser(ctx.user.id);
        const builtinSet = new Set(result.names);
        const found = tags.find((tag) => tag.name === input.name.trim());
        return {
          ...result,
          tag: found === undefined ? null : { ...found, builtIn: builtinSet.has(found.name) },
        };
      } catch (error) {
        const message = errorText(error, "增加内置模型失败");
        throw new TRPCError({
          code: message.includes("只在开发检出") ? "PRECONDITION_FAILED" : "CONFLICT",
          message,
        });
      }
    }),

  /* DELETE /api/workflow-models —— 删除：delete tag (idempotent) */
  delete: authedProcedure
    .input(z.object({ name: z.string().trim().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const builtinNames = await readBuiltinModelTagNames();
      /* 内置标签在开发检出可删除（#5848），正式包仍只读。内置分支先于
       * 「本机有没有这行」：注册表里有的名字，删的就是注册表那条规则。 */
      if (builtinNames.includes(input.name)) {
        if (!isDevCheckout()) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "应用内置标签不可删除（随代码库发布）",
          });
        }
        try {
          const result = await removeBuiltinModelTag({ userId: ctx.user.id, name: input.name });
          return { ok: true, deleted: result.removed };
        } catch (error) {
          const message = errorText(error, "删除内置模型失败");
          throw new TRPCError({
            code: message.includes("不存在") ? "NOT_FOUND" : "CONFLICT",
            message,
          });
        }
      }
      const existing = await workflowModelTagRepository.findByUserAndName(ctx.user.id, input.name);
      if (!existing) {
        return { ok: true, deleted: false };
      }
      await workflowModelTagRepository.deleteById(existing.id);
      return { ok: true, deleted: true };
    }),
});
