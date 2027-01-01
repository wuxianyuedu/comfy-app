import {
  EXPANSION_MAP_VIEW,
  HAND_WRITTEN_DRAG_VIEW,
  HAND_WRITTEN_HOTKEY_VIEW,
  INNER_DRAG_VIEW,
  KEY_VALUE_JSON_VIEW,
  KEY_VALUE_ROW_VIEW,
  PROGRESS_FILL_VIEW,
  RAW_IMG_VIEW,
  RAW_IMG_WITH_ON_ERROR_VIEW,
  RAW_VIDEO_VIEW,
  WIDE_PANEL_VIEW,
  describe,
  expect,
  test,
} from "./helpers/ui-primitives-fixtures";

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3） · 第 2 部分", () => {
  test("视图里自写展开集合的翻转样板直接阻断（规范 P14）", ({ repo }) => {
    repo.write("src/components/studio/Tree.tsx", EXPANSION_MAP_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P14");
    expect(output).toContain("src/components/studio/Tree.tsx");
  });

  test("「在跑标记」这类非折叠语义的 Record 不被 P14 误伤", ({ repo }) => {
    /* 边界：`{ ...state, [id]: true }` 是**落位 / 在跑**标记，不是折叠 ——
     * 它没有「翻转」，也不该走 `ExpansionSet`（那会给出一个错误的语义）。 */
    repo.write(
      "src/components/studio/Pending.tsx",
      "export function P({ id }: { id: string }) {\n  const [busy, setBusy] = useState<Record<string, boolean>>({});\n  return <Row onClick={() => setBusy((state) => ({ ...state, [id]: true }))} />;\n}\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写面板加宽档直接阻断（规范 P15）", ({ repo }) => {
    repo.write("src/components/studio/WideThing.tsx", WIDE_PANEL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P15");
    expect(output).toContain("src/components/studio/WideThing.tsx");
  });

  test("普通的 useState(false) 弹窗开关不被 P15 误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/Modalish.tsx",
      "export function M() {\n  const [open, setOpen] = useState(false);\n  return <Button onClick={() => setOpen((v) => !v)}>打开</Button>;\n}\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P16 / P17：本批两条硬闸（规范 16 §16.2.4.19 ~ §16.2.4.20）────────
   * 问法是「谁在给一段异步动作配进度」与「谁在把一个对象渲染成键值行」。两条各有一条**必须有的反面用例**
   * （判据太宽会逼下一个人改坏代码去迎合它）：P16 不能把普通定宽 `style={{ width: "200px" }}` 算进来；
   * P17 不能把「只有小标题、没有值」「只有值、没有标签」算进来。 */
  test("视图里自绘进度条填充直接阻断（规范 P16）", ({ repo }) => {
    repo.write("src/components/studio/Progress.tsx", PROGRESS_FILL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P16");
    expect(output).toContain("src/components/studio/Progress.tsx");
  });

  test("定宽（px）不算进度条，P16 不误伤", ({ repo }) => {
    /* 边界：`width: "280px"` 是布局，`width: \`${pct}%\`` 才是进度。 */
    repo.write(
      "src/components/studio/Fixed.tsx",
      'export const F = () => <div style={{ width: "280px" }} className="bg-primary" />;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("使用 ProgressBar 的文件不再被 P16 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/Ok.tsx",
      'import { ProgressBar } from "~/components/ui/progress-bar";\nexport const O = ({ pct }: { pct: number }) => <ProgressBar value={pct} />;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写键值行直接阻断（规范 P17，形态 ①）", ({ repo }) => {
    repo.write("src/components/studio/Kv.tsx", KEY_VALUE_ROW_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P17");
    expect(output).toContain("src/components/studio/Kv.tsx");
  });

  test("值的渲染器是 JSON.stringify 时同样被 P17 计（形态 ②）", ({ repo }) => {
    repo.write("src/components/studio/KvJson.tsx", KEY_VALUE_JSON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P17");
  });

  test("只有小标题、没有值的行不被 P17 误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/Titled.tsx",
      'export const T = () => (\n  <div>\n    <span className="text-ink-muted">参数</span>\n    <List rows={rows} />\n  </div>\n);\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("已经是 KeyValueRows 消费点的文件不被 P17 计（items 里的标签/值不误伤）", ({ repo }) => {
    /* `WorkshopEncapsulationPanel` 的键节点里有个 muted 色的口 id span，
     * 它被作为 `items` 传给 `KeyValueRows` —— 形态判据会把两者连起来误报。
     * 合规者一个都不能误伤，与 P13「更差的那种也要数」是同一枚硬币的两面。 */
    repo.write(
      "src/components/studio/OkKv.tsx",
      'import { KeyValueRows } from "~/components/ui/key-value-rows";\nexport const O = () => (\n  <KeyValueRows\n    items={[\n      { key: <span className="text-muted-foreground">id</span>, value: displayValue(x) },\n    ]}\n  />\n);\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P18 / P19 / P20：本批三条硬闸（规范 §16.2.4.21 ~ §16.2.4.23）────
   *
   * 这三条的形态锚点都**不取 API 名**（P18 取标签、P19 取自定义 MIME 字面量、
   * P20 取 `addEventListener("keydown"`）—— 前几批的反复教训是「按 API 看
   * 不见那些用另一种方式做同一件事的写法」。每一条都配一个反面用例。 */
  test("视图里裸写 <img> 直接阻断（规范 P18）", ({ repo }) => {
    repo.write("src/components/studio/Raw.tsx", RAW_IMG_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P18");
    expect(output).toContain("src/components/studio/Raw.tsx");
  });

  test("裸写 <video> 同样被 P18 计（出口管的就是图片 / 视频二选一）", ({ repo }) => {
    repo.write("src/components/studio/RawVideo.tsx", RAW_VIDEO_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P18");
  });

  test("带自己的 onError 兜底也算自实现（P18 要数到那 4 份写法）", ({ repo }) => {
    /* 判据必须覆盖「已经写了 onError 但自己实现一份」的那一半 ——
     * 只数「没有 onError」的会漏掉这条账里更完整的四分之一。 */
    repo.write("src/components/studio/RawFallback.tsx", RAW_IMG_WITH_ON_ERROR_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P18");
  });

  test("使用 MediaThumbnail 的文件不再被 P18 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkMedia.tsx",
      'import { MediaThumbnail } from "~/components/ui/media-thumbnail";\nexport const O = ({ src }: { src: string }) => <MediaThumbnail src={src} />;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里手写媒体拖拽源直接阻断（规范 P19）", ({ repo }) => {
    repo.write("src/components/studio/Drag.tsx", HAND_WRITTEN_DRAG_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P19");
    expect(output).toContain("src/components/studio/Drag.tsx");
  });

  test("组件内拖拽（不带自定义 MIME）不被 P19 误伤", ({ repo }) => {
    /* React Flow 节点与表单行排序都是组件内拖拽 —— 它们不该走「跨组件」
     * 那个出口（出口的载荷形状是给落点解析用的）。 */
    repo.write("src/components/studio/InnerDrag.tsx", INNER_DRAG_VIEW);
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("使用 mediaDragSourceProps 的文件不再被 P19 计", ({ repo }) => {
    repo.write(
      "src/components/studio/OkDrag.tsx",
      'import { mediaDragSourceProps } from "~/components/ui/media-drag-source";\nexport const O = ({ url }: { url: string }) => (\n  <div {...mediaDragSourceProps({ url, kind: "image" })} />\n);\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自己挂 keydown 直接阻断（规范 P20）", ({ repo }) => {
    repo.write("src/components/studio/Hotkey.tsx", HAND_WRITTEN_HOTKEY_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P20");
    expect(output).toContain("src/components/studio/Hotkey.tsx");
  });

  test("只判 ctrlKey（macOS 上按 ⌘ 没反应）这一种更差的写法也数得到", ({ repo }) => {
    /* 与 P13「更差的那种也要数」同源：判据漏掉更差的写法时，被拦下的
     * 永远只是合规者。这里断言的是**形态锚点**（挂 keydown）而不是
     * `metaKey` 有没有 —— 后者正是漏掉那两处的原因。 */
    repo.write(
      "src/components/studio/HotkeyCtrlOnly.tsx",
      'export function H({ onOpen }: { onOpen: () => void }) {\n  useEffect(() => {\n    const h = (e: KeyboardEvent) => {\n      if (e.ctrlKey && e.key === "k") onOpen();\n    };\n    document.addEventListener("keydown", h);\n    return () => document.removeEventListener("keydown", h);\n  }, [onOpen]);\n  return null;\n}\n',
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P20");
  });

  test("使用 useHotkey 的文件不再被 P20 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkHotkey.tsx",
      'import { useHotkey } from "~/components/ui/use-hotkey";\nexport function H({ onOpen }: { onOpen: () => void }) {\n  useHotkey({ key: "l", mod: true, shift: true }, onOpen);\n  return null;\n}\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P21 / P22 / P23：本批三条硬闸（规范 §16.2.4.24 ~ §16.2.4.26）────
   *
   * 三条同样按**形态**取锚点（赋值 `scrollTop = …scrollHeight` /
   * `window.location.href =` / 裸 `<label className="…block…">` + 输入控件），
   * 每条都配反面用例 —— 判据太宽会逼下一个人改坏外观去迎合它。 */
  test("视图里自写滚动贴底直接阻断（规范 P21）", ({ repo }) => {
    repo.write(
      "src/components/studio/Follow.tsx",
      'export function F({ text }: { text: string }) {\n  const ref = useRef<HTMLDivElement>(null);\n  useEffect(() => {\n    const el = ref.current;\n    if (el) el.scrollTop = el.scrollHeight;\n  }, [text]);\n  return <div ref={ref} className="overflow-y-auto" />;\n}\n',
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P21");
    expect(output).toContain("src/components/studio/Follow.tsx");
  });

  test("只读 scrollHeight 做量测（虚拟化的贴底算术）不被 P21 计", ({ repo }) => {
    /* `log-virtual` 的 `pinScrollTop` 只**读**几何、不改 DOM；
     * textarea 自动增高写的是 `style.height`。两者都不是「贴底」这个动作。 */
    repo.write(
      "src/components/studio/Measure.tsx",
      "export function M({ el }: { el: HTMLElement }) {\n  const h = el.scrollHeight - el.clientHeight;\n  const ta = el as unknown as HTMLTextAreaElement;\n  ta.style.height = `${ta.scrollHeight}px`;\n  return <div>{h}</div>;\n}\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("使用 useScrollFollow 的文件不再被 P21 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkFollow.tsx",
      'import { useScrollFollow } from "~/components/ui/use-scroll-follow";\nexport function F({ text }: { text: string }) {\n  const follow = useScrollFollow({ watch: text });\n  return <div ref={follow.containerRef} onScroll={follow.onScroll} />;\n}\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写外部目标导航直接阻断（规范 P22）", ({ repo }) => {
    repo.write(
      "src/components/studio/OpenFolder.tsx",
      "export function O({ url }: { url: string }) {\n  return <div onClick={() => { window.location.href = url; }}>打开</div>;\n}\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P22");
    expect(output).toContain("src/components/studio/OpenFolder.tsx");
  });

  test("对内的路由跳转不被 P22 计（那是 router.push，不是交给外部程序）", ({ repo }) => {
    repo.write(
      "src/components/studio/GoPage.tsx",
      'import { useRouter } from "next/navigation";\nexport function G() {\n  const router = useRouter();\n  return <div onClick={() => router.push("/studio")}>去工作室</div>;\n}\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写「标签 + 控件」的表单行直接阻断（规范 P23）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawField.tsx",
      'export function F({ v, on }: { v: string; on: (s: string) => void }) {\n  return (\n    <label className="block">\n      <span className="text-ink-faint mb-1.5 block text-[11px]">名称</span>\n      <input value={v} onChange={(e) => on(e.target.value)} />\n    </label>\n  );\n}\n',
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P23");
    expect(output).toContain("src/components/studio/RawField.tsx");
  });

  test("整块可点的开关行（label 包住 Switch）不被 P23 计", ({ repo }) => {
    /* 那是另一种形态 —— 标签与控件**并排**、点哪都切换；
     * `FormField` 的块级标签行套上去会改掉那条排布（§16.2.4.2 第 9 条）。
     * P78 升硬闸后本 fixture 会被 P78（视图层裸 `<label>`）拦下、但不是
     * P23 拦的：断言只看「P23 没被计」。 */
    repo.write(
      "src/components/studio/SwitchRow.tsx",
      'export function S({ v, on }: { v: boolean; on: (b: boolean) => void }) {\n  return (\n    <label className="flex cursor-pointer items-center justify-between gap-2">\n      <span className="text-ink-soft">显示网格</span>\n      <Switch checked={v} onCheckedChange={on} />\n    </label>\n  );\n}\n',
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P78");
    expect(output).not.toMatch(/P23\s*→/);
  });

  test("使用 FormField 的文件不再被 P23 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/OkField.tsx",
      /* ⚠️ 取值走 `textHandler`：本用例验的是**P23 不误伤**，
       * 而 `(e) => on(e.target.value)` 那个写法本身是 P62 的账 ——
       * 两件事混在一个 fixture 里会让「验 P23」意外地也被 P62 判红
       *（与 P30/P37 的 busyId fixture 互相串是同款问题）。 */
      'import { FormField } from "~/components/ui/form-field";\nimport { textHandler } from "~/lib/form-props";\nexport function F({ v, on }: { v: string; on: (s: string) => void }) {\n  return (\n    <FormField label="名称" id="n">\n      {(a11y) => <input {...a11y} value={v} onChange={textHandler(on)} />}\n    </FormField>\n  );\n}\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P24 / P25 / P26：本批三条硬闸（规范 §16.2.4.27 ~ §16.2.4.29）────
   *
   * 三条同样按**形态**取锚点（`readAs*` / `.text()` 调用、
   * `localStorage.*Item` 调用、`onKeyDown` 里判 `"Enter"`），
   * 每条都配反面用例 —— 判据太宽会逼下一个人改坏代码去迎合它。 */
  test("视图里自写读文件直接阻断（规范 P24）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawRead.tsx",
      [
        "export function R({ file }: { file: File }) {",
        '  const [text, setText] = useState("");',
        "  useEffect(() => {",
        "    void file.text().then(setText);",
        "  }, [file]);",
        "  return <pre>{text}</pre>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P24");
    expect(output).toContain("src/components/studio/RawRead.tsx");
  });

  test("手搓 FileReader 的 readAs* 也被 P24 计（两种写法都要数）", ({ repo }) => {
    repo.write(
      "src/components/studio/RawReader.tsx",
      [
        "export function R({ file }: { file: File }) {",
        '  const [url, setUrl] = useState("");',
        "  useEffect(() => {",
        "    const reader = new FileReader();",
        "    reader.onload = () => setUrl(String(reader.result));",
        "    reader.readAsDataURL(file);",
        "  }, [file]);",
        "  return <div>{url}</div>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P24");
  });

  test("读 fetch 响应体（res.text()）不被 P24 计 —— 那是网络读取", ({ repo }) => {
    repo.write(
      "src/components/studio/FetchText.tsx",
      [
        "export async function F(url: string) {",
        "  const res = await fetch(url);",
        "  const body = await res.text();",
        "  return body;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });
});
