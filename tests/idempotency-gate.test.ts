/**
 * 「幂等 / 并发」门禁自测（`scripts/gates/check-idempotency.cjs`，规范 08 §8.9 / §8.10，ISSUE #6069）。
 *
 * 这份判据守的是 #3819 那一族缺陷的**机器可判**部分：先探测后写、探测与写之间隔着
 * `await`、手写的自递归重试、动作按钮没有 pending 门。它当初被写成「不设启发式门禁」
 * 的理由是「会误报一片」，所以这份自测里**一半是负控** —— 每一档都必须证明：
 * 正确的写法（`wx` / mutex / rename / 具名预算 / pending 门）**不会被判红**。
 *
 * 五档各一正控、一条聚合负控，外加棘轮的两条（不超基线 / `--update` 拒涨）。
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { copyGateDeps } from "./helpers/gate-repo";
import { symlinkDir } from "./helpers/symlink-dir";

const SCRIPT = path.resolve(__dirname, "../scripts/gates/check-idempotency.cjs");

/**
 * 在临时仓库里跑真脚本。
 *
 * @param files 相对路径 → 文件内容
 * @param args 命令行参数（`--report` / `--update`）
 * @param baseline 预置棘轮基线（不传 = 起点未建立）
 */
function gate(
  files: Record<string, string>,
  args: Array<string> = [],
  baseline?: unknown,
): { ok: boolean; output: string } {
  const root = mkdtempSync(path.join(tmpdir(), "idempotency-gate-"));
  mkdirSync(path.join(root, "scripts", "gates"), { recursive: true });
  copyFileSync(SCRIPT, path.join(root, "scripts", "gates", path.basename(SCRIPT)));
  copyGateDeps(path.join(root, "scripts", "gates", path.basename(SCRIPT)));
  /* 判据 `require("typescript")`：临时仓库里没有解析链，指回本仓库那一份。
   * 走 `symlink-dir` 是因为 Windows 裸 `symlinkSync(…, "dir")` 必然 EPERM。 */
  symlinkDir(path.resolve(__dirname, "../node_modules"), path.join(root, "node_modules"));
  /* `ci-log.mjs` 是判决出口，`copyGateDeps` 只补同目录依赖，这里显式补一级。 */
  mkdirSync(path.join(root, "scripts", "ci"), { recursive: true });
  copyFileSync(
    path.resolve(__dirname, "../scripts/ci/ci-log.mjs"),
    path.join(root, "scripts", "ci", "ci-log.mjs"),
  );
  if (baseline !== undefined) {
    writeFileSync(
      path.join(root, "scripts", "gates", ".idempotency-baseline.json"),
      JSON.stringify(baseline),
    );
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  const entry = path.join(root, "scripts", "gates", "check-idempotency.cjs");
  try {
    return {
      ok: true,
      output: execFileSync(process.execPath, [entry, ...args], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }),
    };
  } catch (error) {
    const e: { stderr?: unknown; stdout?: unknown } =
      typeof error === "object" && error !== null ? error : {};
    return {
      ok: false,
      output: `${typeof e.stdout === "string" ? e.stdout : ""}${typeof e.stderr === "string" ? e.stderr : ""}`,
    };
  }
}

/** 一份「有闸」的探针：`wx` 独占创建 —— 跨进程的正解。 */
const GATED_WRITE = `import { writeFileSync } from "node:fs";
export function save(file: string, body: string): void {
  writeFileSync(file, body, { encoding: "utf8", flag: "wx" });
}
`;

