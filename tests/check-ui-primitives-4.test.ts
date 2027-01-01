import {
  describe,
  expect,
  readBaseline,
  seedBaseline,
  test,
} from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 4 部分", () => {
  test("P10/P11/P12 的计数不进棘轮基线", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P10"]).toBeUndefined();
    expect(baseline.rules["P11"]).toBeUndefined();
    expect(baseline.rules["P12"]).toBeUndefined();
    expect(baseline.rules["P13"]).toBeUndefined();
    expect(baseline.rules["P14"]).toBeUndefined();
    expect(baseline.rules["P15"]).toBeUndefined();
    expect(baseline.rules["P16"]).toBeUndefined();
    expect(baseline.rules["P17"]).toBeUndefined();
    expect(baseline.rules["P18"]).toBeUndefined();
    expect(baseline.rules["P19"]).toBeUndefined();
    expect(baseline.rules["P20"]).toBeUndefined();
    expect(baseline.rules["P21"]).toBeUndefined();
    expect(baseline.rules["P22"]).toBeUndefined();
    expect(baseline.rules["P23"]).toBeUndefined();
    expect(baseline.rules["P24"]).toBeUndefined();
    expect(baseline.rules["P25"]).toBeUndefined();
    expect(baseline.rules["P26"]).toBeUndefined();
    expect(baseline.rules["P27"]).toBeUndefined();
    expect(baseline.rules["P28"]).toBeUndefined();
    expect(baseline.rules["P29"]).toBeUndefined();
    expect(baseline.rules["P30"]).toBeUndefined();
    expect(baseline.rules["P31"]).toBeUndefined();
    expect(baseline.rules["P32"]).toBeUndefined();
    expect(baseline.rules["P33"]).toBeUndefined();
    expect(baseline.rules["P34"]).toBeUndefined();
    expect(baseline.rules["P35"]).toBeUndefined();
    expect(baseline.rules["P36"]).toBeUndefined();
    expect(baseline.rules["P37"]).toBeUndefined();
    expect(baseline.rules["P38"]).toBeUndefined();
    expect(baseline.rules["P39"]).toBeUndefined();
    expect(baseline.rules["P40"]).toBeUndefined();
    expect(baseline.rules["P41"]).toBeUndefined();
  });

  /* ── P30 / P31 / P32：本批三条硬闸（规范 §16.2.4.33 ~ §16.2.4.35）────
   *
   * 三条都同样按**形态**取锚点（错误位 + 逐条写入点、作废标志的声明与置位、
   * 响应体里亲手拼 `error`），每条都配反面用例 —— 判据太宽会逼下一个人
   * 改坏代码去迎合它（本仓库的既有教训，P29 那批踩得最深）。 */
  test("按条目共用一块错误位直接阻断（规范 P30）", ({ repo }) => {
    repo.write(
      "src/components/workshop/use-planner.ts",
      [
        "export function usePlanner(shots: Shot[]) {",
        '  const [polishError, setPolishError] = useState("");',
        "  async function polishOne(shot: Shot) {",
        '    setPolishError("");',
        "    try {",
        "      await polish(shot);",
        "    } catch (e) {",
        '      setPolishError(errorMessage(e, "润色失败"));',
        "    }",
        "  }",
        "  return { polishError, polishOne };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P30");
    expect(output).toContain("use-planner.ts");
  });

  test("批量错误位不被 P30 计（同一时刻只有一件事会失败）", ({ repo }) => {
    /* `genError`（一句话生成整批角色）/ `aiError`（全片拆镜）/
     * `loadError`（一个弹窗读源码）都是**合法的单槽** —— 它们的写入点
     * 在无参的批量函数里，文件里另外那几个逐条函数与它们无关。 */
    repo.write(
      "src/components/workshop/use-batch.ts",
      [
        "export function useBatch(characters: Character[]) {",
        '  const [genError, setGenError] = useState("");',
        "  async function generateAll() {",
        '    setGenError("");',
        "    try {",
        "      await gen();",
        "    } catch (e) {",
        '      setGenError(errorMessage(e, "生成失败"));',
        "    }",
        "  }",
        "  async function refreshOne(character: Character) {",
        "    await refresh(character);",
        "  }",
        "  return { genError, generateAll, refreshOne };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("忙碌位选择器（useState<string|null>）不被 P30 当错误位", ({ repo }) => {
    /* `polishBusyId` / `aiBusyId` 天生就是「当前是哪一条在忙」——
     * 写成单值是**正确**的（同一时刻只有一条在忙）。判据要求变量名带
     * `error` 语义，正是为了不把它们算进来。 */
    /* 变量名刻意避开「忙碌位」的记号（`…BusyId` / `…retry…Id`）——
     * 本用例要验的是 P30（逐条挂错误），忙碌位那一族归 P37 管；
     * 用 `useState<string | null>` 且不带忙碌记号，才是一次干净的 P30 反面场景。 */
    repo.write(
      "src/components/workshop/use-item-state.ts",
      [
        "export function useItemState(shots: Shot[]) {",
        "  const [activeId, setActiveId] = useState<string | null>(null);",
        "  async function runOne(shot: Shot) {",
        "    setActiveId(shot.id);",
        "    await repo.run(shot);",
        "    setActiveId(null);",
        "  }",
        "  return { activeId, runOne };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 useItemErrors 的错误位不再被 P30 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/workshop/use-planner.ts",
      [
        "export function usePlanner(shots: Shot[]) {",
        "  const errors = useItemErrors(shots.map((s) => s.id));",
        "  async function polishOne(shot: Shot) {",
        '    errors.report(shot.id)("err", "润色失败");',
        "  }",
        "  return { errors, polishOne };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("自写「这一轮已作废」的守卫样板直接阻断（规范 P31）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawFetch.tsx",
      [
        "export function useRaw() {",
        "  useEffect(() => {",
        "    let cancelled = false;",
        "    void (async () => {",
        "      const rows = await load();",
        "      if (cancelled) return;",
        "      setRows(rows);",
        "    })();",
        "    return () => {",
        "      cancelled = true;",
        "    };",
        "  }, []);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P31");
    expect(output).toContain("RawFetch.tsx");
  });

  test("只读不改的局部布尔不被 P31 计（缺置位即不算作废标志）", ({ repo }) => {
    repo.write(
      "src/components/studio/ReadOnly.tsx",
      [
        "export function useThing() {",
        "  const flag = false;",
        "  if (flag) return null;",
        "  return 1;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 beginStaleRun 的取数 effect 不再被 P31 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/Fresh.tsx",
      [
        "export function useFresh() {",
        "  useEffect(() => {",
        "    const guard = beginStaleRun();",
        "    void load().then((rows) => guard.commit(() => setRows(rows)));",
        "    return () => guard.dispose();",
        "  }, []);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("路由里手拼错误信封直接阻断（规范 P32）", ({ repo }) => {
    repo.write(
      "src/app/api/demo/route.ts",
      [
        "export async function GET() {",
        "  try {",
        "    return NextResponse.json(await build());",
        "  } catch (e) {",
        "    return NextResponse.json(",
        '      { error: errorMessage(e, "读取失败") },',
        "      { status: 500 },",
        "    );",
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P32");
    expect(output).toContain("api/demo/route.ts");
  });

  test("自己判响应体里 error 的形状也计 P32（读侧同一枚口径）", ({ repo }) => {
    repo.write(
      "src/components/studio/raw-reader.ts",
      [
        "export function readRaw(body: unknown) {",
        '  if (isRecord(body) && typeof body.error === "string") return body.error;',
        "  return undefined;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P32");
  });

  test("本地对象字面量不被 P32 当响应信封（同形而不同源）", ({ repo }) => {
    /* `cacheExtractPatch({ error: errorMessage(e, "导入失败") })` 是往缓存里
     * 写一条状态记录，不是 HTTP 响应 —— 判据要求同一片段里出现「构造响应体」
     * 的动作（`NextResponse.json(` / `JSON.stringify(`）。 */
    repo.write(
      "src/components/workshop/State.ts",
      [
        "export function patch(state: State, e: unknown): State {",
        '  return { ...state, error: errorMessage(e, "导入失败") };',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 apiErrorBody 的路由不再被 P32 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/app/api/demo/route.ts",
      [
        "export async function GET() {",
        "  try {",
        "    return NextResponse.json(await build());",
        "  } catch (e) {",
        '    return NextResponse.json(apiErrorBody(e, "读取失败"), {',
        "      status: 500,",
        "    });",
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 readApiError 的客户端不再被 P32 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/clean-reader.ts",
      ["export function readClean(body: unknown) {", "  return readApiError(body);", "}"].join(
        "\n",
      ),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P33 / P34 / P35：本批三条硬闸（规范 §16.2.4.36 ~ §16.2.4.38）────
   *
   * 三条都按**形态**取锚点，每条都配反面用例 —— 判据太宽会逼下一个人改坏
   * 代码去迎合它（P29 那批踩得最深；本批的 P33 收窄前后各踩到一次：
   * `Date.now() + 10 * 60 * 1000` 是算截止时刻，不是 id）。 */
  test("手拼「时间戳 + 序号」的 id 直接阻断（规范 P33）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-id.ts",
      [
        "let n = 0;",
        "export function makeId(): string {",
        "  n = (n + 1) % 1_000_000;",
        "  return `msg_${Date.now().toString(36)}_${n.toString(36)}`;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P33");
    expect(output).toContain("blank-id.ts");
  });

  test("字符串拼接形态的 id 也计 P33（更差的那一半）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-concat.ts",
      'export const id = "shot-" + Date.now();\n',
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P33");
  });

  test("只把时刻当值用不算 P33（不是 id：超时截止、SSE 心跳）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-clock.ts",
      [
        "export function poll(): void {",
        "  const deadline = Date.now() + 10 * 60 * 1000;",
        "  while (Date.now() < deadline) void tick();",
        "  send(`: hb ${Date.now()}`);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 nextId 的落点不再被 P33 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/clean-id.ts",
      [
        'import { nextId } from "~/lib/unique-id";',
        "export function makeId(): string {",
        '  return nextId("msg_");',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("自写「ComfyUI 报错 → 建议」词表直接阻断（规范 P34）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-advice.ts",
      [
        "export function advise(err: string): string {",
        "  if (/out of memory|OOM|cuda/i.test(err))",
        '    return "建议：降低 batch size 或分辨率。";',
        '  return "建议：检查 ComfyUI 服务状态后重试。";',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P34");
  });

  test("只是展示报错原文不算 P34（读过原文是对的写法）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-raw-error.ts",
      [
        "export function RawError({ error }: { error: string }) {",
        "  if (/out of memory/i.test(error)) return <pre>{error}</pre>;",
        "  return <pre>{error}</pre>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });
});
