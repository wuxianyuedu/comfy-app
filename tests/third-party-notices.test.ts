/**
 * 桌包第三方许可证声明（`THIRD-PARTY-NOTICES.txt`）的判据：
 *   ① 渲染确定（同一份输入两次逐字相同）—— 否则产物层的「必须有这一件」会被一次抖动弄红；
 *   ② 同一段许可证正文只印一次，正文内的版权行逐字保留（宽松许可的署名义务就在那里）；
 *   ③ 缺正文（包没带 `LICENSE*`）时不猜、不抛，照样列出包名与许可 id；
 *   ④ 产物层：`REQUIRED_PAYLOAD_FILES` 认这一件、两层顶层白名单同批放行、生成器与文件名同源。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { writePlaywrightBrowsersJson } from "./helpers/playwright-core-fixture";

import {
  NOTICES_FILE_NAME,
  collectCargoNotices,
  collectNpmNotices,
  renderNotices,
  writeThirdPartyNotices,
} from "../scripts/build/third-party-notices.mjs";

type Checker = {
  checkDir: (dir: string, label: string) => boolean;
  REQUIRED_HOST_FILES: Array<string>;
  REQUIRED_PAYLOAD_FILES: Array<string>;
};

/** 导出面守卫（与 tests/dist-artifact-hygiene.test.ts 同形）：形状变了就当场抛，不硬断言。 */
function isChecker(value: unknown): value is Checker {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "checkDir" in value &&
    typeof value.checkDir === "function" &&
    "REQUIRED_HOST_FILES" in value &&
    Array.isArray(value.REQUIRED_HOST_FILES) &&
    "REQUIRED_PAYLOAD_FILES" in value &&
    Array.isArray(value.REQUIRED_PAYLOAD_FILES)
  );
}

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const MIT = "MIT License\n\nCopyright (c) 2024 Alice\nPermission is hereby granted...\n";
const APACHE = "Apache License\nVersion 2.0, January 2004\n";

describe("notices 渲染", () => {
  it("同一份输入两次生成逐字相同（可复现）", () => {
    const input = {
      cargo: [{ license: "MIT", name: "serde", version: "1.0.228" }],
      npm: [
        { license: "MIT", name: "b", text: MIT, version: "1.0.0" },
        { license: "Apache-2.0", name: "a", text: APACHE, version: "2.0.0" },
      ],
    };
    expect(renderNotices(input)).toBe(renderNotices(input));
  });

  it("同一段正文只印一次，正文里的版权行逐字保留", () => {
    const text = renderNotices({
      cargo: [],
      npm: [
        { license: "MIT", name: "a", text: MIT, version: "1.0.0" },
        { license: "MIT", name: "b", text: MIT, version: "2.0.0" },
      ],
    });
    expect(text.split("Copyright (c) 2024 Alice")).toHaveLength(2);
    expect(text).toContain("applies to: a@1.0.0, b@2.0.0");
    expect(text).toContain("distinct license texts: 1");
    expect(text).toContain("- a@1.0.0 — MIT");
  });

  it("缺许可证正文的包照样列出（不猜、不抛），不编正文", () => {
    const text = renderNotices({
      cargo: [],
      npm: [{ license: "UNKNOWN", name: "no-text", text: null, version: "0.1.0" }],
    });
    expect(text).toContain("- no-text@0.1.0 — UNKNOWN");
    expect(text).toContain("distinct license texts: 0");
  });

  it("Rust 侧条目按名字 + 版本排序，且带上许可 id", () => {
    const text = renderNotices({
      cargo: [
        { license: "MIT", name: "z", version: "1.0.0" },
        { license: "Apache-2.0", name: "a", version: "2.0.0" },
      ],
      npm: [],
    });
    expect(text.indexOf("- a@2.0.0")).toBeLessThan(text.indexOf("- z@1.0.0"));
    expect(text).toContain("- z@1.0.0 — MIT");
  });
});

