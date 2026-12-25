/**
 * 更新清单生成器（FR-MC-04）：静态 latest.json 的字段、平台键、签名字段与缺件三态。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  archFromFilename,
  buildManifest,
  collectPlatformEntries,
  main,
  normalizeBaseUrl,
} from "../scripts/build/update-manifest.mjs";

const made: Array<string> = [];
let DIR = "";

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "update-manifest-"));
  made.push(dir);
  return dir;
}

function write(rel: string, body: string) {
  const abs = path.join(DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body, "utf8");
}

afterEach(() => {
  DIR = "";
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("update-manifest 清单生成", () => {
  it("从 nsis/msi 的 .sig 生成静态 latest.json，并保留 windows-x86_64 兜底键", () => {
    DIR = tempDir();
    write(
      "src-tauri/tauri.conf.json",
      JSON.stringify({ version: "0.1.1", bundle: { createUpdaterArtifacts: true } }),
    );
    write("bundle/nsis/ComfyAPP_0.1.1_x64-setup.exe", "exe");
    write("bundle/nsis/ComfyAPP_0.1.1_x64-setup.exe.sig", "SIG-NSIS\n");
    write("bundle/msi/ComfyAPP_0.1.1_x64_en-US.msi", "msi");
    write("bundle/msi/ComfyAPP_0.1.1_x64_en-US.msi.sig", "SIG-MSI\n");
    const out = path.join(DIR, "updater/latest.json");
    const logs: Array<string> = [];
    const rc = main(
      [
        "--bundle-dir",
        path.join(DIR, "bundle"),
        "--tauri-conf",
        path.join(DIR, "src-tauri/tauri.conf.json"),
        "--base-url",
        "https://github.com/wuxianyuedu/comfy-app/releases/download/nightly",
        "--out",
        out,
        "--notes",
        "0.1.1 更新",
        "--pub-date",
        "2026-12-25T00:00:00.000Z",
      ],
      { log: (line: string) => logs.push(line) },
    );
    expect(rc).toBe(0);
    const manifest: unknown = JSON.parse(fs.readFileSync(out, "utf8"));
    expect(manifest).toEqual({
      version: "0.1.1",
      notes: "0.1.1 更新",
      pub_date: "2026-12-25T00:00:00.000Z",
      platforms: {
        "windows-x86_64-nsis": {
          url: "https://github.com/wuxianyuedu/comfy-app/releases/download/nightly/ComfyAPP_0.1.1_x64-setup.exe",
          signature: "SIG-NSIS",
        },
        "windows-x86_64": {
          url: "https://github.com/wuxianyuedu/comfy-app/releases/download/nightly/ComfyAPP_0.1.1_x64-setup.exe",
          signature: "SIG-NSIS",
        },
        "windows-x86_64-msi": {
          url: "https://github.com/wuxianyuedu/comfy-app/releases/download/nightly/ComfyAPP_0.1.1_x64_en-US.msi",
          signature: "SIG-MSI",
        },
      },
    });
  });

  it("安装包存在但缺 .sig ⇒ 判失败并点名签名私钥/开关，不生成半份清单", () => {
    DIR = tempDir();
    write("src-tauri/tauri.conf.json", JSON.stringify({ version: "0.1.1" }));
    write("bundle/nsis/ComfyAPP_0.1.1_x64-setup.exe", "exe");
    const out = path.join(DIR, "updater/latest.json");
    const errors: Array<string> = [];
    const rc = main(
      [
        "--bundle-dir",
        path.join(DIR, "bundle"),
        "--tauri-conf",
        path.join(DIR, "src-tauri/tauri.conf.json"),
        "--base-url",
        "https://example.test/releases",
        "--out",
        out,
      ],
      { error: (line: string) => errors.push(line) },
    );
    expect(rc).toBe(1);
    expect(errors.join("\n")).toContain("TAURI_SIGNING_PRIVATE_KEY");
    expect(fs.existsSync(out)).toBe(false);
  });

  it("没有 Windows 签名安装包 ⇒ 失败；非 HTTPS 基址被拒", () => {
    DIR = tempDir();
    write("bundle/nsis/empty.txt", "");
    expect(() => collectPlatformEntries(path.join(DIR, "bundle"), "https://x.test")).toThrow(
      /没有找到带签名的 Windows 更新安装包/,
    );
    expect(() => normalizeBaseUrl("http://example.test/releases")).toThrow(/必须是 HTTPS/);
  });

  it("架构识别与清单字段构建保持最小契约", () => {
    expect(archFromFilename("ComfyAPP_0.1.1_x64-setup.exe")).toBe("x86_64");
    expect(archFromFilename("ComfyAPP_0.1.1_arm64-setup.exe")).toBe("aarch64");
    expect(archFromFilename("ComfyAPP_0.1.1-win.exe")).toBeNull();
    expect(
      buildManifest({
        version: "0.1.1",
        platforms: { "windows-x86_64": { signature: "s", url: "u" } },
      }),
    ).toMatchObject({ version: "0.1.1", notes: "ComfyAPP 0.1.1" });
  });
});
