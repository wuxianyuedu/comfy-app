import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const entry = readFileSync(path.join(process.cwd(), "src/app/share/[token]/route.ts"), "utf8");
const download = readFileSync(
  path.join(process.cwd(), "src/app/api/share/[token]/download/route.ts"),
  "utf8",
);
const preview = readFileSync(
  path.join(process.cwd(), "src/app/api/share/[token]/preview/route.ts"),
  "utf8",
);

describe("分享访问审计记账", () => {
  it("入口只校验并重定向，不重复记录 share_accessed", () => {
    expect(entry).not.toContain("recordShareAccess");
    expect(entry).toContain("Response.redirect");
  });

  it("终端路由各自记录一次访问", () => {
    expect(download.match(/await recordShareAccess\(/g)?.length ?? 0).toBe(2); // archive + 普通文件两条分支各一次
    expect(preview.match(/await recordShareAccess\(/g)?.length ?? 0).toBe(1);
  });
});
