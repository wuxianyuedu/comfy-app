import { describe, expect, it } from "vitest";

import { parseProjectType } from "./project-type";

describe("parseProjectType", () => {
  it("词表内原样返回", () => {
    expect(parseProjectType("animation")).toBe("animation");
  });

  it("词表外报错并列出可选值", () => {
    expect(() => parseProjectType("movie")).toThrow(/项目类型无效：movie/);
    expect(() => parseProjectType("movie")).toThrow(/short_video/);
    expect(() => parseProjectType("")).toThrow(/项目类型无效：（空值）/);
  });
});
