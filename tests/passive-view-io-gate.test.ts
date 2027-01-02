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

import { copyGateDeps } from "./helpers/gate-repo";

/** 每次建一个只含 `src/components/` 的最小仓库（判据按自己的 `__dirname/..` 找扫描根，
 *  所以脚本要一起拷过去 —— 与 `click-keyboard-gate.test.ts` 同一个样板）。 */
const dirs: Array<string> = [];
function sandbox(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "passive-view-io-"));
  dirs.push(dir);
  const scripts = path.join(dir, "scripts", "gates");
  mkdirSync(scripts, { recursive: true });
  /* 判据与它的传递依赖（公共运行时 / 同目录扫描件）一起过去，由统一夹具按说明符补齐。 */
  const entry = path.join(scripts, "check-passive-view-io.cjs");
  copyFileSync(path.resolve("scripts/gates/check-passive-view-io.cjs"), entry);
  copyGateDeps(entry);
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return dir;
}

function run(dir: string, args: Array<string> = []): { code: number; output: string } {
  const r = spawnSync(
    process.execPath,
    [path.join(dir, "scripts/gates/check-passive-view-io.cjs"), ...args],
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, NODE_PATH: path.resolve("node_modules") },
    },
  );
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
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

  it('正控：`"use client"` 前隔着多行注释 / 行注释 / 空行，组件体里的取数照样判（序言那一路的边界）', () => {
    /* 钉着 `hasUseClientDirective()`：指令序言按语法就是**开头那一串字符串字面量语句**，
     * 注释与空行不打断它。这一格同时是「别再退回正则」的钉子 —— 「跳过前导注释」那根
     * 正则带着块注释剥除的形状指纹，会被 `strip-comments-single-source` 判成内联副本
     * （ISSUE #2969）。 */
    const dir = sandbox({
      "src/components/f/Badge.tsx": `/**
 * 徽标：由调用方把结论传下来。
 */
// 一行行注释也允许
"use client";

export function Badge() {
  const asked = useRuntimeFormat();
  return <span>{String(asked)}</span>;
}
`,
    });
    const r = run(dir);
    expect(r.code).toBe(1);
    expect(r.output).toContain("src/components/f/Badge.tsx");
  });

  it('负控：`"use client"` 出现在别的语句之后就不是指令了（序言在第一个非字符串语句处结束）', () => {
    const dir = sandbox({
      "src/components/g/Badge.tsx": `export const marker = 1;
"use client";
export function Badge() {
  const asked = useRuntimeFormat();
  return <span>{String(asked)}</span>;
}
`,
    });
    expect(run(dir).code).toBe(0);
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

  it("本期没有结构性认下的站点：`src/components/**` 里没有哪一处该持有取数", () => {
    /* 出口（`EXEMPT_SITES`）留着是给「全目录只有这一处**必须**在这里取数」的形态的。今天一条
     * 都没有 —— 形态由宿主容器（`src/app/**`，判据不扫它）取一次、经 prop 往下传。这条是那次
     * 搬迁的回归判据：谁再把取数搬回展示件，要么判据红（站点）、要么这里红（有人加了登记而
     * 没有说清为什么），两条都拦得住。 */
    const src = readFileSync(path.resolve("scripts/gates/check-passive-view-io.cjs"), "utf8");
    expect(src).toMatch(/const EXEMPT_SITES = \{/);
    /* 登记形态是 `"<仓库相对路径>": { reason, expect: ["<组件>|<钩子>"] }` —— 出现即说明
     * 有人认下了站点，那时这条用例要连同理由一起改（不是静默放行）。 */
    expect(src).not.toMatch(/^ {2}"src\/components\/[^"]+": \{$/m);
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
  it("钩子 D0 里有它这一行（没有执行者的判据等于没有判据）", () => {
    const hook = readFileSync(path.resolve(".githooks/pre-commit"), "utf8");
    expect(hook).toMatch(
      /^ {2}run "[^"]+" node scripts\/gates\/check-passive-view-io\.cjs --staged$/m,
    );
  });

  it("注册表里有它（钩子里的每一行都要在应然清单里，否则双向对账会红）", async () => {
    const { DECLARED_D0_STEPS, DECLARED_STEPS } =
      await import("../scripts/base-check/declared-hook-steps.mjs");
    /* #5595：这条全库扫描从串行 D0 挪到 D 组（判据与钩子步骤行都没变）。
     * #5830：它**本来就是增量档**（`--staged`：只判这次暂存面），实测暂存面命中时
     * 1.99s、全量 1.94s —— 「本地没人跑」的代价（红只能等平台 CI）远大于这两秒，
     * 于是搬回 D0；命令与判据一字未改，只换档位。 */
    expect(DECLARED_STEPS).toContain("视图层自己取数的硬闸");
    expect(DECLARED_D0_STEPS).toContain("视图层自己取数的硬闸");
  });
});
