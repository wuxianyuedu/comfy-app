import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const route = readFileSync(path.join(process.cwd(), "src/app/api/materials/route.ts"), "utf8");

describe("materials upload：禁止 SVG/HTML 主动内容", () => {
  it("不再把 image/svg+xml 列入上传白名单", () => {
    expect(route).not.toContain('"image/svg+xml"');
  });

  it("按扩展名拦截 SVG/HTML 等主动内容", () => {
    expect(route).toContain("BLOCKED_UPLOAD_EXT");
    expect(route).toMatch(/svgz\?/);
    expect(route).toContain("出于安全原因，SVG/HTML 等主动内容不可上传");
  });
});
