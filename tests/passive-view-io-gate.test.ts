/**
 * 视图层「自己取数」硬闸自测（规范 17 §17.3.1；立案现场 ISSUE #5472）。
 * 判据的靶子是**一个比 `check-ui-logic-separation` 更窄、也更容易失明**的形态：众视图共用的
 * 提示级组件里塞进取数 —— 它的红不是断言不符，而是**抛**（不挂 Provider 的用例整片挂掉），
 * 而「有 `useQuery` 就一定有 IO」在评审里看不出来。所以这里钉三件：① 判据在场且真红（正控）；
 * ② `"use client"` 之外的文件、组件之外的嵌套钩子不该被误伤（负控）；③ 钩子与注册表接线。
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** 每次建一个只含 `src/components/` 的最小仓库（判据按自己的 `__dirname/..` 找扫描根，
 *  所以脚本要一起拷过去 —— 与 `click-keyboard-gate.test.ts` 同一个样板）。 */
const dirs: string[] = [];
function sandbox(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "passive-view-io-"));
  dirs.push(dir);
  const scripts = path.join(dir, "scripts", "gates");
  mkdirSync(scripts, { recursive: true });
  /* 判据与它的同目录依赖一起过去（判据按自己的 `__dirname/..` 找扫描根）。 */
  for (const name of ["check-passive-view-io.cjs", "gate-scan-read.cjs"]) {
    copyFileSync(path.resolve("scripts/gates", name), path.join(scripts, name));
  }
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return dir;
}

