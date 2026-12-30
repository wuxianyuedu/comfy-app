/** 仓库侧内置工作流固件的只读一致性（ISSUE #5377）。 */
import { describe, expect, it } from "vitest";
import { isRecord } from "~/lib/is-record";
import firmware from "./minimax-h3-image-t2i.json";
import {
  BUILTIN_WORKFLOWS,
  builtinTimeoutMsForId,
  parseBuiltinWorkflow,
  validateBuiltinWorkflow,
  type BuiltinWorkflowSeed,
} from "./registry";
/** 清单非空守卫（noUncheckedIndexedAccess 下不靠裸下标断言）。 */
function firstSeed(): BuiltinWorkflowSeed {
  const seed = BUILTIN_WORKFLOWS[0];
  if (seed === undefined) {
    throw new Error("内置工作流固件清单为空");
  }
  return seed;
}
/** 取固件里那个 TextGenerateV2 节点的 widgets_values 数组。 */
function captionWidgets(root: unknown): Array<unknown> {
  if (
    !isRecord(root) ||
    !isRecord(root["definitions"]) ||
    !Array.isArray(root["definitions"]["subgraphs"])
  ) {
    throw new Error("固件没有子图定义");
  }
  for (const subgraph of root["definitions"]["subgraphs"]) {
    if (!isRecord(subgraph) || !Array.isArray(subgraph["nodes"])) {
      continue;
    }
    for (const node of subgraph["nodes"]) {
      if (
        isRecord(node) &&
        node["type"] === "TextGenerateV2" &&
        Array.isArray(node["widgets_values"])
      ) {
        return node["widgets_values"];
      }
    }
  }
  throw new Error("固件里没有 TextGenerateV2 节点");
}
describe("内置工作流固件", () => {
  it("固件清单非空、稳定 id / key，且整份通过一致性校验", () => {
    expect(BUILTIN_WORKFLOWS.length).toBeGreaterThan(0);
    expect(BUILTIN_WORKFLOWS.flatMap(validateBuiltinWorkflow)).toEqual([]);
    expect(firstSeed()).toMatchObject({
      id: "nm5ni3vap18nn4kmq4rc2chc",
      key: "minimax-h3-image-t2i",
      name: "image_minimax_h3_image_t2i",
    });
  });

  it("固件带着 caption 扩写 thinking 关闭的性能修复", () => {
    const copy: unknown = JSON.parse(JSON.stringify(firmware));
    const seed = parseBuiltinWorkflow(copy);
    expect(validateBuiltinWorkflow(seed)).toEqual([]);
  });

  it("四类数据随整行固件走：对外参数连线 / 模式 / 模式默认值 / RAW 原件", () => {
    const seed = firstSeed();
    if (!isRecord(seed.paramMap) || !isRecord(seed.paramMap["source"])) {
      throw new Error("固件缺少 paramMap.source");
    }
    expect(Object.keys(seed.paramMap["source"]).length).toBeGreaterThan(0);
    expect(seed.modes).toContain("T2I");
    expect(seed.defaultMode).toBe("T2I");
    if (!isRecord(seed.workflowIO)) {
      throw new Error("固件缺少 workflowIO");
    }
    expect(Object.keys(seed.workflowIO).length).toBeGreaterThan(0);
    expect(seed.key).toBe("minimax-h3-image-t2i");
  });

  it("thinking 被重新打开即判不一致；畸形固件读边界抛而非静默降级", () => {
    const broken: unknown = JSON.parse(JSON.stringify(firmware));
    if (!isRecord(broken)) {
      throw new Error("固件副本不是对象");
    }
    /* thinking 是 TextGenerateV2 的第 11 个 widget（下标 10）。 */
    captionWidgets(broken["rawJson"])[10] = true;
    expect(validateBuiltinWorkflow(parseBuiltinWorkflow(broken))).toContainEqual(
      expect.stringContaining("thinking 未关闭"),
    );
    expect(() => parseBuiltinWorkflow(null)).toThrow("不是对象");
  });

  it("没有 caption 扩写节点的固件（如 I2I 编辑类）不因 thinking 被误拦", () => {
    const copy: unknown = JSON.parse(JSON.stringify(firmware));
    const strip = (n: unknown): void => {
      if (!isRecord(n)) {
        return;
      }
      if (n["type"] === "TextGenerateV2") {
        n["type"] = "ImageEdit";
      }
      if (Array.isArray(n["nodes"])) {
        for (const child of n["nodes"]) {
          strip(child);
        }
      }
      if (isRecord(n["definitions"]) && Array.isArray(n["definitions"]["subgraphs"])) {
        for (const sub of n["definitions"]["subgraphs"]) {
          strip(sub);
        }
      }
    };
    strip(copy);
    const problems = validateBuiltinWorkflow(parseBuiltinWorkflow(copy));
    expect(problems.some((p) => p.includes("thinking 未关闭"))).toBe(false);
  });

  it("固件钉死 MiniMax H3 的独立超时，按稳定 id 可查", () => {
    expect(firstSeed().timeoutMs).toBe(900_000);
    expect(builtinTimeoutMsForId("nm5ni3vap18nn4kmq4rc2chc")).toBe(900_000);
    expect(builtinTimeoutMsForId("unknown-id")).toBeNull();
    const bad = parseBuiltinWorkflow({ ...firmware, timeoutMs: -1 });
    expect(validateBuiltinWorkflow(bad)).toContainEqual(expect.stringContaining("timeoutMs"));
  });
});
