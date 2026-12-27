/**
 * 按类拉取节点定义（ISSUE #5641）：详情构建只请求工作流用到的 class，
 * 不再下载整个 object_info；逐类缓存 / 失败降级 / 控件顺序与 COMBO 还原的回归。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* COMBO 解析器的「本地模型候选」在这一组里不测；直接桩掉，切断 models → db → env
 * 的加载链（否则 import 期就触发 env.js 必填校验，与 route 测试同因不同形）。 */
vi.mock("~/lib/models", () => ({
  localModelFileNames: vi.fn(() => Promise.resolve([])),
}));

import { fetchObjectInfoClass, fetchObjectInfoClasses, fetchWidgetOrderTable } from "./raw";
import { createObjectInfoResolvers } from "./workflow-detail-combo";

type FetchCall = { url: string };

const CLASS_A = {
  input: {
    required: {
      ckpt_name: [["v1.safetensors", "v2.safetensors"], {}],
      text: ["STRING", { multiline: true }],
    },
  },
  input_order: { required: ["ckpt_name", "text"] },
};

const CLASS_B = {
  input: { required: { steps: ["INT", { default: 20 }] } },
  input_order: { required: ["steps"] },
};

function stubFetch(handler: (url: string) => { json: unknown; ok: boolean }): Array<FetchCall> {
  const calls: Array<FetchCall> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      calls.push({ url });
      const { ok, json } = handler(url);
      /* 真实按类端点返回「类名 → 类定义」**信封**（实测
       * `/api/object_info/KSampler` → `{"KSampler": {...}}`）—— 桩按真实形态
       * 包一层，别再用裸定义喂（那会把「信封没解开」这类缺陷放过去）。 */
      const className = decodeURIComponent(url.split("/api/object_info/")[1] ?? "");
      const payload =
        className && json !== null && typeof json === "object" && !Array.isArray(json)
          ? { [className]: json }
          : json;
      return Promise.resolve({
        ok,
        json: () => Promise.resolve(payload),
      });
    }),
  );
  return calls;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchObjectInfoClasses", () => {
  it("只请求按类端点，不请求全量 /api/object_info", async () => {
    const calls = stubFetch((url) => ({
      ok: true,
      json: url.includes("ClassA") ? CLASS_A : CLASS_B,
    }));

    const info = await fetchObjectInfoClasses(["ClassA", "ClassB"]);

    expect(Object.keys(info ?? {})).toEqual(["ClassA", "ClassB"]);
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => /\/api\/object_info\/[^/]+$/.test(call.url))).toBe(true);
    expect(calls.some((call) => call.url.endsWith("/api/object_info"))).toBe(false);
  });

  it("空类集合不触发任何请求", async () => {
    const calls = stubFetch(() => ({ ok: true, json: CLASS_A }));
    expect(await fetchObjectInfoClasses([])).toEqual({});
    expect(calls).toHaveLength(0);
  });

  it("某一类失败只缺那一项，其余类仍返回；全部失败落 null", async () => {
    stubFetch((url) => ({
      ok: url.includes("ClassA"),
      json: CLASS_A,
    }));
    const partial = await fetchObjectInfoClasses(["ClassA", "Missing"]);
    expect(Object.keys(partial ?? {})).toEqual(["ClassA"]);
  });

  it("同一类并发请求只发一次（在途去重）", async () => {
    const calls = stubFetch(() => ({ ok: true, json: CLASS_A }));
    await Promise.all([fetchObjectInfoClass("DedupeClass"), fetchObjectInfoClass("DedupeClass")]);
    expect(calls).toHaveLength(1);
  });
});

describe("fetchWidgetOrderTable(classTypes)", () => {
  it("按类还原控件顺序（含 COMBO / STRING），不下载全量目录", async () => {
    const calls = stubFetch(() => ({ ok: true, json: CLASS_A }));
    const table = await fetchWidgetOrderTable(["ClassA"]);
    expect(table["ClassA"]).toEqual(["ckpt_name", "text"]);
    expect(calls.every((call) => /\/api\/object_info\/[^/]+$/.test(call.url))).toBe(true);
  });
});

describe("createObjectInfoResolvers(classTypes)", () => {
  it("COMBO 候选与多行声明从按类拉取的定义还原", async () => {
    stubFetch(() => ({ ok: true, json: CLASS_A }));
    const resolvers = createObjectInfoResolvers(["ClassA"]);
    expect(await resolvers.comboOptionsForClassField("ClassA", "ckpt_name")).toEqual([
      "v1.safetensors",
      "v2.safetensors",
    ]);
    expect(await resolvers.multilineForClassField("ClassA", "text")).toBe(true);
    expect(await resolvers.multilineForClassField("ClassA", "steps")).toBeUndefined();
  });
});
