/**
 * diag-pack（#5410）纯判据用例：参数解析、脱敏、环境读数与正文渲染。
 * 导出动作本身只做取数与落盘，判据全在这几个纯函数里，CLI 与测试共用。
 */
import { describe, expect, it } from "vitest";

import {
  buildManifest,
  nextBundlePath,
  parseDiagArgs,
  renderBundle,
  scrubText,
} from "../scripts/devtools/diag-pack.mjs";

describe("参数解析", () => {
  it("缺省 tail 与无 since / out", () => {
    expect(parseDiagArgs([])).toEqual({
      help: false,
      json: false,
      out: null,
      since: null,
      tail: 80,
    });
  });

  it("识别 since / tail / out / json", () => {
    const args = parseDiagArgs([
      "--since",
      "2026-11-30T00:00:00Z",
      "--tail",
      "12",
      "--out",
      "a.md",
      "--json",
    ]);
    expect(args.tail).toBe(12);
    expect(args.out).toBe("a.md");
    expect(args.json).toBe(true);
    expect(args.since).toBe(Date.parse("2026-11-30T00:00:00Z"));
  });

  it("未知旗标 / 缺取值 / 坏时刻直接报错", () => {
    expect(() => parseDiagArgs(["--unknown"])).toThrow("未知旗标");
    expect(() => parseDiagArgs(["--tail"])).toThrow("缺少取值");
    expect(() => parseDiagArgs(["--tail", "abc"])).toThrow("非负整数");
    expect(() => parseDiagArgs(["--since", "not-a-time"])).toThrow("可解析的时刻");
  });
});

describe("脱敏", () => {
  it("抹掉本机路径前缀与用户名", () => {
    const text = String.raw`root=G:\work\repo\src home=C:\Users\alice\x`;
    const out = scrubText(text, String.raw`G:\work\repo`, String.raw`C:\Users\alice`);
    expect(out).toContain(String.raw`<root>\src`);
    expect(out).toContain(String.raw`<home>\x`);
    expect(out).not.toContain("alice");
  });

  it("复用 CI 日志的令牌与键值形状脱敏", () => {
    /* 占位串在运行时拼出来：受跟踪的源码里不留连续令牌形状（凭据硬闸口径）。 */
    const token = `ghp_${"a".repeat(24)}`;
    const out = scrubText(`token=${token} API_KEY=secret-value`, "", "");
    expect(out).not.toContain(token);
    expect(out).not.toContain("secret-value");
    expect(out).toContain("<redacted>");
  });

  it("普通读数原样保留（脱敏不是把日志抹空）", () => {
    expect(scrubText("[INFO] 端口 3244 探活 ok", "", "")).toBe("[INFO] 端口 3244 探活 ok");
  });
});

describe("环境读数与正文", () => {
  it("运行时快照是合法 JSON 时结构化收进 manifest", () => {
    const manifest = buildManifest({
      runtimeJson: JSON.stringify({ resolvedPort: 3244, instances: { running: false } }),
      sinceMs: Date.parse("2026-11-30T00:00:00Z"),
      platform: "test-os",
      node: "v1",
    });
    expect(manifest.platform).toBe("test-os");
    expect(manifest.node).toBe("v1");
    expect(manifest.since).toBe("2026-11-30T00:00:00.000Z");
    const runtime = manifest.runtime;
    if (typeof runtime !== "object" || runtime === null || !("resolvedPort" in runtime)) {
      throw new Error("运行时快照没有按预期收进 manifest");
    }
    expect(runtime.resolvedPort).toBe(3244);
  });

  it("快照不合法时不吞、不猜，标一句说明", () => {
    const manifest = buildManifest({ runtimeJson: "not json" });
    expect(manifest.runtime).toEqual({ note: "运行时快照不是合法 JSON，按原文省略" });
  });

  it("正文按分区分段，带上环境头", () => {
    const text = renderBundle({ commit: "abc", appVersion: "1.0" }, [
      { name: "a.log", partition: "nextjs", tail: "[ERROR] boom" },
    ]);
    expect(text).toContain("# 诊断包");
    expect(text).toContain("## 环境");
    expect(text).toContain("## 日志 · nextjs（a.log）");
    expect(text).toContain("[ERROR] boom");
  });

  it("按次命名，不是固定名文件", () => {
    const a = nextBundlePath(Date.parse("2026-11-30T00:00:00Z"));
    const b = nextBundlePath(Date.parse("2026-11-30T00:00:01Z"));
    expect(a).not.toBe(b);
    expect(a).toMatch(/diag-pack-.*\.md$/);
  });
});
