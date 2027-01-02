import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { stripComments } from "./helpers/strip-comments";

const ROOT = process.cwd();

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("安装态单实例身份锚点", () => {
  it("安装态 standalone 不被 cwd 检出劫持：项目根不再用 cwd 上溯，身份锚定 exe 目录", () => {
    const source = read("src-tauri/src/lib.rs");
    const start = source.indexOf("fn resolve_project_root()");
    expect(start).toBeGreaterThan(-1);
    const rest = source.slice(start);
    const closer = rest.indexOf("\n}\n");
    expect(closer).toBeGreaterThan(0);
    const body = rest.slice(0, closer);
    expect(body).not.toContain("current_dir");
    expect(source).toContain("fn find_project_root_from_env_and_exe");
    expect(source).toContain("installed_standalone_layout");

    const single = stripComments(read("src-tauri/src/single_instance.rs"));
    expect(single).toContain("fn installed_standalone_layout");
    expect(single).toContain("fn identity_root_from");
    expect(single).toMatch(/fn identity_root\(\)[\s\S]{0,300}current_exe/);
    expect(single).not.toMatch(/fn identity_root\(\)[\s\S]{0,300}current_dir/);
    expect(single).toContain("is_installed_standalone_layout");
  });

  it("POSIX 单实例使用原子 flock 锁与 Unix socket 唤起，不再使用 SIGUSR1", () => {
    const code = stripComments(read("src-tauri/src/single_instance.rs"));
    expect(code).not.toContain("SIGUSR1");
    expect(code).not.toContain("libc::kill");
    expect(code).not.toContain("sigaction");
    expect(code).toContain("fn try_acquire_instance_lock");
    expect(code).toContain("libc::flock");
    expect(code).toContain("LOCK_EX");
    expect(code).toContain("UnixListener::bind");
    expect(code).toContain("UnixStream::connect");
    expect(code).toContain("static INSTANCE_LOCK");
  });
});
