import { describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 10 部分", () => {
  test("走 form-props 出口的落点不再被 P62 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/P62Ok.tsx",
      [
        'import { checkedHandler, textHandler } from "~/lib/form-props";',
        /* 顺带 import ui/checkbox 让新加的 P69 判据短路——本 fixture 的
         * 原意是「checkedHandler 走 form-props 出口不被 P62 计」,与 P69
         * 无关;fixture 只跑 check-ui-primitives.cjs、不跑 eslint,未使用的
         * import 不会报警。 */
        'import { Checkbox } from "~/components/ui/checkbox";',
        "void Checkbox;",
        "export const Thing = ({ q, setQ, on }: { q: string; setQ: (v: string) => void; on: (v: boolean) => void }) => (",
        "  <>",
        "    <input value={q} onChange={textHandler(setQ)} />",
        '    <input type="checkbox" onChange={checkedHandler(on)} />',
        "  </>",
        ");",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("带语句体的 onChange 不算 P62（同一事件里还要做别的事）", ({ repo }) => {
    /* 判据太宽会逼人把那类多步逻辑塞进一个表达式去迎合它。取值仍应走
     * `readTextInput`，但判据够不着、也不该硬够。 */
    repo.write(
      "src/components/studio/P62Block.tsx",
      [
        "export const Thing = ({ setQ }: { setQ: (v: string) => void }) => (",
        "  <input",
        "    onChange={(event) => {",
        "      setQ(event.target.value);",
        "      event.target.style.height = 'auto';",
        "    }}",
        "  />",
        ");",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P63：分页 / 窗口切片（规范 §16.2.4.67）───────────────────────── */

  test("自写倒序分页的偏移算式阻断（规范 P63）", ({ repo }) => {
    repo.write(
      "src/components/studio/P63Offset.tsx",
      "export const after = (logs: number[], page: number, size: number) => Math.max(0, logs.length - page * size);\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P63");
  });

  test("自写总页数 / 总块数也计入 P63", ({ repo }) => {
    repo.write(
      "src/components/studio/P63Ceil.tsx",
      "export const pages = (all: string[], size: number) => Math.ceil(all.length / size);\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P63");
  });

  test("尾部窗口的 `.slice(-N)` 同样计入 P63", ({ repo }) => {
    repo.write(
      "src/components/studio/P63Tail.tsx",
      "export const tail = (logs: number[], size: number) => logs.slice(-size);\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P63");
  });

  test("走 page-window 出口的落点不再被 P63 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/P63Ok.tsx",
      [
        'import { tailPages, tailWindow } from "~/lib/page-window";',
        "export const slice = (logs: number[], page: number, size: number) => (",
        "  tailPages(logs, page, size).entries.length + tailWindow(logs, size).length",
        ");",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("取短码的 `.slice(-4)` 不算 P63（不是尾部窗口）", ({ repo }) => {
    /* 判据太宽会把 `id.slice(-4)` / `.toString(36).slice(-4)` 这类「取短码」
     * 一并算上，而它们与「取列表尾部 N 条」不是同一件事。 */
    repo.write(
      "src/components/studio/P63Short.tsx",
      "export const short = (id: string) => `#${id.slice(-4)}`;\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("P63 自写分页");
    expect(output).not.toContain("studio/P63Short.tsx");
  });

  /* ── P64：进度回调节流（规范 §16.2.4.68）──────────────────────────── */

  test("把高频进度回调直接写进 state 阻断（规范 P64）", ({ repo }) => {
    repo.write(
      "src/components/studio/P64Raw.tsx",
      [
        "export const watch = (runTask: (h: { onProgress: (p: number) => void }) => void) => {",
        "  const [pct, setPct] = useState(0);",
        "  runTask({ onProgress: (p) => setPct(p) });",
        "  return pct;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P64");
  });

  test("走 use-throttled-progress 出口的落点不再被 P64 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/P64Ok.tsx",
      [
        'import { useThrottledProgressMap } from "~/components/ui/use-throttled-progress";',
        "export const watch = (runTask: (h: { onProgress: (p: number) => void }) => void) => {",
        "  const pct = useThrottledProgressMap();",
        "  runTask({ onProgress: (p) => pct.report('a', p) });",
        "  return pct.progress;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P65：异步动作的忙碌位（规范 §16.2.4.71）─────────────────────── */

  test("忙碌位复位写在成功路径上直接阻断（规范 P65）", ({ repo }) => {
    repo.write(
      "src/components/studio/P65Raw.tsx",
      [
        "export const useSave = () => {",
        "  const [saving, setSaving] = useState(false);",
        "  const run = async () => {",
        "    setSaving(true);",
        "    await save();",
        "    setSaving(false);",
        "  };",
        "  return { saving, run };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P65");
  });

  test("复位写在 `finally` 里不算 P65（那形态本身是对的）", ({ repo }) => {
    repo.write(
      "src/components/studio/P65Ok.tsx",
      [
        "export const useSave = () => {",
        "  const [saving, setSaving] = useState(false);",
        "  const run = async () => {",
        "    setSaving(true);",
        "    try {",
        "      await save();",
        "    } finally {",
        "      setSaving(false);",
        "    }",
        "  };",
        "  return { saving, run };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("P65 ");
    expect(output).not.toContain("studio/P65Ok.tsx");
  });

  test("复位写在 `catch` 里同样放行（失败路径也有出口）", ({ repo }) => {
    repo.write(
      "src/components/studio/P65Catch.tsx",
      [
        "export const useSave = () => {",
        "  const [saving, setSaving] = useState(false);",
        "  const run = async () => {",
        "    setSaving(true);",
        "    try {",
        "      await save();",
        "    } catch (e) {",
        "      report(e);",
        "    } finally {",
        "      setSaving(false);",
        "    }",
        "  };",
        "  return { saving, run };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P65Catch.tsx");
  });

  test("走 use-busy-action 出口的落点不再被 P65 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/P65Export.tsx",
      [
        'import { useBusyAction } from "~/components/ui/use-busy-action";',
        "export const useSave = () => {",
        "  const busy = useBusyAction();",
        "  const run = () => busy.run(() => save());",
        "  return { busy: busy.busy, run };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P65Export.tsx");
  });

  test("单引号 / 相对路径 import 的 use-busy-action 同样豁免（\u00235886）", ({ repo }) => {
    repo.write(
      "src/components/studio/P65ExportQuotes.tsx",
      [
        "import { useBusyAction } from './use-busy-action';",
        "export const useSave = () => {",
        "  const [saving, setSaving] = useState(false);",
        "  const run = async () => {",
        "    setSaving(true);",
        "    await save();",
        "    setSaving(false);",
        "  };",
        "  return { saving, run, busy: useBusyAction() };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    expect(output).not.toContain("studio/P65ExportQuotes.tsx");
  });

  test("多行 import 的 use-busy-action 也豁免（\u00235886）", ({ repo }) => {
    repo.write(
      "src/components/studio/P65ExportMultiline.tsx",
      [
        "import {",
        "  useBusyAction,",
        '} from "~/components/ui/use-busy-action";',
        "export const useSave = () => {",
        "  const [saving, setSaving] = useState(false);",
        "  const run = async () => {",
        "    setSaving(true);",
        "    await save();",
        "    setSaving(false);",
        "  };",
        "  return { saving, run, busy: useBusyAction() };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    expect(output).not.toContain("studio/P65ExportMultiline.tsx");
  });

  test("**同步**的开关不算 P65（没有跨 await 的异步边界）", ({ repo }) => {
    repo.write(
      "src/components/studio/P65Sync.tsx",
      [
        "export const Toggle = () => {",
        "  const [on, setOn] = useState(false);",
        "  const turnOn = () => {",
        "    setOn(true);",
        "    setOn(false);",
        "  };",
        "  return { on, turnOn };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P65Sync.tsx");
  });

  /* ── P66：重入闸门（规范 §16.2.4.69）─────────────────────────────── */

  test("自建的重入闸门直接阻断（规范 P66）", ({ repo }) => {
    repo.write(
      "src/components/studio/P66Raw.tsx",
      [
        "export const useCopy = () => {",
        "  const pendingRef = useRef(false);",
        "  const copy = async () => {",
        "    if (pendingRef.current) return;",
        "    pendingRef.current = true;",
        "    try {",
        "      await write();",
        "    } finally {",
        "      pendingRef.current = false;",
        "    }",
        "  };",
        "  return copy;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output);
    expect(output).toContain("P66");
  });

  test("走 reentrancy-lock 出口的落点不再被 P66 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/P66Ok.tsx",
      [
        'import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";',
        "export const useCopy = () => {",
        "  const lock = useReentrancyLock();",
        "  const copy = async () => {",
        "    if (!lock.tryEnter()) return;",
        "    try {",
        "      await write();",
        "    } finally {",
        "      lock.exit();",
        "    }",
        "  };",
        "  return copy;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P66Ok.tsx");
  });

  test("镜像 ref（只读不判重入）不算 P66", ({ repo }) => {
    repo.write(
      "src/components/studio/P66Mirror.tsx",
      [
        "export const useThing = (value: string) => {",
        "  const valueRef = useRef(value);",
        "  useEffect(() => {",
        "    valueRef.current = value;",
        "  }, [value]);",
        "  const read = () => valueRef.current;",
        "  return read;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P66Mirror.tsx");
  });
});