describe("notices 采集（真仓库）", () => {
  it("npm 生产依赖有条目、有正文，且按 name@version 有序", () => {
    const rows = collectNpmNotices();
    expect(rows.length, "npm 生产依赖采集为空 —— 采集面坏了").toBeGreaterThan(0);
    const withText = rows.filter((row) => row.text !== null);
    expect(withText.length, "一份许可证正文都没读到 —— 读盘口径坏了").toBeGreaterThan(0);
    expect(withText.some((row) => row.text?.includes("Copyright"))).toBe(true);
    const keys = rows.map((row) => `${row.name}@${row.version}`);
    expect([...keys].sort()).toEqual(keys);
  });

  it("Cargo.lock 的 registry 包被收到（许可 id 读不到时如实标 unknown）", () => {
    const rows = collectCargoNotices();
    expect(rows.length, "Cargo.lock 采不到包 —— 解析面坏了").toBeGreaterThan(0);
    expect(rows.every((row) => row.license !== "")).toBe(true);
  });

  it("写盘写出的是同名文件，字节数与返回值一致", () => {
    const dir = mkdtempSync(join(tmpdir(), "comfyapp-notices-"));
    try {
      const written = writeThirdPartyNotices(dir);
      const text = readFileSync(join(dir, NOTICES_FILE_NAME), "utf8");
      expect(written.path).toBe(join(dir, NOTICES_FILE_NAME));
      expect(written.bytes).toBe(text.length);
      expect(text.startsWith("Comfy APP — Third-party notices")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("产物层接线", () => {
  it("REQUIRED_PAYLOAD_FILES 认这一件，两份顶层白名单同批放行", () => {
    const checker = read("scripts/gates/check-standalone-contents.cjs");
    expect(checker).toContain(`"${NOTICES_FILE_NAME}"`);
    const staticAllow = read("scripts/standalone-private-inputs.mjs");
    expect(staticAllow).toContain(`"${NOTICES_FILE_NAME}"`);
  });

  it("build-desktop 的装配断言点名它，且 §第三方声明 真的写它", () => {
    const bd = read("scripts/build-desktop.mjs");
    expect(bd).toContain(`"${NOTICES_FILE_NAME}"`);
    expect(bd).toContain("writeThirdPartyNotices(staticDir)");
    expect(bd).toContain('progress.step("2.3b 第三方声明")');
  });

  it("产物判据在缺这一件时点名它（不是只写在清单里）", () => {
    /* 行为判据：拿一份齐件的 static 桩，删掉 notices 再 checkDir 必须报缺件。 */
    const dir = mkdtempSync(join(tmpdir(), "comfyapp-notices-req-"));
    const lines: Array<string> = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation((...args: Array<unknown>) => {
      lines.push(args.join(" "));
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation((...args: Array<unknown>) => {
      lines.push(args.join(" "));
    });
    try {
      const loaded: unknown = createRequire(import.meta.url)(
        "../scripts/gates/check-standalone-contents.cjs",
      );
      if (!isChecker(loaded)) {
        throw new Error("check-standalone-contents.cjs 导出形状变了 —— 重读该脚本再改这份守卫");
      }
      const checker = loaded;
      writeFileSync(join(dir, "server.js"), "// entry");
      for (const rel of [...checker.REQUIRED_HOST_FILES, ...checker.REQUIRED_PAYLOAD_FILES]) {
        const abs = join(dir, rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, "// stub");
      }
      // 运行时脚本三件（缺件那一条也要过；夹具与 dist-artifact-hygiene 的铺法同源）
      mkdirSync(join(dir, "node_modules", "next", "dist", "compiled", "next-server"), {
        recursive: true,
      });
      for (const name of [
        "app-route-turbo.runtime.prod.js",
        "app-page-turbo.runtime.prod.js",
        "pages-turbo.runtime.prod.js",
      ]) {
        writeFileSync(
          join(dir, "node_modules", "next", "dist", "compiled", "next-server", name),
          "runtime",
        );
      }
      writePlaywrightBrowsersJson(dir);
      expect(checker.checkDir(dir, "static")).toBe(false);

      rmSync(join(dir, NOTICES_FILE_NAME));
      lines.length = 0;
      expect(checker.checkDir(dir, "static")).toBe(true);
      expect(lines.join(" ")).toContain(NOTICES_FILE_NAME);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
