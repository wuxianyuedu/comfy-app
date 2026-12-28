import { describe, expect, it } from "vitest";

import {
  errorMessage,
  errorText,
  isNetworkError,
  rawErrorDetail,
  rootErrorMessage,
  sanitizeErrorMessage,
} from "./error-message";

describe("errorMessage", () => {
  it("Error 取 message", () => {
    expect(errorMessage(new Error("炸了"), "兜底")).toBe("炸了");
  });

  it("带 message 字段的普通对象同样取出（tRPC 错误体不一定是 Error 实例）", () => {
    expect(errorMessage({ message: "网络错误" }, "兜底")).toBe("网络错误");
  });

  it("空串回落兜底——否则提示条是一片空白", () => {
    expect(errorMessage(new Error(""), "兜底")).toBe("兜底");
  });

  it("message 非字符串（数字/对象）时回落兜底", () => {
    expect(errorMessage({ message: 500 }, "兜底")).toBe("兜底");
    expect(errorMessage({ message: { code: "E" } }, "兜底")).toBe("兜底");
  });

  it("null / undefined / 原始值抛错一律回落兜底", () => {
    expect(errorMessage(null, "兜底")).toBe("兜底");
    expect(errorMessage(undefined, "兜底")).toBe("兜底");
    expect(errorMessage("boom", "兜底")).toBe("兜底");
    expect(errorMessage(0, "兜底")).toBe("兜底");
  });
});

describe("errorText（带动作前缀）", () => {
  it("动作名与详情用全角冒号拼接（分隔符只有一处定义）", () => {
    expect(errorText(new Error("连接被拒绝"), "读取配置")).toBe("读取配置：连接被拒绝");
  });

  it("详情取不到时回落默认兜底，且**动作前缀一定在**", () => {
    // 裸 `errorMessage(e, "读取配置")` 在这里会把动作名当详情，于是
    // 「读取配置：读取配置」—— 前缀分开之后这种重复不可能再出现。
    expect(errorText("boom", "读取配置")).toBe("读取配置：未知错误");
    expect(errorText("boom", "读取配置", "配置表缺失")).toBe("读取配置：配置表缺失");
  });

  it("网络层翻译照常生效（与 errorMessage 同一口径）", () => {
    const e = new Error(`Unexpected token '<', "<!DOCTYPE "...is not valid JSON`);
    expect(errorText(e, "打开 ComfyUI")).toBe(
      "打开 ComfyUI：服务返回了非预期内容（通常是应用服务正在重启或未就绪），请稍候重试",
    );
  });

  it("绕开 errorMessage 的 String(e) 是这条账要消灭的那种写法", () => {
    // 对**没有 message 的对象抛值**，String(e) 产出 "[object Object]"、
    // 对 `new Error("")` 产出 "Error"。前两者在收口后一律产出可读文案。
    expect(errorText({}, "解析")).toBe("解析：未知错误");
    expect(errorText(new Error(""), "解析")).not.toContain("Error");
    expect(errorText({ code: "E" }, "解析")).not.toContain("[object Object]");
  });
});