describe("幂等/并发门禁：A 档（node:fs 内容写入必须有并发闸）", () => {
  it("正控：裸 writeFileSync 且无闸 → 阻断，并点名两种正解", () => {
    const r = gate({
      "src/a.ts": `import { writeFileSync } from "node:fs";
export function save(file: string, body: string): void {
  writeFileSync(file, body, "utf8");
}
`,
    });
    expect(r.ok).toBe(false);
    expect(r.output).toContain("src/a.ts");
    expect(r.output).toContain("AsyncMutex");
    expect(r.output).toContain("wx");
  });

  it('负控：`flag: "wx"` 独占创建 → 放行', () => {
    expect(gate({ "src/a.ts": GATED_WRITE }).ok).toBe(true);
  });

  it("负控：rename 原子发布（临时文件 + rename）→ 放行", () => {
    const r = gate({
      "src/a.ts": `import { renameSync, writeFileSync } from "node:fs";
export function save(file: string, body: string): void {
  writeFileSync(\`\${file}.tmp\`, body, "utf8");
  renameSync(\`\${file}.tmp\`, file);
}
`,
    });
    expect(r.ok).toBe(true);
  });

  it("负控：模块内挂了 AsyncMutex → 放行", () => {
    const r = gate({
      "src/a.ts": `import { writeFileSync } from "node:fs";
import { AsyncMutex } from "~/lib/async/async-mutex";
const mutex = new AsyncMutex();
export function save(file: string, body: string): Promise<void> {
  return mutex.run(async () => {
    writeFileSync(file, body, "utf8");
  });
}
`,
    });
    expect(r.ok).toBe(true);
  });

  it("负控：`mkdir(recursive)` / `rm(force)` 不是闸，但也不是内容写入 → 不判", () => {
    const r = gate({
      "src/a.ts": `import { mkdirSync, rmSync } from "node:fs";
export function ensure(dir: string): void {
  mkdirSync(dir, { recursive: true });
  rmSync(\`\${dir}/old\`, { force: true });
}
`,
    });
    expect(r.ok).toBe(true);
  });

  it("负控：追加型日志（appendFileSync）走 E 档棘轮，不进 A 档硬闸", () => {
    const r = gate({
      "src/a.ts": `import { appendFileSync } from "node:fs";
export function log(file: string, line: string): void {
  appendFileSync(file, \`\${line}\\n\`, "utf8");
}
`,
    });
    /* 没有基线时报的只是「基线未建立」（在判决行的读数里），不是判红。 */
    expect(r.ok).toBe(true);
    expect(r.output).toContain("基线未建立");
  });
});

describe("幂等/并发门禁：B 档（探测 ⇄ 写之间隔着 await）", () => {
  it("正控：existsSync 判过之后 await，再写 → 计入 B 档", () => {
    const r = gate(
      {
        "src/a.ts": `import { existsSync } from "node:fs";
export async function save(file: string, body: string): Promise<void> {
  if (existsSync(file)) {
    await flush();
    await writeFile(file, body);
  }
}
`,
      },
      [],
      { ruleVersion: 1, total: 0, files: {} },
    );
    expect(r.ok).toBe(false);
    expect(r.output).toContain("existsSync");
  });

  it("负控：探测与写之间没有 await → 不计（同步段内是原子的）", () => {
    /* A 档那一边拦的是「没有并发闸」，与本档判的不是同一件事：这里显式给一把
     * `AsyncMutex` 把 A 档的噪音关掉，只判 B 档有没有被误报。 */
    const r = gate({
      "src/a.ts": `import { existsSync, writeFileSync } from "node:fs";
import { AsyncMutex } from "~/lib/async/async-mutex";
const mutex = new AsyncMutex();
export function save(file: string, body: string): Promise<void> {
  return mutex.run(async () => {
    if (existsSync(file)) {
      writeFileSync(file, body, "utf8");
    }
  });
}
`,
    });
    expect(r.ok).toBe(true);
  });

  it("负控：写入挪到 if 外面（哨兵早退形态）→ 不计", () => {
    const r = gate({
      "src/a.ts": `import { existsSync } from "node:fs";
export async function save(file: string, body: string): Promise<void> {
  if (!existsSync(file)) {
    await flush();
  }
  await writeFile(file, body);
}
`,
    });
    expect(r.ok).toBe(true);
  });
});

