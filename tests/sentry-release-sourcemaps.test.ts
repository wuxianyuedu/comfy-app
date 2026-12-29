/**
 * Sentry release / source map 上传与产物卫生判据（P0-4 / 台账 7162）。
 *
 * 钉住三件事：
 *   ① `next.config.js` 用 `withSentryConfig` 包装，release 取 git sha（非 package.json 的
 *      version），无 token 时上传链 no-op、有 token 时上传后删 .map；
 *   ② `stripSourceMaps` 按后缀兜底删 .map（防跳过上传或删漏时 .map 随桌包出厂）；
 *   ③ `SENTRY_AUTH_TOKEN` / `SENTRY_ORG` / `SENTRY_PROJECT` 只在 .env.example 声明空位、
 *      不入库（硬规则 17）。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const made: Array<string> = [];
afterAll(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("next.config.js 的 withSentryConfig 包装", () => {
  it("无 auth token 时上传链 no-op；有 token 时上传后删 .map；release 取 git sha", () => {
    const src = read("next.config.js");
    expect(src).toContain('import { withSentryConfig } from "@sentry/nextjs/config"');
    expect(src).toContain("export default withSentryConfig(config,");
    /* release 恒取 git sha（SDK 的 getGitRevision() = git rev-parse HEAD），不取 version。 */
    expect(src).toContain("release: { create: sentryUploadEnabled }");
    expect(src).not.toMatch(/release:\s*.*package\.json/);
    /* token 只从 env 读，org/project 走 env、不写死密钥。 */
    expect(src).toMatch(/process\.env(?:\.SENTRY_AUTH_TOKEN|\["SENTRY_AUTH_TOKEN"\])/);
    expect(src).toMatch(/process\.env(?:\.SENTRY_ORG|\["SENTRY_ORG"\])/);
    expect(src).toMatch(/process\.env(?:\.SENTRY_PROJECT|\["SENTRY_PROJECT"\])/);
    expect(src).toContain("disable: !sentryUploadEnabled");
    expect(src).toContain("deleteSourcemapsAfterUpload: true");
  });

  it("SENTRY_AUTH_TOKEN / ORG / PROJECT 在 .env.example 声明空位（不入库真值）", () => {
    const example = read(".env.example");
    expect(example).toMatch(/^SENTRY_AUTH_TOKEN=""/mu);
    expect(example).toMatch(/^SENTRY_ORG="[^"]*"/mu);
    expect(example).toMatch(/^SENTRY_PROJECT="[^"]*"/mu);
  });
});

describe("stripSourceMaps：.map 不随分发包出厂", () => {
  it("递归删掉 static 下各层的 .map，保留 .js / .css", async () => {
    const { stripSourceMaps } = await import("../scripts/build/standalone-dev-artifacts.mjs");
    const dir = mkdtempSync(path.join(tmpdir(), "sentry-maps-"));
    made.push(dir);
    const chunks = path.join(dir, ".next", "static", "chunks");
    mkdirSync(chunks, { recursive: true });
    writeFileSync(path.join(chunks, "app.js"), "console.log(1)", "utf8");
    writeFileSync(path.join(chunks, "app.js.map"), '{"sources":[]}', "utf8");
    writeFileSync(path.join(dir, "style.css.map"), "{}", "utf8");

    const removed = stripSourceMaps(dir);
    expect(removed).toContain(".next/static/chunks/app.js.map");
    expect(removed).toContain("style.css.map");
    expect(existsSync(path.join(chunks, "app.js.map"))).toBe(false);
    expect(existsSync(path.join(chunks, "app.js"))).toBe(true);
  });

  it("stripDevArtifacts 合并删 .map（build-desktop 走它，无需改主流程）", async () => {
    const { stripDevArtifacts } = await import("../scripts/standalone-private-inputs.mjs");
    const dir = mkdtempSync(path.join(tmpdir(), "sentry-devmaps-"));
    made.push(dir);
    mkdirSync(path.join(dir, ".next", "static", "chunks"), { recursive: true });
    writeFileSync(path.join(dir, ".next", "static", "chunks", "app.js.map"), "{}", "utf8");
    const removed = stripDevArtifacts(dir);
    expect(removed.some((n) => n.includes("source map 剔除"))).toBe(true);
    expect(existsSync(path.join(dir, ".next", "static", "chunks", "app.js.map"))).toBe(false);
  });
});