describe("网络层报错翻译", () => {
  it("JSON 解析失败翻译成可读文案（ISSUE #220 设置页报错原文）", () => {
    const e = new Error(`Unexpected token '<', "<!DOCTYPE "...is not valid JSON`);
    expect(errorMessage(e, "加载失败")).toBe(
      "服务返回了非预期内容（通常是应用服务正在重启或未就绪），请稍候重试",
    );
  });

  it("**空响应**翻译成可读文案（ISSUE #5450：自动保存失败 / 设置页加载失败 / 工作流列表加载失败三处同一原文）", () => {
    /* 现场原文（浏览器对空正文调 `res.json()` 产出）：三处界面报的是同一句话，
     * 对用户等于没说 —— 既不知道该等还是该动。 */
    const e = new Error("Failed to execute 'json' on 'Response': Unexpected end of JSON input");
    expect(errorMessage(e, "兜底")).toBe(
      "服务返回了空响应（通常是应用服务正在重启或未就绪），请稍候重试",
    );
  });

  it("只拿到 JSON.parse 那一半的原文也认（同一个成因的另一种报错形状）", () => {
    expect(errorMessage(new Error("Unexpected end of JSON input"), "兜底")).toBe(
      "服务返回了空响应（通常是应用服务正在重启或未就绪），请稍候重试",
    );
  });

  it("带动作前缀时同样翻译（「自动保存失败：…」那一行就是 `errorText` 产出的）", () => {
    const e = new Error("Failed to execute 'json' on 'Response': Unexpected end of JSON input");
    expect(errorText(e, "自动保存失败")).toBe(
      "自动保存失败：服务返回了空响应（通常是应用服务正在重启或未就绪），请稍候重试",
    );
  });

  it("Failed to fetch 翻译成网络提示", () => {
    expect(errorMessage(new TypeError("Failed to fetch"), "兜底")).toBe(
      "网络请求失败，请检查应用服务是否正在运行",
    );
  });

  it("普通业务错误不受翻译影响，原样返回", () => {
    expect(errorMessage(new Error("模型名称已存在"), "兜底")).toBe("模型名称已存在");
  });

  it("翻译命中但配合空串仍走兜底", () => {
    expect(errorMessage(new Error(""), "兜底")).toBe("兜底");
  });
});

/* 回归 ISSUE #304：设置页只显示「请求被中断，应用服务可能正在重启」，但服务端
 * 真实报错是 `no such table: llmConfig`——用户按提示反复等重启，永远修不好。
 * 根因：tRPC 客户端在批量流式链路的失败里，顶层 message 是传输层包装
 * （`signal is aborted without reason`，React Query 重试中止上一轮请求所致），
 * 服务端原文只在 shape.message 里。取值时必须让位给服务端原文。 */
describe("tRPC 传输层包装文案让位给服务端原文", () => {
  it("顶层是 abort 包装 + shape.message 有服务端报错 → 用服务端报错", () => {
    const e = {
      name: "TRPCClientError",
      message: "signal is aborted without reason",
      shape: {
        message: "no such table: llmConfig",
        code: -32_603,
      },
      data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
    };
    expect(errorMessage(e, "兜底")).toBe("no such table: llmConfig");
  });

  it("顶层与 shape 相同时不重复取，仍走翻译", () => {
    const e = {
      message: "Failed to fetch",
      shape: { message: "Failed to fetch" },
    };
    expect(errorMessage(e, "兜底")).toBe("网络请求失败，请检查应用服务是否正在运行");
  });

  it("只有顶层 abort 包装、没有服务端原文时，翻译成可读提示", () => {
    const e = { message: "signal is aborted without reason" };
    expect(errorMessage(e, "兜底")).toBe("请求被中断，应用服务可能正在重启，请稍候重试");
  });

  it("shape 为空对象时不误取，回落顶层 message", () => {
    const e = { message: "业务校验失败", shape: {} };
    expect(errorMessage(e, "兜底")).toBe("业务校验失败");
  });
});

/* 回归 ISSUE #304：面板只留翻译后的人话，服务端原文（code / httpStatus / stack
 * 首行）全丢，排查的人拿不到根因。rawErrorDetail 负责把原文拼出来落进日志的
 * `raw` 字段，与 errorMessage 各司其职。 */
