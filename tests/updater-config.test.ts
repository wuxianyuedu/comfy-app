/**
 * 应用更新通道配置判据（FR-MC-04）：公钥 / HTTPS 清单地址 / 签名产物开关三者同时落地，
 * 且生产覆盖关闭签名时仍能打包（无签名私钥的构建不把整条桌包链打死）。
 */
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("应用更新通道配置", () => {
  const confText = read("src-tauri/tauri.conf.json");

  it("endpoints 为 HTTPS 清单地址；pubkey 是有效 minisign 公钥；不开明文传输", () => {
    expect(() => {
      JSON.parse(confText);
    }).not.toThrow();
    expect(confText).toContain(
      "https://github.com/wuxianyuedu/comfy-app/releases/download/nightly/latest.json",
    );
    expect(confText).not.toContain('"endpoints": []');
    const pubkey = /"pubkey":\s*"(?<key>[^"]+)"/u.exec(confText)?.groups?.["key"] ?? "";
    expect(pubkey).not.toBe("");
    const decoded = Buffer.from(pubkey, "base64").toString("utf8");
    expect(decoded).toContain("untrusted comment: minisign public key");
    expect(decoded).not.toContain("secret key");
    expect(confText).toContain('"requireSignedVersion": true');
  });

  it("bundle.createUpdaterArtifacts 开启；workflow 缺签名私钥直接失败，不再关产签降级", () => {
    expect(confText).toContain('"createUpdaterArtifacts": true');
    expect(read("src-tauri/tauri.updater-off.conf.json")).toContain(
      '"createUpdaterArtifacts": false',
    );
    const workflow = read(".github/workflows/package-desktop.yml");
    expect(workflow).toContain("TAURI_SIGNING_PRIVATE_KEY");
    expect(workflow).toContain("scripts/build/update-manifest.mjs");
    expect(workflow).toContain("latest.json");
    expect(workflow).not.toContain("tauri.updater-off.conf.json");
    expect(workflow).not.toContain("本次关闭更新产物签名");
  });

  it("缺签名私钥不会执行 nightly 发布：签名步骤硬失败，上传前逐个校验 .sig", () => {
    const workflow = read(".github/workflows/package-desktop.yml");
    const signingBlock = workflow.slice(
      workflow.indexOf("id: updater-signing"),
      workflow.indexOf("计算并写入本次发布版本"),
    );
    expect(signingBlock).toContain("::error::");
    expect(signingBlock).toContain("exit 1");
    expect(signingBlock).not.toContain("enabled=false");

    const buildBlock = workflow.slice(
      workflow.indexOf("桌面成品构建"),
      workflow.indexOf("上传构建分析报告"),
    );
    expect(buildBlock).toContain("pnpm tauri build");
    expect(buildBlock).not.toContain("updater-off");

    const releaseBlock = workflow.slice(
      workflow.indexOf("发布到滚动 Release"),
      workflow.indexOf("生成并发布更新清单"),
    );
    const sigGuard = releaseBlock.indexOf('if [ ! -f "${installer}.sig" ]');
    const upload = releaseBlock.indexOf("gh release upload nightly");
    expect(sigGuard).toBeGreaterThan(-1);
    expect(upload).toBeGreaterThan(sigGuard);
    expect(workflow.indexOf("id: updater-signing")).toBeLessThan(
      workflow.indexOf("- name: 发布到滚动 Release"),
    );
  });

  it("本地也能关掉产签：一键发布构建按有没有私钥补覆盖旗标，本机命令写进文档", () => {
    const ps1 = read("tools/scripts/build-all.ps1");
    expect(ps1, "一键构建没按 TAURI_SIGNING_PRIVATE_KEY 决定要不要关产签").toContain(
      "$env:TAURI_SIGNING_PRIVATE_KEY",
    );
    expect(ps1).toContain("pnpm tauri build --config src-tauri/tauri.updater-off.conf.json");
    expect(ps1).toContain("Invoke-Logged $tauriBuild");
    // 本机照着敲的那份命令表里也得有这条出口，否则「红退码 + 包其实在」还会再来一次。
    for (const doc of ["README.md", "docs/standards/build-pipeline.md"]) {
      expect(read(doc), doc).toContain("tauri.updater-off.conf.json");
    }
  });

  it("定期发布自动递增版本号并按 D7 同步三处", () => {
    const workflow = read(".github/workflows/package-desktop.yml");
    expect(workflow).toContain("scripts/build/release-version.mjs");
    expect(workflow).toContain("scripts/devtools/version-set.mjs");
    expect(workflow).toContain('if [ "$version" != "$current" ]; then');
    expect(workflow).toContain("gh release download nightly --pattern latest.json");
    expect(workflow).toContain("定期发布自动递增 patch");
  });
});