function run(dir: string, args: string[] = []): { code: number; output: string } {
  const r = spawnSync(
    process.execPath,
    [path.join(dir, "scripts/gates/check-passive-view-io.cjs"), ...args],
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, NODE_PATH: path.resolve("node_modules") },
    },
  );
  return { code: r.status ?? 1, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const CLIENT = '"use client";\n';

describe("视图层「自己取数」的硬闸（§17.3.1）", () => {
  it("正控：组件体里调 `useTRPC()` ⇒ 阻断，并点名站点（#5452 的形态）", () => {
    const dir = sandbox({
      "src/components/a/Badge.tsx": `${CLIENT}
export function Badge({ format }: { format?: string }) {
  const trpc = useTRPC();
  return <span>{format ?? trpc.setting.runtimeFormat.useQuery().data}</span>;
}
`,
    });
    const r = run(dir);
    expect(r.code).toBe(1);
    expect(r.output).toContain("src/components/a/Badge.tsx");
    expect(r.output).toContain("H1");
    expect(r.output).toContain("useTRPC");
  });

  it("正控：形态钩子（`use<X>Format()`）与裸 `fetch(` 同样算取数", () => {
    for (const body of [
      "const asked = useRuntimeFormat();",
      "const asked = useDataFormat();",
      "const asked = fetch('/api/x');",
    ]) {
      const dir = sandbox({
        "src/components/b/W.tsx": `${CLIENT}
export function W() {
  ${body}
  return <span />;
}
`,
      });
      expect(run(dir).code, body).toBe(1);
    }
  });

  it('负控：没有 `"use client"` 的文件不判（服务端组件 / 纯逻辑件里取数是定义）', () => {
    const dir = sandbox({
      "src/components/c/Server.tsx": `export function Server() {
  const trpc = useTRPC();
  return <span>{String(trpc)}</span>;
}
`,
    });
    const r = run(dir);
    expect(r.code).toBe(0);
    expect(r.output).toContain("OK");
  });

  it("负控：钩子挂在模块级 / 别处组件里时不判这个组件（判的是「组件体自己」）", () => {
    const dir = sandbox({
      "src/components/d/Pure.tsx": `${CLIENT}
const store = useRuntimeFormatStore();
export function Pure({ format }: { format?: string }) {
  return <span>{format}</span>;
}
`,
    });
    expect(run(dir).code).toBe(0);
  });

  it("负控：`vi.mock` 工厂里同名的方法**不算取数**（它是桩，不是组件发出的请求）", () => {
    /* 这一格是 CI 现场：`DataLocationBadge.test.tsx` 把形态 hook 桩成一个本地替身，
     * 桩体 `useRuntimeFormat: () => runtimeFormat.value` 在 AST 上就是一个恒真调用形状。
     * 判据不认「这条语句在不在 mock 工厂里」，红灯就会在 CI 上永远亮着（本地看不见）。 */
    const dir = sandbox({
      "src/components/f/Badge.test.tsx": `${CLIENT}
vi.mock("~/lib/data-location/use-runtime-format", () => ({
  useRuntimeFormat: () => runtimeFormat.value,
}));
export function Badge() {
  return <span />;
}
`,
    });
    expect(run(dir).code).toBe(0);
  });

  it("负控：`React.useXxx` 与 `trpc.x.y.queryFilter(` 不算取数（点号形态只认读数据那几个）", () => {
    const dir = sandbox({
      "src/components/g/W.tsx": `${CLIENT}
export function W() {
  const ref = React.useRef(null);
  const id = React.useId();
  const filter = trpc.setting.runtimeFormat.queryFilter();
  return <span ref={ref}>{id}{String(filter)}</span>;
}
`,
    });
    expect(run(dir).code).toBe(0);
  });

  it("正控：`trpc.x.y.queryOptions()`（新集成形状）算取数", () => {
    const dir = sandbox({
      "src/components/g/V.tsx": `${CLIENT}
export function V() {
  const trpc = useTRPC();
  const q = useQuery(trpc.setting.runtimeFormat.queryOptions());
  return <span>{q.data?.format}</span>;
}
`,
    });
    expect(run(dir).code).toBe(1);
  });

  it("结构性认下的站点逐条核『调的是哪个钩子』：同一份文件里新长出的取数点照旧红", () => {
    /* 认下不是「这份文件免检」—— 免检清单正是会静默过期的那一类。这里跑**真判据**，
     * 只把仓库那一份文件复制进沙箱：`expect` 里那个钩子被认下，多出来的那个照旧红。 */
    const src = readFileSync(
      path.resolve("src/components/data-location/DataLocationOverview.tsx"),
      "utf8",
    );
    const dir = sandbox({
      "src/components/data-location/DataLocationOverview.tsx": src,
    });
    expect(run(dir).code, "总表那一处结构性认下的登记丢了（它不该红）").toBe(0);

    const dir2 = sandbox({
      "src/components/data-location/DataLocationOverview.tsx": `${src}
export function Second() {
  const asked = useRuntimeFormat();
  return <span>{asked}</span>;
}
`,
    });
    const r = run(dir2);
    expect(r.code, "同一份文件里新长出的取数点被免检清单放过了").toBe(1);
    expect(r.output).toContain("<Second>");
  });

  it("`--report` 只盘点、不判失败（人的动作走单条脚本）", () => {
    const dir = sandbox({
      "src/components/e/Badge.tsx": `${CLIENT}
export function Badge() {
  const trpc = useTRPC();
  return <span>{String(trpc)}</span>;
}
`,
    });
    const r = run(dir, ["--report"]);
    expect(r.code).toBe(0);
    expect(r.output).toContain("盘点：1 处");
  });
});

describe("接线：钩子与注册表", () => {
  it("钩子 D 组里有它这一行（没有执行者的判据等于没有判据）", () => {
    const hook = readFileSync(path.resolve(".githooks/pre-commit"), "utf8");
    expect(hook).toMatch(
      /^ {2}run "[^"]+" node scripts\/gates\/check-passive-view-io\.cjs --staged$/m,
    );
  });

  it("D0 注册表里有它（钩子里的每一行都要在应然清单里，否则双向对账会红）", async () => {
    const { DECLARED_D0_STEPS } = await import("../scripts/base-check/declared-hook-steps.mjs");
    expect(DECLARED_D0_STEPS).toContain("视图层自己取数的硬闸");
  });
});
