import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as ann from "./mcp-tool-annotations";
import {
  jsonWithImageContent,
  loadImageContentBlock,
  resolveGetImageSrc,
} from "./workshop-image-content";

/** 注册取图工具：把产物图以 MCP image 内容块返回给多模态客户端（默认最长边 ≤1024）。 */
export function registerGetImageTool(server: McpServer): void {
  server.registerTool(
    "workshop_get_image",
    {
      title: "查看图片（MCP image 内容）",
      description:
        "读取一张工坊产物图并返回 MCP image 内容块（base64 + mimeType），让多模态 AI 能真正看见自己生成的图。" +
        "来源三选一：sessionId + shotId 取镜头图、sessionId + characterId 取角色定妆照、或直接传 url（/api/generated/...、file://、data:、http(s)）。" +
        "默认把最长边降采样到 1024（maxWidth 可调 64–4096）；回包同时附一段文本 JSON 说明尺寸、类型与是否降采样。",
      annotations: ann.READ_ONLY_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().optional().describe("会话 id；按 shotId/characterId 取图时必填"),
        shotId: z.string().optional().describe("镜头 id（返回 shot.imageUrl）"),
        characterId: z.string().optional().describe("角色 id（返回角色定妆照地址）"),
        url: z
          .string()
          .optional()
          .describe("直接图片引用：/api/generated/...、file://、data: 或 http(s)"),
        maxWidth: z
          .number()
          .int()
          .min(64)
          .max(4096)
          .optional()
          .describe("降采样后最长边上限（像素），默认 1024"),
      },
    },
    async (args) => {
      const src = await resolveGetImageSrc(args);
      const loaded = await loadImageContentBlock({
        src,
        ...(args.maxWidth === undefined ? {} : { maxWidth: args.maxWidth }),
      });
      return jsonWithImageContent(loaded.block, loaded.meta);
    },
  );
}
