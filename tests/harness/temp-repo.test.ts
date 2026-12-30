import { describe, expect, it } from "vitest";

import { createTempRepo } from "./temp-repo";

describe("tests/harness temp-repo", () => {
  it("预置文件树、读写删与 dispose 清理", () => {
    const handle = createTempRepo({
      dirs: ["src"],
      files: { "src/a.ts": "export const a = 1;\n" },
      prefix: "harness-self",
    });
    try {
      expect(handle.repo.exists("package.json")).toBe(true);
      expect(JSON.parse(handle.repo.read("package.json"))).toMatchObject({
        private: true,
        type: "module",
      });
      expect(handle.repo.read("src/a.ts")).toBe("export const a = 1;\n");
      handle.repo.write("src/b.ts", "2\n");
      expect(handle.repo.exists("src/b.ts")).toBe(true);
      handle.repo.remove("src/a.ts");
      expect(handle.repo.exists("src/a.ts")).toBe(false);
      handle.repo.mkdir("empty/dir");
      expect(handle.repo.exists("empty/dir")).toBe(true);
    } finally {
      const dir = handle.repo.dir;
      handle.dispose();
      expect(handle.repo.exists("package.json")).toBe(false);
      expect(dir).toMatch(/harness-self-/);
    }
  });

  it("initGit 后可以 add / commit（隔离继承 git 环境）", () => {
    const handle = createTempRepo({ initGit: true, prefix: "harness-git" });
    try {
      handle.repo.write("README.md", "seed\n");
      handle.repo.git("add", "README.md");
      handle.repo.commit("seed");
      let error: unknown;
      try {
        handle.repo.git("rev-parse", "--verify", "HEAD");
      } catch (error_) {
        error = error_;
      }
      expect(error).toBeUndefined();
    } finally {
      handle.dispose();
    }
  });

  it("git 失败时抛错并带上 git 自己的输出", () => {
    const handle = createTempRepo({ prefix: "harness-git-fail" });
    try {
      expect(() => {
        handle.repo.git("rev-parse", "--verify", "HEAD");
      }).toThrow(/夹具里 git/);
    } finally {
      handle.dispose();
    }
  });
});
