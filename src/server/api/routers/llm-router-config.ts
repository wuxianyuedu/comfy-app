/**
 * `configProcedures` —— `llm` 路由按域拆出的过程块。配置读写与连通性测试两块
 *
 * 只回答「当前生效的配置长什么样」「这条连接能不能通」「存这份配置」。
 *
 * 过程体逐字来自拆分前那份 887 行的 `llm.ts`；入参 schema 与视图投影在
 * `./llm-schemas`，装配在 `./llm`。
 */

import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { authedProcedure } from "~/server/api/trpc";
import { getConfigForClient, resolveRemoteModelConnection } from "~/lib/llm/server";
import { completeWorkshopLLMWithUsage, getWorkshopLLMConfig } from "~/server/workshop/llm";
import type { WorkshopLLMConfig } from "~/server/workshop/llm";
import { isHttpUrl } from "~/lib/url-scheme";
import { extraModelsSchema, taskTypeKeys } from "./llm-schemas";

export const configProcedures = {
  /* GET /api/llm/config —— 读 */
  configGet: authedProcedure.query(async () => {
    const cfg = await getConfigForClient();
    return { config: cfg };
  }),

  /** 对话测试（ISSUE #4080）：向被测模型发一条短提示词，返回补全与耗时。
   *  本地模型（Ollama，extraModels 里的字符串候选）走设置里配置的本地服务
   *  （连接参数 = 生效 LLM 配置，模型名换成被测的那个）；远端模型按名解析
   *  连接参数（baseUrl / apiKey 走模型自己或其供应商的）。 */
  chatTest: authedProcedure
    .input(
      z.object({
        name: z.string().min(1),
        local: z.boolean(),
        prompt: z.string().min(1).max(4000),
        systemPrompt: z.string().max(8000).optional(),
        temperature: z.number().min(0).max(2).optional(),
        topP: z.number().min(0).max(1).optional(),
        maxTokens: z.number().int().positive().max(1_000_000).optional(),
      }),
    )
    .mutation(async ({ input, signal }) => {
      let cfg: WorkshopLLMConfig;
      let supportsSystemMessages = true;
      let supportsTemperature = true;
      let supportsTopP = true;
      let supportsMaxTokens = true;
      if (input.local) {
        const base = await getWorkshopLLMConfig();
        cfg = { ...base, model: input.name };
      } else {
        const entry = await resolveRemoteModelConnection(input.name);
        if (!entry?.baseUrl) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: `模型「${input.name}」不存在或没有可用的接口地址`,
          });
        }
        /* 连接解析出来的 `entry` 来自仓储 / 远端模型行：类型写了必有，
         * 但旧行可能缺这个键，读侧按「缺就给空」兜底。 */
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
        const capabilities = entry.capabilities ?? [];
        const capabilityEnabled = (name: string) =>
          capabilities.length === 0 || capabilities.includes(name);
        supportsSystemMessages = capabilityEnabled("system-messages");
        supportsTemperature = capabilityEnabled("temperature");
        supportsTopP = capabilityEnabled("top-p");
        supportsMaxTokens = capabilityEnabled("max-tokens");
        cfg = {
          baseUrl: entry.baseUrl,
          apiKey: entry.apiKey,
          model: entry.name,
          temperature: 0.7,
          maxTokens: 2048,
        };
      }
      cfg = {
        ...cfg,
        supportsMaxTokens,
        supportsTemperature,
        supportsTopP,
        ...(input.temperature === undefined || !supportsTemperature
          ? {}
          : { temperature: input.temperature }),
        ...(input.topP === undefined || !supportsTopP ? {} : { topP: input.topP }),
        ...(input.maxTokens === undefined || !supportsMaxTokens
          ? {}
          : { maxTokens: input.maxTokens }),
      };
      const messages: Array<{ content: string; role: "system" | "user" }> = [
        ...(input.systemPrompt !== undefined &&
        input.systemPrompt.trim() !== "" &&
        supportsSystemMessages
          ? [{ content: input.systemPrompt, role: "system" as const }]
          : []),
        { content: input.prompt, role: "user" as const },
      ];
      const result = await completeWorkshopLLMWithUsage(cfg, messages, signal);
      return {
        firstTokenMs: result.firstTokenMs,
        reply: result.reply,
        durationMs: result.totalMs,
        endpoint: `${cfg.baseUrl}/chat/completions`,
        model: cfg.model,
        usage: result.usage,
      };
    }),

  /* POST /api/llm/config —— 新建：update singleton config */
  configSave: authedProcedure
    .input(
      z.object({
        provider: z.enum(["local", "remote"]).optional(),
        apiKey: z.string().optional(),
        baseUrl: z.string().refine(isHttpUrl, { message: "baseUrl 必须为 http/https" }).optional(),
        model: z.string().optional(),
        /** 候选清单：字符串=本地 ollama 候选；对象=远端独立模型（写入 remoteModel 表） */
        extraModels: extraModelsSchema.optional(),
        temperature: z.number().optional(),
        temperatureByTask: z.record(z.enum(taskTypeKeys), z.number()).optional(),
        maxTokens: z.number().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const { saveLlmSettings } = await import("~/lib/core/repository");
      /* 两张表（远端模型清单 / llmConfig 单例）在同一次事务里落定，事务边界与
       * 「哪一条候选落哪张表」的拆分都在仓库层的那个入口里 —— 路由这里只说一句
       * 「存」，不再自己决定写入范围（ISSUE #2592）。 */
      const extraModels =
        input.extraModels === undefined
          ? undefined
          : input.extraModels.map((entry) =>
              typeof entry === "string"
                ? entry
                : {
                    name: entry.name,
                    ...(entry.baseUrl === undefined ? {} : { baseUrl: entry.baseUrl }),
                    ...(entry.apiKey === undefined ? {} : { apiKey: entry.apiKey }),
                    ...(entry.kind === undefined ? {} : { kind: entry.kind }),
                  },
            );
      await saveLlmSettings({
        ...(input.provider === undefined ? {} : { provider: input.provider }),
        ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
        ...(input.baseUrl === undefined ? {} : { baseUrl: input.baseUrl }),
        ...(input.model === undefined ? {} : { model: input.model }),
        ...(extraModels === undefined ? {} : { extraModels }),
        ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
        ...(input.temperatureByTask === undefined
          ? {}
          : { temperatureByTask: input.temperatureByTask }),
        ...(input.maxTokens === undefined ? {} : { maxTokens: input.maxTokens }),
      });
      // 回传脱敏配置（不携带明文 apiKey，改发 hasApiKey 布尔），与 configGet 同源。
      // 这一读**提交之后**才发生：读侧一致性不归本事务管，别把它搬进去。
      const config = await getConfigForClient();
      return { config };
    }),
};
