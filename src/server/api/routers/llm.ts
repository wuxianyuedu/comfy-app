/**
 * `llm` 路由：装配面。
 *
 * 三块过程按域拆在 `./llm-router-config` / `./llm-router-providers` /
 * `./llm-router-workshop`，入参契约与视图投影在 `./llm-schemas`。本文件只把
 * 它们摊平进同一个 router —— 过程名与相对顺序保持拆分前的样子（客户端按名字
 * 取过程，顺序只影响 `Router` 类型的可读性）。
 */
import { createTRPCRouter } from "~/server/api/trpc";

import { configProcedures } from "./llm-router-config";
import { providerProcedures } from "./llm-router-providers";
import { workshopProcedures } from "./llm-router-workshop";

export const llmRouter = createTRPCRouter({
  ...configProcedures,
  ...providerProcedures,
  ...workshopProcedures,
});
