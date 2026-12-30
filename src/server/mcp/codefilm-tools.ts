/** 代码驱动影片（CodeFilm）的 MCP 工具注册。
 *
 * 合同层三个纯工具（生成 / 校验 / 预览）保持纯 Node 宿主可用；执行层四个薄
 * 工具经注入的 `CodeFilmExecutor` 转调应用内已有服务端函数（应用内 MCP 直调，
 * stdio / 独立 HTTP 经 tRPC），不在 MCP 重建 Blender / ffmpeg 执行栈。
 *
 * 失败信封统一 `{ ok: false, error, issues }`：JSON Schema 拒收（issues 带字段
 * 路径）与运行时失败（issues 为空数组）同形。 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { checkContract } from "~/lib/codefilm/qa-rules";
import { contractToShots } from "~/lib/codefilm/contract-to-shots";
import { contractToRuns } from "~/lib/codefilm/contract-to-runs";
import { rootErrorMessage } from "~/lib/error-message";
import { mcpCompileContract } from "~/server/codefilm/mcp-compile";
import type { CodeFilmExecutor } from "./codefilm-executor";
import {
  DESTRUCTIVE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from "./mcp-tool-annotations";

type ToolResult = { content: Array<{ text: string; type: "text" }> };

/** 与 workshop-mcp 的 `json` 同形：把结果包成 MCP 的 text content。 */
function json(value: unknown): ToolResult {
  return {
    content: [{ text: JSON.stringify(value, null, 2), type: "text" }],
  };
}

function fail(error: string, issues: Array<{ message: string; path: string }> = []): ToolResult {
  return json({ ok: false, error, issues });
}

function zodIssues(error: z.ZodError): Array<{ message: string; path: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

function parseContractForTool(
  raw: unknown,
):
  | { contract: z.output<typeof codeFilmContractSchema>; ok: true }
  | { ok: false; result: ToolResult } {
  const parsed = codeFilmContractSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, result: fail("合同不合法", zodIssues(parsed.error)) };
  }
  const report = checkContract(parsed.data);
  if (!report.ok) {
    return { ok: false, result: fail("合同未通过静态 QA", report.issues) };
  }
  return { contract: parsed.data, ok: true };
}

const userIdArg = z
  .string()
  .nullable()
  .optional()
  .describe("可选：归属用户 id（缺省落本机最早创建的用户）");

/** 给 MCP 暴露真实合同形状（tools/list 可见），同时允许任意对象穿过 SDK 校验，
 * 以便 handler 返回带字段路径的结构化 issues（而不是 SDK 通用报错）。 */
const contractInput = z.union([codeFilmContractSchema, z.record(z.string(), z.unknown())]);

async function callExecutor(
  executor: CodeFilmExecutor | undefined,
  run: (executor: CodeFilmExecutor) => Promise<unknown>,
): Promise<ToolResult> {
  if (!executor) {
    return fail("代码成片执行器未接入（请通过带执行器的 MCP 入口调用）");
  }
  try {
    return json(await run(executor));
  } catch (error) {
    return fail(`代码成片执行失败：${rootErrorMessage(error, "未知错误")}`);
  }
}