describe("rawErrorDetail 保留原始报错供排查", () => {
  it("拼出 name / message / tRPC code / httpStatus", () => {
    const e = {
      name: "TRPCClientError",
      message: "no such table: llmConfig",
      data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
    };
    const out = rawErrorDetail(e);
    expect(out).toContain("TRPCClientError");
    expect(out).toContain("no such table: llmConfig");
    expect(out).toContain("code=INTERNAL_SERVER_ERROR");
    expect(out).toContain("http=500");
  });

  it("带上 cause 的底层错误（abort 包装场景）", () => {
    const cause = new Error("signal is aborted without reason");
    cause.name = "AbortError";
    const out = rawErrorDetail({
      message: "signal is aborted without reason",
      cause,
    });
    expect(out).toContain("cause=AbortError: signal is aborted without reason");
  });

  it("stack 只取头几行，不把整份堆栈塞进日志", () => {
    const e = {
      message: "boom",
      stack: ["boom", "at a (x.ts:1:1)", "at b (y.ts:2:2)", "at c (z.ts:3:3)"].join("\n"),
    };
    const out = rawErrorDetail(e);
    // 头 3 行留在日志里，更深的帧不进（日志只需能定位入口）
    expect(out).toContain("at a (x.ts:1:1)");
    expect(out).toContain("at b (y.ts:2:2)");
    expect(out).not.toContain("at c (z.ts:3:3)");
  });

  it("超长内容截断，避免异常 payload 撑爆日志", () => {
    const out = rawErrorDetail({ message: "x".repeat(5000) }, 100);
    expect(out.length).toBeLessThanOrEqual(101);
    expect(out.endsWith("…")).toBe(true);
  });

  it("null / undefined / 无可提取信息时返回空串", () => {
    expect(rawErrorDetail(null)).toBe("");
    expect(rawErrorDetail(undefined)).toBe("");
    expect(rawErrorDetail({})).toBe("");
  });
});

describe("isNetworkError（服务不可达判据，#5697）", () => {
  it("传输层失败 = 服务不可达", () => {
    expect(isNetworkError(new Error("Failed to fetch"))).toBe(true);
    expect(isNetworkError(new Error("fetch failed"))).toBe(true);
    expect(isNetworkError(new Error("connect ECONNREFUSED 127.0.0.1:3000"))).toBe(true);
    expect(isNetworkError(new TypeError("NetworkError when attempting to fetch"))).toBe(true);
  });

  it("业务失败不算服务不可达（那该说「这次请求有问题」）", () => {
    expect(isNetworkError(new Error("no such table: llmConfig"))).toBe(false);
    expect(isNetworkError(new Error("参数不合法"))).toBe(false);
    expect(isNetworkError(null)).toBe(false);
    expect(isNetworkError("boom")).toBe(false);
  });

  it("中止 / 传输层包装不算（那一轮是被取消了，不是服务没了）", () => {
    expect(isNetworkError(new Error("signal is aborted without reason"))).toBe(false);
    expect(isNetworkError(new Error("AbortError"))).toBe(false);
  });
});

describe("sanitizeErrorMessage / rootErrorMessage（MCP 工具错误出口）", () => {
  it("抹掉 Failed query 包装、params 段与 SQL 语句", () => {
    const raw = 'Failed query: insert into "scene" (id) values (?)\nparams: sc1,sess_1';
    expect(sanitizeErrorMessage(raw, "工具执行失败")).toBe("工具执行失败");
    expect(sanitizeErrorMessage(`写剧本失败：${raw}`, "工具执行失败")).toBe("写剧本失败");
  });

  it("沿 cause 链取最底层可读原因（Drizzle 顶层 SQL 包装让位给 no such table）", () => {
    const error = new Error('Failed query: insert into "scene" (id) values (?)\nparams: sc1', {
      cause: new Error("no such table: scene"),
    });
    expect(rootErrorMessage(error, "工具执行失败")).toBe("no such table: scene");
  });

  it("cause 环不会死循环，取到最深层有内容的消息", () => {
    const first = new Error("顶层");
    const second = new Error("底层");
    Object.defineProperty(first, "cause", { value: second });
    Object.defineProperty(second, "cause", { value: first });
    expect(rootErrorMessage(first, "兜底")).toBe("底层");
  });
});