describe("幂等/并发门禁：C 档（setTimeout 自递归必须有界或可停）", () => {
  it("正控：裸自递归、无预算、无可停入口 → 计入 C 档", () => {
    const r = gate(
      {
        "src/poll.ts": `export function poll(): void {
  setTimeout(() => {
    tick();
    poll();
  }, 1000);
}
`,
      },
      [],
      { ruleVersion: 1, total: 0, files: {} },
    );
    expect(r.ok).toBe(false);
    expect(r.output).toContain("poll()");
  });

  it("负控：具名预算常数（MAX_ATTEMPTS）→ 放行", () => {
    const r = gate({
      "src/poll.ts": `const POLL_MAX_ATTEMPTS = 3;
let attempts = 0;
export function poll(): void {
  if (attempts >= POLL_MAX_ATTEMPTS) {
    return;
  }
  setTimeout(() => {
    attempts += 1;
    poll();
  }, 1000);
}
`,
    });
    expect(r.ok).toBe(true);
  });

  it("负控：可停的轮询（先 clearTimeout 再重排）→ 放行", () => {
    const r = gate({
      "src/poll.ts": `let timer: ReturnType<typeof setTimeout> | null = null;
export function arm(): void {
  if (timer !== null) {
    clearTimeout(timer);
  }
  timer = setTimeout(() => {
    tick();
    arm();
  }, 1000);
}
`,
    });
    expect(r.ok).toBe(true);
  });
});

describe("幂等/并发门禁：D 档（动作按钮的 pending 门）", () => {
  it("正控：<Button onClick={handleDelete}> 且无任何 pending 门 → 计入 D 档（基线 0 ⇒ 判红）", () => {
    const r = gate(
      {
        "src/components/a.tsx": `export function A(): React.ReactElement {
  const handleDelete = () => {
    void removeAll();
  };
  return <Button onClick={handleDelete}>删除</Button>;
}
`,
      },
      [],
      { ruleVersion: 1, total: 0, files: {} },
    );
    expect(r.ok).toBe(false);
    expect(r.output).toContain("handleDelete");
  });

  it("负控：同元素上的 disabled={pending} → 放行", () => {
    const r = gate({
      "src/components/a.tsx": `import { useBusyAction } from "~/components/ui/use-busy-action";
export function A(): React.ReactElement {
  const { busy, run } = useBusyAction();
  const handleDelete = () => {
    void run(async () => removeAll());
  };
  return (
    <Button disabled={busy} onClick={handleDelete}>
      删除
    </Button>
  );
}
`,
    });
    expect(r.ok).toBe(true);
  });

  it("负控：处理器体里自己判了门（if (busy) return）→ 放行", () => {
    const r = gate({
      "src/components/a.tsx": `export function A(): React.ReactElement {
  const busy = false;
  const handleDelete = () => {
    if (busy) {
      return;
    }
    void removeAll();
  };
  return <Button onClick={handleDelete}>删除</Button>;
}
`,
    });
    expect(r.ok).toBe(true);
  });

  it("负控：视图组件的转发型 onClick（非动作容器）→ 不判", () => {
    const r = gate({
      "src/components/a.tsx": `export function A(): React.ReactElement {
  return <Card onClick={onSave}>内容</Card>;
}
`,
    });
    expect(r.ok).toBe(true);
  });
});

describe("幂等/并发门禁：棘轮（只挡新增、允许下降）", () => {
  const probe = {
    "src/components/a.tsx": `export function A(): React.ReactElement {
  const handleSave = () => {
    void save();
  };
  return <Button onClick={handleSave}>保存</Button>;
}
`,
  };

  it("基线未建立时不判红（先让 `--update` 建账）", () => {
    const r = gate(probe);
    expect(r.ok).toBe(true);
    expect(r.output).toContain("基线未建立");
  });

  it("基线已登记则绿", () => {
    const r = gate(probe, [], {
      ruleVersion: 1,
      total: 1,
      files: {
        "src/components/a.tsx": {
          D: ["src/components/a.tsx:4 · onClick={handleSave} 未见 pending / busy 门"],
        },
      },
    });
    expect(r.ok).toBe(true);
  });

  it("`--update` 拒绝涨基线", () => {
    const r = gate(probe, ["--update"], { ruleVersion: 1, total: 0, files: {} });
    expect(r.ok).toBe(false);
    expect(r.output).toContain("棘轮只许降不许升");
  });

  it("新增一处（基线 0）→ 判红并点名那一行", () => {
    const r = gate(probe, [], { ruleVersion: 1, total: 0, files: {} });
    expect(r.ok).toBe(false);
    expect(r.output).toContain("src/components/a.tsx");
    expect(r.output).toContain("handleSave");
  });
});
