/**
 * 启动页构建链路回归：public/splash.html 是唯一源，src-tauri/splash-assets 下两份副本必须逐字一致；
 * build.rs 的编译期同步必须硬失败并原子替换，不得退化成 cargo:warning 后静默打包旧启动页。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SOURCE_REL = "public/splash.html";
const ASSET_RELS = ["src-tauri/splash-assets/splash.html", "src-tauri/splash-assets/index.html"];

describe("启动页副本与构建期同步", () => {
  it("splash-assets 下两份副本与 public/splash.html 逐字节一致", () => {
    const source = fs.readFileSync(path.join(ROOT, SOURCE_REL));
    expect(source.length).toBeGreaterThan(0);
    for (const rel of ASSET_RELS) {
      expect(fs.readFileSync(path.join(ROOT, rel)).equals(source), rel).toBe(true);
    }
  });

  it("build.rs：缺源/读写失败硬失败，临时文件 + rename 原子替换，始终声明 rerun-if-changed", () => {
    const buildRs = fs.readFileSync(path.join(ROOT, "src-tauri/build.rs"), "utf8");
    expect(buildRs).not.toContain("cargo:warning");
    expect(buildRs).toContain("cargo:rerun-if-changed=../public/splash.html");
    expect(buildRs).toContain("panic!");
    expect(buildRs).toContain("std::fs::rename");
    expect(buildRs).toMatch(/\.tmp-/u);
    expect(buildRs).toMatch(/if !src\.is_file\(\)\s*\{\s*panic!/u);
    expect(buildRs).not.toMatch(/if !src\.is_file\(\)\s*\{\s*return;/u);
    const rerunIndex = buildRs.indexOf("cargo:rerun-if-changed=../public/splash.html");
    const sourceCheck = buildRs.indexOf("if !src.is_file()");
    expect(rerunIndex).toBeGreaterThan(-1);
    expect(rerunIndex).toBeLessThan(sourceCheck);
  });
});
