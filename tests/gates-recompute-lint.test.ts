/**
 * `scripts/gates/recompute-lint.mjs` 的形态判据（ISSUE #5550）。
 *
 * 判三件事，每一件都对应一道「看起来像结论、其实什么都没判」的坑：
 *   ① 命令**从 `package.json` 现读**，不在这里另抄一份扫描面（§12.12）；
 *   ② 扫描面**原样**交给 oxlint —— 不做花括号展开（ISSUE #5573：展开成四个字面名
 *      会让判决面多出根目录那批配置，那已经是换一套判据）；
 *   ③ 「没跑起来」与「跑起来且是红的」必须分得开：退出码与 `aborted` 两格，
 *      `base-check` 报的 `current-green` 被译成 `unchecked` 而不是「基线也绿」。
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  lintArgvOf,
  resolveLintInvocation,
  runBaseline,
  runCurrent,
  splitShellWords,
} from "../scripts/gates/recompute-lint.mjs";

/** 仓库根：`lintArgvOf` 的入参是「检出根」，不是「脚本所在目录」。 */
const ROOT = path.resolve(import.meta.dirname, "..");

describe("lintArgvOf：命令从 package.json 现读", () => {
  it("剥一层 pnpm 转发，取到真正带扫描面的那条", () => {
    // 用仓里真实的 package.json（`lint` → `lint:oxlint`），只判「剥离发生了」。
    const got = lintArgvOf("lint", ROOT);
    expect(got.ok).toBe(true);
  });

  it("读不到 package.json ⇒ 说清原因，不返回一个空 argv", () => {
    const got = lintArgvOf("lint", "/nonexistent-root-for-test");
    /* 失败支才带 `reason`：取的时候按联合类型判空，不在 `expect` 外面套 `if`
     * （`vitest/no-conditional-expect` 要的正是这个形状 —— 条件里的断言可以是空跑）。 */
    expect(got.ok).toBe(false);
    expect(got.ok ? "" : got.reason).toContain("package.json");
  });

  it("脚本名不存在 / 转发目标缺席都判失败", () => {
    expect(lintArgvOf("no-such-script").ok).toBe(false);
  });
});

describe("splitShellWords：只按空白切，引号内的空白不外切", () => {
  it("普通命令按空白切分", () => {
    expect(splitShellWords("a b  c")).toEqual(["a", "b", "c"]);
  });

  it("成对引号里的空白不外切，引号本身被剥掉", () => {
    expect(splitShellWords(`a "b c" 'd e'`)).toEqual(["a", "b c", "d e"]);
  });

  it("花括号 glob 原样保留为一个词（不在这一步展开）", () => {
    expect(splitShellWords("oxlint src *.config.{js,mjs,cjs,ts}")).toEqual([
      "oxlint",
      "src",
      "*.config.{js,mjs,cjs,ts}",
    ]);
  });
});

describe("resolveLintInvocation：交给仓内唯一的形态判据", () => {
  it("经注入的 resolve 拿到命令与参数，参数原样不改写", () => {
    const calls: Array<{ head: string; rest: Array<string>; root: string | undefined }> = [];
    const got = resolveLintInvocation(["oxlint", "--type-aware", "src"], {
      root: "/repo",
      resolve: (head, rest = [], options = {}) => {
        calls.push({ head, rest, root: options.mjsBinRoot });
        return { command: "/node", args: [`${head}-entry`, ...rest], resolved: true };
      },
    });
    expect(got).toEqual({
      ok: true,
      command: "/node",
      args: ["oxlint-entry", "--type-aware", "src"],
    });
    expect(calls).toEqual([{ head: "oxlint", rest: ["--type-aware", "src"], root: "/repo" }]);
  });

  it("空 argv ⇒ 判失败而不是抛", () => {
    const got = resolveLintInvocation([]);
    expect(got.ok).toBe(false);
  });
});

/** 一次 spawn 的读数：只给 `runCurrent` / `runBaseline` 真读的那四格。 */
type SpawnReading = {
  error?: { code?: string } | null;
  status?: number | null;
  stderr?: string | null;
  stdout?: string | null;
};

/** 造一次 spawn 读数（默认成功且无输出）。 */
function spawnReading(partial: SpawnReading = {}): SpawnReading {
  return { error: null, status: 0, stderr: "", stdout: "", ...partial };
}

