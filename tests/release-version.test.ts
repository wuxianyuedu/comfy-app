/**
 * 定期发布版本号计算：首版直接使用当前版本；后续发布会基于上一次
 * latest.json 递增 patch（不依赖 runner 上尚未提交的源版本），人工升 minor / major
 * 时直接发布新的当前版本。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  main,
  parseReleaseVersion,
  resolveReleaseVersion,
} from "../scripts/build/release-version.mjs";

const made: Array<string> = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-version-"));
  made.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("release-version 定期发布版本号", () => {
  it("首次发布没有上一次清单时直接用当前版本", () => {
    expect(resolveReleaseVersion({ current: "0.2.0" })).toBe("0.2.0");
    expect(resolveReleaseVersion({ current: "0.2.0", previous: "" })).toBe("0.2.0");
  });

  it("已有上一次发布版本时递增 patch；源版本落后时仍在上一次版本上递增", () => {
    expect(resolveReleaseVersion({ current: "0.2.0", previous: "0.2.0" })).toBe("0.2.1");
    expect(resolveReleaseVersion({ current: "0.2.0", previous: "0.2.5" })).toBe("0.2.6");
  });

  it("人工按 D7 升到更高 minor / major 时直接发布当前版本", () => {
    expect(resolveReleaseVersion({ current: "0.3.0", previous: "0.2.5" })).toBe("0.3.0");
    expect(resolveReleaseVersion({ current: "1.0.0", previous: "0.9.9" })).toBe("1.0.0");
  });

  it("按数值比较 SemVer，不受字符串字典序影响", () => {
    expect(resolveReleaseVersion({ current: "0.2.9", previous: "0.2.10" })).toBe("0.2.11");
    expect(resolveReleaseVersion({ current: "0.2.10", previous: "0.2.9" })).toBe("0.2.10");
  });

  it("非法版本形态与缺 version 字段都报错，不静默产出错误版本", () => {
    expect(() => parseReleaseVersion("0.2", "当前版本")).toThrow(/MAJOR\.MINOR\.PATCH/);
    expect(() => resolveReleaseVersion({ current: "0.2.0", previous: "nightly" })).toThrow(
      /上一次发布版本/,
    );
  });

  it("CLI 从 tauri.conf 与上一次 latest.json 读取并只输出版本号", () => {
    const dir = tempDir();
    const tauriConf = path.join(dir, "tauri.conf.json");
    const previous = path.join(dir, "latest.json");
    fs.writeFileSync(tauriConf, JSON.stringify({ version: "0.2.0" }), "utf8");
    fs.writeFileSync(previous, JSON.stringify({ version: "0.2.0" }), "utf8");
    const logs: Array<string> = [];
    const errors: Array<string> = [];
    const rc = main(["--tauri-conf", tauriConf, "--previous", previous], {
      log: (line: string) => logs.push(line),
      error: (line: string) => errors.push(line),
    });
    expect(rc).toBe(0);
    expect(errors).toEqual([]);
    expect(logs).toEqual(["0.2.1"]);
  });

  it("缺 --previous 时 CLI 输出当前版本；读不到文件退 1", () => {
    const dir = tempDir();
    const tauriConf = path.join(dir, "tauri.conf.json");
    fs.writeFileSync(tauriConf, JSON.stringify({ version: "0.2.0" }), "utf8");
    const logs: Array<string> = [];
    expect(main(["--tauri-conf", tauriConf], { log: (line: string) => logs.push(line) })).toBe(0);
    expect(logs).toEqual(["0.2.0"]);

    const errors: Array<string> = [];
    expect(
      main(["--tauri-conf", tauriConf, "--previous", path.join(dir, "missing.json")], {
        error: (line: string) => errors.push(line),
      }),
    ).toBe(1);
    expect(errors.join("\n")).toContain("上一次发布清单");
  });
});
