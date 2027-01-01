import { ROLE_BUTTON_TOGGLE_VIEW, describe, expect, test } from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 3 部分", () => {
  test("使用 readFileAsText 的文件不再被 P24 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkRead.tsx",
      [
        'import { readFileAsText } from "~/lib/file-io";',
        "export async function R(file: File) {",
        "  return readFileAsText(file);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("自写 localStorage 存取直接阻断（规范 P25）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawStorage.tsx",
      [
        "export function S() {",
        '  const [v, setV] = useState("");',
        "  useEffect(() => {",
        '    setV(window.localStorage.getItem("k") ?? "");',
        "  }, []);",
        "  return <span>{v}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P25");
    expect(output).toContain("src/components/studio/RawStorage.tsx");
  });

  test("「压根没判有没有浏览器」的写法也被 P25 计（更差的那一半）", ({ repo }) => {
    /* 单看 `typeof window === "undefined"` 会漏掉这一族 ——
     * 而它们才是这条账里更差的那一种（隐私模式下直接抛）。 */
    repo.write(
      "src/components/studio/RawStorage2.tsx",
      [
        "export function S() {",
        "  try {",
        '    localStorage.setItem("k", "1");',
        "  } catch {",
        "    /* 忽略 */",
        "  }",
        "  return null;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P25");
  });

  test("使用 readStorageItem 的文件不再被 P25 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkStorage.tsx",
      [
        'import { readStorageItem } from "~/lib/browser-storage";',
        "export function S() {",
        '  return <span>{readStorageItem("k")}</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写「Enter 提交」键位判据直接阻断（规范 P26）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawEnter.tsx",
      [
        "export function E({ onCommit }: { onCommit: () => void }) {",
        "  return (",
        "    <input",
        "      onKeyDown={(event) => {",
        '        if (event.key === "Enter") onCommit();',
        "      }}",
        "    />",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P26");
    expect(output).toContain("src/components/studio/RawEnter.tsx");
  });

  test("全局快捷键（走 useHotkey）不被 P26 计 —— 那是 P20 的账", ({ repo }) => {
    repo.write(
      "src/components/studio/GlobalKey.tsx",
      [
        'import { useHotkey } from "~/components/ui/use-hotkey";',
        "export function G({ onOpen }: { onOpen: () => void }) {",
        '  useHotkey({ key: "Enter", mod: true }, onOpen);',
        "  return null;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("role=tab 上自己写键判别被 P53 拦下（那是 simpleKeyHandler 的账）", ({ repo }) => {
    repo.write(
      "src/components/studio/TabRow.tsx",
      [
        "export function T({ onSelect }: { onSelect: () => void }) {",
        "  return (",
        '    <div role="tab"',
        "      onKeyDown={(event) => {",
        '        if (event.key === "Enter" || event.key === " ") {',
        "          event.preventDefault();",
        "          onSelect();",
        "        }",
        "      }}",
        "    />",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P53");
  });

  test("使用 enterCommit 的文件不再被 P26 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkEnter.tsx",
      [
        'import { enterCommit } from "~/components/ui/use-enter-commit";',
        "export function E({ onCommit }: { onCommit: () => void }) {",
        "  return <input {...enterCommit({ onCommit })} />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P27 / P28 / P29：本批三条硬闸（规范 §16.2.4.30 ~ §16.2.4.32）────
   *
   * 三条同样按**形态**取锚点（`try/catch` + 反馈通道、`naturalWidth` 这类
   * 属性名、`?key=${`/`&key=${`），每条都配反面用例 —— 判据太宽会逼下
   * 一个人改坏代码去迎合它（本仓库的既有教训）。 */
  test("自写「try/catch + 反馈通道」样板直接阻断（规范 P27）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawAsync.tsx",
      [
        'import { Button } from "~/components/ui/button";',
        "export function U() {",
        "  const { toast } = useToast();",
        "  const save = async () => {",
        "    try {",
        "      await api.save.mutate({});",
        "    } catch (e) {",
        '      toast.error(errorMessage(e, "保存失败"));',
        "    }",
        "  };",
        "  return <Button onClick={save}>保存</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P27");
    expect(output).toContain("src/components/studio/RawAsync.tsx");
  });

  test("走 runAsyncAction 的动作不再被 P27 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkAsync.tsx",
      [
        'import { runAsyncAction } from "~/lib/async/async-action";',
        'import { Button } from "~/components/ui/button";',
        "export function U({ toast }: { toast: { error: (s: string) => void } }) {",
        "  const save = () =>",
        "    runAsyncAction(() => api.save.mutate({}), {",
        '      report: (kind, detail) => (kind === "err" ? toast.error(detail) : undefined),',
        '      failureText: "保存失败",',
        "    });",
        "  return <Button onClick={save}>保存</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("没有反馈通道的 catch（静默降级）不被 P27 计", ({ repo }) => {
    /* 只判「有 await 的 try/catch」会把「读缓存失败静默回落」那一族算上 ——
     * 它们是合法的降级，根本没有反馈通道可谈。 */
    repo.write(
      "src/components/studio/SilentFallback.tsx",
      [
        "export async function R() {",
        "  try {",
        "    await readCache();",
        "  } catch (e) {",
        "    console.warn(e);",
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("逻辑层（hooks/）里的同一套样板同样被 P27 计（这条账的大头在 hooks）", ({ repo }) => {
    /* P1/P2/P3 豁免 `hooks/`（它们数的是视图实现），但 P27 的存量恰恰
     * 大部分在逻辑层 —— 不扫 hooks 等于对这条账视而不见。 */
    repo.write(
      "src/components/studio/hooks/use-raw-async.ts",
      [
        "export function useRawAsync(toast, errorMessage) {",
        "  return async () => {",
        "    try {",
        "      await api.save.mutate({});",
        "    } catch (e) {",
        '      toast.error(errorMessage(e, "保存失败"));',
        "    }",
        "  };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P27");
  });

  test("视图里自己读媒体自然尺寸直接阻断（规范 P28）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawSize.tsx",
      [
        "export function P({ el }: { el: HTMLImageElement }) {",
        "  const s = { w: el.naturalWidth, h: el.naturalHeight };",
        "  return <span>{s.w}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P28");
  });

  test("视频的 videoWidth / videoHeight 也计 P28（两组读数同一条账）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawVideoSize.tsx",
      [
        "export function P({ el }: { el: HTMLVideoElement }) {",
        "  return <span>{el.videoWidth + el.videoHeight}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P28");
  });

  test("使用 readNaturalSize 的文件不再被 P28 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkSize.tsx",
      [
        'import { readNaturalSize } from "~/lib/media/natural-size";',
        "export function P({ el }: { el: HTMLImageElement }) {",
        "  const s = readNaturalSize(el);",
        "  return <span>{s?.width ?? 0}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("手拼查询串直接阻断（规范 P29）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawUrl.tsx",
      [
        "export function U(name: string) {",
        "  return fetch(`/api/images?filename=${name}&type=input`);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P29");
  });

  test("模板串开头的第一个参数（`?id=${x}`）也被 P29 计", ({ repo }) => {
    /* 前置字符是反引号 / 引号时，`?` 前面**不是**词字符 —— 判据若要求
     * 「前面必须是词字符」，「第一个参数」那条写法能整片溜过。 */
    repo.write(
      "src/components/studio/RawFirstParam.tsx",
      [
        "export function U(id: string) {",
        "  const qs = `?id=${id}`;",
        "  return fetch(`/api/x${qs}`);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P29");
  });

  test("走 withQuery / buildQueryString 的文件不再被 P29 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkUrl.tsx",
      [
        'import { withQuery } from "~/lib/query-string";',
        "export function U(name: string) {",
        "  return fetch(withQuery(`/api/images`, { filename: name, type: `input` }));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("写死的 href 字面量与正则字面量不被 P29 计（不是「把一组值写成查询串」）", ({ repo }) => {
    /* 只数 `?<键名>=` 会把这两族一起算上 —— 判据要求**真有值被内联**
     *（`${` 或引号），这两处都不是。 */
    repo.write(
      "src/components/studio/StaticHref.tsx",
      [
        "export function L() {",
        "  return (",
        '    <a href="/workspace?tab=canvas">去创作</a>',
        "  );",
        "}",
        String.raw`export const RE = /\|?msg=([^|]*)/;`,
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("边 id 的 `${a}?${b}` 拼接不被 P29 计（同形而不同源）", ({ repo }) => {
    repo.write(
      "src/components/studio/EdgeId.tsx",
      [
        "export function edgeId(ns: string, entryId: string, handleId: string) {",
        "  return `${ns}:${entryId}?${handleId}`;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P10~P23 未清零时 --update 拒绝更新基线", ({ repo }) => {
    repo.write("src/components/studio/ToggleUpdate.tsx", ROLE_BUTTON_TOGGLE_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });
});