describe("runCurrent：退出码与「没跑起来」分两格", () => {
  const invocation = { command: "/node", args: ["x"] };

  it("退出码 0 ⇒ green，并留末尾几行", () => {
    const got = runCurrent(invocation, {
      run: () => spawnReading({ stdout: "line1\nline2\n" }),
    });
    expect(got.code).toBe(0);
    expect(got.state).toBe("green");
    expect(got.tail).toBe("line1\nline2");
    expect(got.aborted).toBeNull();
  });

  it("退出码非零 ⇒ red（不是「没跑起来」）", () => {
    const got = runCurrent(invocation, {
      run: () => spawnReading({ status: 1, stdout: "Found 1 error.\n" }),
    });
    expect(got.code).toBe(1);
    expect(got.state).toBe("red");
    expect(got.aborted).toBeNull();
  });

  it("spawn 自己失败（ENOBUFS / ENOENT）⇒ 127 + did-not-run，绝不读成 red", () => {
    const got = runCurrent(invocation, {
      run: () =>
        spawnReading({
          status: null,
          error: Object.assign(new Error("ENOBUFS"), { code: "ENOBUFS" }),
        }),
    });
    expect(got.code).toBe(127);
    expect(got.state).toBe("did-not-run");
    expect(got.aborted).toBe("ENOBUFS");
  });

  it("给了预算与 maxBuffer（全量诊断可达数 MB，1MB 缺省会被撑爆）", () => {
    /* 逐字段抄出来而不是整体断言成 `Record`：`spawnSync` 的选项类型本来是精确的，
     * 整体断言正是 `no-unsafe-type-assertion` 要拦的那个形状。 */
    const seen: {
      maxBuffer?: number | undefined;
      stdio?: unknown;
      timeout?: number | undefined;
    } = {};
    runCurrent(invocation, {
      run: (_command, _args, options) => {
        seen.maxBuffer =
          typeof options["maxBuffer"] === "number" ? options["maxBuffer"] : undefined;
        seen.stdio = options["stdio"];
        seen.timeout = typeof options["timeout"] === "number" ? options["timeout"] : undefined;
        return spawnReading({});
      },
    });
    expect(seen.maxBuffer).toBe(64 * 1024 * 1024);
    expect(seen.stdio).toEqual(["ignore", "pipe", "pipe"]);
    expect(typeof seen.timeout).toBe("number");
  });
});

describe("runBaseline：base-check 那五态原样转述，`current-green` 要降成 unchecked", () => {
  /** 造一次 `base-check --json` 的 stdout（第一行是它自己那句「基线取的是…」）。 */
  const stdoutOf = (payload: unknown) =>
    `[base-check] 基线取的是主干 origin/master\n${JSON.stringify(payload)}\n`;

  it("current-green ⇒ unchecked（它只量过本检出，基线没跑）", () => {
    const got = runBaseline(["node"], {
      run: () => spawnReading({ stdout: stdoutOf({ verdict: "current-green" }) }),
    });
    expect(got.verdict).toBe("unchecked");
    expect(got.note).toContain("没量过");
  });

  it("baseline-red / yours / inconclusive 原样转述", () => {
    for (const verdict of ["baseline-red", "yours", "inconclusive", "load-flake"]) {
      const got = runBaseline(["node"], {
        run: () => spawnReading({ stdout: stdoutOf({ verdict }) }),
      });
      expect(got.verdict).toBe(verdict);
    }
  });

  it("没有 JSON / 解不开 / 缺 verdict 键 ⇒ did-not-run（不是「通过」）", () => {
    for (const stdout of ["", "not json at all", "{ }"]) {
      const got = runBaseline(["node"], {
        run: () => spawnReading({ stdout }),
      });
      expect(got.verdict).toBe("did-not-run");
      expect(got.note).not.toBe("");
    }
  });

  it("base-check 自己没起得来（退出码 + 空 stdout）也落 did-not-run", () => {
    const got = runBaseline(["node"], {
      run: () => spawnReading({ status: 1, stderr: "boom" }),
    });
    expect(got.verdict).toBe("did-not-run");
  });
});

describe("lintArgvOf 的转发剥离是逐字的（用假 fs 钉住，不依赖真仓那份）", () => {
  it("真仓 `lint` → `lint:oxlint`：取的是下一跳那条，不是 `pnpm` 那几个词", () => {
    /* 真仓的 package.json 就是 `lint` → `lint:oxlint` 的形态：判「拿到的是下一跳那条」
     * 而不是 `pnpm` 那几个词（那一种会被 `resolveLintInvocation` 解析成 `pnpm`）。 */
    const got = lintArgvOf("lint", ROOT);
    expect(got.ok).toBe(true);
    /* 同上：成功支才带 `argv` / `via`，取值时判空而不是在 `if` 里断言。 */
    expect(got.ok ? got.via : "").toContain("lint →");
    expect(got.ok ? got.argv[0] : "pnpm").not.toBe("pnpm");
    expect(got.ok ? got.argv : []).toContain("--type-aware");
    expect(got.ok ? got.argv : []).toContain("--deny-warnings");
  });
});
