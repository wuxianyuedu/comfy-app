// 远程源 capability 的按源收窄契约判据。
//
// 安全面在 Rust 运行期（lib.rs 的 remote_capability_* / register_remote_capability
// 及其单测）；这里钉住三件容易被改回原形的事：
// ① 静态 remote.json 自身不授予任何来源（local:false + remote.urls:[]）；
// ② 不许重新出现回环端口通配；
// ③ updater/process 只留前端实际调用的最小权限，不再用 default 整包。

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const ROOT = process.cwd();

const remoteCapabilitySchema = z.object({
  identifier: z.string(),
  local: z.boolean().optional(),
  permissions: z.array(z.string()),
  remote: z.object({ urls: z.array(z.string()).optional() }).optional(),
  windows: z.array(z.string()),
});

const parsedRemoteCapability: unknown = JSON.parse(
  readFileSync(join(ROOT, "src-tauri", "capabilities", "remote.json"), "utf8"),
);
const remoteCapability = remoteCapabilitySchema.parse(parsedRemoteCapability);
const libRs = readFileSync(join(ROOT, "src-tauri", "src", "lib.rs"), "utf8");

describe("远程 capability 按运行期精确 origin 收窄", () => {
  it("静态模板不绑定任何来源，等运行期按实际应用 URL 注入精确 origin", () => {
    expect(remoteCapability.identifier).toBe("remote-loopback");
    expect(remoteCapability.windows).toEqual(["main"]);
    expect(remoteCapability.local).toBe(false);
    expect(remoteCapability.remote?.urls).toEqual([]);
    expect(remoteCapability.remote?.urls?.every((url) => !url.includes("*"))).toBe(true);
  });

  it("updater/process 只授前端实际调用的最小权限", () => {
    expect(remoteCapability.permissions).toContain("updater:allow-check");
    expect(remoteCapability.permissions).toContain("updater:allow-download-and-install");
    expect(remoteCapability.permissions).toContain("process:allow-restart");
    expect(remoteCapability.permissions).not.toContain("updater:default");
    expect(remoteCapability.permissions).not.toContain("process:default");
  });

  it("Rust 在主导航到应用 URL 前按实际 origin 动态注册 capability", () => {
    expect(libRs).toContain('include_str!("../capabilities/remote.json")');
    expect(libRs).toContain("app.add_capability(");
    expect(libRs).toContain("parsed.origin().ascii_serialization()");
  });
});
