/**
 * tests/harness/temp-repo.ts — 临时文件树 / git 仓库的通用测试脚手架。
 *
 * 给单测与集成用例造隔离的文件系统与 git 状态：目录落系统临时区、默认带最小
 * `package.json` 包边界标记防止模块解析向上捡到宿主仓库、git 子进程统一经
 * `gitSandboxEnv()` 剥离继承的 `GIT_DIR` / 平台改动面变量并注入禁签名身份。
 * 收尾显式交给调用方（fixture 或 `try/finally`），不让临时目录留在磁盘上。
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { gitSandboxEnv } from "../helpers/git-sandbox-env";

/** 通用临时仓库的默认包边界标记：与真仓库同形（`type: module`）且是 oxfmt 的规范 JSON 形态。 */
export const DEFAULT_TEMP_REPO_PACKAGE_MARKER = `{
  "name": "temp-repo",
  "private": true,
  "type": "module"
}
`;

export type TempRepo = {
  /** 在临时仓库里造一次提交（只做 commit，不替调用点 `git add`）。 */
  commit: (message: string) => void;
  /** 临时仓库根的绝对路径。 */
  dir: string;
  /** 工作区里这个相对路径在不在。 */
  exists: (rel: string) => boolean;
  /** 在临时仓库里跑一次 git（`cwd` 已指向它）。 */
  git: (...args: Array<string>) => void;
  /** 建一个空目录（自动建父目录）。 */
  mkdir: (rel: string) => void;
  /** 读回文件内容。 */
  read: (rel: string) => string;
  /** 删除文件或目录。 */
  remove: (rel: string) => void;
  /** 写一个文件（自动建父目录）。 */
  write: (rel: string, content: string) => void;
};

export type TempRepoOptions = {
  /** 预建的空目录（仓库相对路径）。 */
  dirs?: Array<string> | undefined;
  /** 预置文件（仓库相对路径 → 内容）。 */
  files?: Record<string, string> | undefined;
  /** 建好后立刻 `git init -q`（需要提交能力的用例再自行 add / commit）。 */
  initGit?: boolean | undefined;
  /** 包边界标记；`false` 表示不落盘；缺省为 {@link DEFAULT_TEMP_REPO_PACKAGE_MARKER}。 */
  packageMarker?: string | false | undefined;
  /** 临时目录前缀；缺省 `temp-repo`。 */
  prefix?: string | undefined;
};

export type TempRepoHandle = {
  dispose: () => void;
  repo: TempRepo;
};

function runGit(dir: string, args: Array<string>): void {
  try {
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: gitSandboxEnv(),
    });
  } catch (error) {
    /* 失败形状按字段读（B5 清账）：status / stderr / stdout 缺省当「没给」。 */
    const e: { status?: unknown; stderr?: unknown; stdout?: unknown } =
      typeof error === "object" && error !== null ? error : {};
    const status = typeof e.status === "number" ? e.status : "?";
    const text =
      (typeof e.stderr === "string"
        ? e.stderr
        : typeof e.stdout === "string"
          ? e.stdout
          : ""
      ).trim() || "git 没有输出";
    throw new Error(`夹具里 git ${args.join(" ")} 失败（cwd=${dir}，退出码 ${status}）：${text}`, {
      cause: error,
    });
  }
}

/**
 * 建一个隔离的临时仓库 / 文件树。
 *
 * 默认带 `package.json` 包边界标记；需要 `git` 时传 `initGit: true`。
 * 调用方负责在收尾调用 `dispose()`（或交给 vitest fixture 代管）。
 */
export function createTempRepo(options: TempRepoOptions = {}): TempRepoHandle {
  const prefix = options.prefix ?? "temp-repo";
  const root = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
  const abs = (rel: string): string => path.join(root, rel);
  const put = (rel: string, content: string): void => {
    mkdirSync(path.dirname(abs(rel)), { recursive: true });
    writeFileSync(abs(rel), content);
  };

  if (options.packageMarker !== false) {
    writeFileSync(abs("package.json"), options.packageMarker ?? DEFAULT_TEMP_REPO_PACKAGE_MARKER);
  }
  for (const dir of options.dirs ?? []) {
    mkdirSync(abs(dir), { recursive: true });
  }
  for (const [rel, content] of Object.entries(options.files ?? {})) {
    put(rel, content);
  }

  const repo: TempRepo = {
    dir: root,
    write: put,
    mkdir: (rel) => {
      mkdirSync(abs(rel), { recursive: true });
    },
    remove: (rel) => {
      rmSync(abs(rel), { recursive: true, force: true });
    },
    read: (rel) => readFileSync(abs(rel), "utf8"),
    exists: (rel) => existsSync(abs(rel)),
    git: (...args) => {
      runGit(root, args);
    },
    commit: (message) => {
      runGit(root, ["commit", "-qm", message]);
    },
  };

  if (options.initGit) {
    repo.git("init", "-q");
  }

  return {
    repo,
    dispose: () => {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