/** 把七个 codefilm 工具注册到给定的 MCP server。 */
export function registerCodeFilmTools(server: McpServer, executor?: CodeFilmExecutor): void {
  server.registerTool(
    "codefilm_generate_contract",
    {
      title: "生成制片合同",
      description:
        "把剧本文本交给 LLM 编译为制片合同（共享地图 + 镜头表 + 时间轴 + 动作节拍），最多 3 次有界 QA 修复重试。返回合同 JSON；接着用 codefilm_validate_contract 校验，再用 codefilm_start_render 入队渲染。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        scriptMarkdown: z.string().min(1).describe("剧本文本或灵感梗概"),
        title: z.string().optional().describe("作品标题"),
        tone: z.string().optional().describe("基调"),
      },
    },
    async (args) => {
      const result = await mcpCompileContract(args.scriptMarkdown, {
        title: args.title,
        tone: args.tone,
      });
      if (result.contract === undefined || result.error !== undefined) {
        return fail(result.error ?? "合同生成失败", result.issues ?? []);
      }
      return json(result);
    },
  );

  server.registerTool(
    "codefilm_validate_contract",
    {
      title: "校验制片合同",
      description:
        "对制片合同跑静态 QA：时间轴连续性、实体引用可解析、动作节拍顺序、镜头/帧数上限。返回逐条字段路径，不抛错；不通过统一回 { ok:false, error, issues }。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: { contract: contractInput.describe("制片合同 JSON") },
    },
    (args) => {
      const parsed = codeFilmContractSchema.safeParse(args.contract);
      if (!parsed.success) {
        return fail("合同不合法", zodIssues(parsed.error));
      }
      const report = checkContract(parsed.data);
      if (!report.ok) {
        return fail("合同未通过静态 QA", report.issues);
      }
      return json(report);
    },
  );

  server.registerTool(
    "codefilm_preview_shots",
    {
      title: "预览合同镜头",
      description:
        "把制片合同翻译成工坊镜头表与逐镜生成入参（不落库、不入队），供入队前核对分镜与动作编排。合同不合法或未过 QA 时统一回 { ok:false, error, issues }。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        contract: contractInput.describe("制片合同 JSON"),
        fps: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("预览帧率（正整数 fps，缺省沿用合同默认）"),
      },
    },
    (args) => {
      const parsed = parseContractForTool(args.contract);
      if (!parsed.ok) {
        return parsed.result;
      }
      return json({
        shots: contractToShots(parsed.contract),
        runs: contractToRuns(parsed.contract, { fps: args.fps }),
      });
    },
  );

  server.registerTool(
    "codefilm_start_render",
    {
      title: "启动代码成片渲染",
      description:
        "保存（或更新 / 复用）制片合同并逐镜入队渲染，立即返回影片 id（filmId）与各镜句柄（renderId / status）；随后用 codefilm_get_status 查进度、codefilm_cancel 取消、codefilm_get_film 取成片路径与各镜采用版本。传 contract 新建 / 更新并渲染；只传 filmId 则复跑已有成片（会覆盖 / 重新生成其逐镜产物与成片结果，旧产物不再被采用，不可恢复；不删除项目）。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        contract: contractInput.optional().describe("制片合同 JSON（新建或更新影片时给）"),
        filmId: z.string().min(1).optional().describe("已有成片 id（复跑 / 重渲已有影片时给）"),
        title: z.string().min(1).optional().describe("作品标题（缺省取合同 meta.title）"),
        projectId: z.string().optional().describe("可选：关联的统一项目 id（proj_*）"),
        userId: userIdArg,
      },
    },
    async (args) => {
      if (args.contract === undefined && args.filmId === undefined) {
        return fail("需要提供 contract 或 filmId");
      }
      let contract: unknown;
      if (args.contract !== undefined) {
        const parsed = parseContractForTool(args.contract);
        if (!parsed.ok) {
          return parsed.result;
        }
        contract = parsed.contract;
      }
      return callExecutor(executor, (exec) =>
        exec.startRender({
          contract,
          filmId: args.filmId,
          projectId: args.projectId,
          title: args.title,
          userId: args.userId,
        }),
      );
    },
  );

  server.registerTool(
    "codefilm_get_status",
    {
      title: "查询代码成片渲染状态",
      description:
        '查询影片逐镜渲染状态与成片合成进度；wait=true / waitSeconds 走有界轮询（waitSeconds 默认 50、上限 60）。等待到上限回 { ok:true, pending:true, timedOut:true }（不是失败，可续查）；真实渲染 / 合成失败回 { ok:false, error, outcome:"failed", issues }；全部镜头完成会自动合成成片并返回 finalVideo 与 path。',
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        filmId: z.string().min(1).describe("成片 id（来自 codefilm_start_render）"),
        wait: z.boolean().optional().describe("是否等待到终态或超时，默认 false"),
        waitSeconds: z
          .number()
          .int()
          .min(1)
          .max(60)
          .optional()
          .describe("本次最多等待秒数（给了即视为等待），默认 50，上限 60"),
        userId: userIdArg,
      },
    },
    (args) =>
      callExecutor(executor, (exec) =>
        exec.getStatus({
          filmId: args.filmId,
          userId: args.userId,
          wait: args.wait,
          waitSeconds: args.waitSeconds,
        }),
      ),
  );

  server.registerTool(
    "codefilm_cancel",
    {
      title: "取消代码成片渲染",
      description:
        "取消一次逐镜渲染（给 renderId）或一部成片里全部排队 / 进行中的渲染（给 filmId），二者二选一。返回被取消的 renderId 列表；中止后未完成的渲染与产物不能恢复，需要重新入队生成；不删除影片合同、成片结果与绑定项目；已结束的渲染不能取消，重复取消无额外效果。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        filmId: z.string().min(1).optional().describe("成片 id：取消该片全部进行中的渲染"),
        renderId: z.string().min(1).optional().describe("单次渲染 id：取消这一次渲染"),
        userId: userIdArg,
      },
    },
    async (args) => {
      if (args.filmId === undefined && args.renderId === undefined) {
        return fail("需要提供 filmId 或 renderId");
      }
      if (args.filmId !== undefined && args.renderId !== undefined) {
        return fail("filmId 与 renderId 只能二选一");
      }
      return callExecutor(executor, (exec) =>
        exec.cancel({
          filmId: args.filmId,
          renderId: args.renderId,
          userId: args.userId,
        }),
      );
    },
  );

  server.registerTool(
    "codefilm_get_film",
    {
      title: "取代码成片结果与各镜采用版本",
      description:
        "返回成片地址 finalVideo、磁盘路径 path 与各镜采用版本（有 adopted 指针取采用版，否则回落最近成功版；逐镜含 renderId / outputUrl / status / adopted / fallback）。用 codefilm_get_status 等到完成后调用即可拿到 mp4 路径。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        filmId: z.string().min(1).describe("成片 id（来自 codefilm_start_render）"),
        userId: userIdArg,
      },
    },
    (args) =>
      callExecutor(executor, (exec) => exec.getFilm({ filmId: args.filmId, userId: args.userId })),
  );
}
