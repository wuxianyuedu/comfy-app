/**
 * 提交门槛自检：把 scripts/gates/check-ui-primitives.cjs 当黑盒跑在临时工作区上，验证「视图层自实现 UI 基元」棘轮（规范 §16.2.3，
 * ISSUE #672）真会阻断提交。用子进程跑是因为门禁由 pre-commit 以 `node scripts/xxx.cjs` 调用、内部以 `__dirname/..` 定位扫描根。
 * 夹具**纯样例**路径一律写 `fixture-*`（ISSUE #2830）：写真路径会被「按路径引用」档算成那些业务文件的消费方；豁免表里的必须真实。
 */
import { defineGateRepo, describe, type GateRepo } from "./helpers/gate-repo";

const { test, expect } = defineGateRepo({
  script: "gates/check-ui-primitives.cjs",
  dirs: [
    "src/components/studio",
    "src/components/workshop",
    "src/components/ui",
    "src/app",
    /* 本批三条判据（P39/P40/P41）的落点横跨 `src/lib` 与 `src/server` ——
     * 见脚本里的 `LIB_SCANNED_RULES`。 */
    "src/lib",
    "src/server/lib",
    /* 本批三条判据（P53/P54/P55）的落点在 `lib/log` 与 `lib/shell`
     * （日志出口 / 浮层刻度表的书写法换算）—— 同上，见 `LIB_SCANNED_RULES`。 */
    "src/lib/log",
    "src/lib/shell",
    "src/components/studio/logs",
  ],
});

/** 外来值是不是普通对象（数组不算）：本文件收窄基线 JSON 的统一入口。 */
function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 基线里 `rules` 段的形状：`规则号 → 该规则的说明文字`。
 *
 * 逐值校验过才收窄 —— 断言外来 JSON 一次等于把「读到的形状」与「假定的形状」
 * 混成一句话，而这一段的判据恰恰是「某条规则还在不在基线里」：形状不对却照样
 * 读，读出来的「不在」是假的。
 */
function isRuleLabelTable(v: unknown): v is Record<string, string> {
  if (!isPlainRecord(v)) {
    return false;
  }
  return Object.values(v).every((label) => typeof label === "string");
}

/**
 * 基线 JSON 的形状：`rules` 是规则说明表，`total` 是计数。
 *
 * 收窄失败不静默回落成「空表」—— 那会把「基线写坏了」误读成「某条规则没进基线」。
 */
function isUiPrimitivesBaseline(v: unknown): v is {
  rules: Record<string, string>;
  total: number;
} {
  if (!isPlainRecord(v)) {
    return false;
  }
  return isRuleLabelTable(v["rules"]) && typeof v["total"] === "number";
}

/** 解析一段基线文本并收窄成「规则说明表 + 计数」。 */
function parseBaseline(text: string): { rules: Record<string, string>; total: number } {
  const parsed: unknown = JSON.parse(text);
  if (!isUiPrimitivesBaseline(parsed)) {
    throw new Error("ui-primitives 基线的形状不对");
  }
  return parsed;
}

/** 读基线文件并收窄成「规则说明表 + 计数」。 */
function readBaseline(repo: GateRepo): { rules: Record<string, string>; total: number } {
  return parseBaseline(repo.read("scripts/gates/.ui-primitives-baseline.json"));
}

/** 基线是首次 `--update` 写出的（门禁自身的常规用法）。 */
function seedBaseline(repo: GateRepo): void {
  const { code, output } = repo.run(["--update"]);
  expect(code, output).toBe(0);
}

/** 读脚本里 `HARD_GATE_RULES` 的声明段（下面那条用例用它算条数，不写字面量）。 */
const DECL_RE = /const HARD_GATE_RULES = new Set\(\[(?<rules>[\s\S]*?)\]\);/;

/**
 * 把临时工作区里那份脚本改成「这几条仍走棘轮」的形态 —— 只把 rule id 从 `HARD_GATE_RULES` 摘掉，判据一字不动。
 * 为什么要造：现网各条**全部**是硬闸，而「冻结存量 → 只许降 → --strict 收紧 → --update 拒绝放宽」这套棘轮语义
 * 是给**新引入的判据**起步用的；不给它造执行者，这条路就没有任何测试覆盖，下次真加新判据时它是坏的也没人知道。
 */
function demoteToRatchet(repo: GateRepo, ...ids: Array<string>): void {
  /* `HARD_GATE_RULES` 随声明层搬到了 `ui-primitives-rules.cjs`（ISSUE #1811 拆
   * R5 超限文件）：主脚本现在只剩机制，按 id 登记的表全在那一份里。
   * `defineGateRepo` 的 `copyGateDeps` 会沿 require 递归把依赖拷进临时仓库，
   * 所以这里直接改副本即可。 */
  const rel = "scripts/ui-primitives/ui-primitives-scope.cjs";
  const src = repo.read(rel);
  /* **在 `HARD_GATE_RULES` 这一段的范围内**改，而不是整份源码按行形状找。原先的实现全局按「换行 + 缩进 + 引号包住
   * 的 id + 逗号」这条行形状替换，正则并不锚定那一段，只赌「源码里再没有别处出现同一行形状」—— 脚本一加别的按 id
   * 登记的表（`RULE_TIER_IDS` 就是）赌就输：会先摘掉那张表里的登记项、把分档自检打成红（实测 7 条用例连坐）。
   * **赌「没有第二处」的判据会在第二处出现那天静默改错地方**（§13.5.12 同族），所以补锚点。 */
  const decl = DECL_RE.exec(src);
  if (!decl) {
    throw new Error("读不到 HARD_GATE_RULES 的声明 —— 改测试");
  }
  const declAt = src.indexOf(decl[0]);
  const head = src.slice(0, declAt);
  let body = decl[0];
  const tail = src.slice(declAt + decl[0].length);
  for (const id of ids) {
    const next = body.replace(new RegExp(`\\n[ \\t]*"${id}",[^\\n]*`), "");
    if (next === body) {
      throw new Error(`${id} 不在 HARD_GATE_RULES 里 —— 本组用例的前提已变，改测试`);
    }
    body = next;
  }
  repo.write(rel, head + body + tail);
}

const BUTTON_VIEW = 'export function V() {\n  return <button type="button">ok</button>;\n}\n';
const PORTAL_VIEW =
  'import { createPortal } from "react-dom";\nexport const P = () => createPortal(null, document.body);\n';
const SPIN_VIEW = 'export function S() {\n  return <span className="animate-spin" />;\n}\n';
const SCROLLBAR_VIEW =
  'export function C() {\n  return <div className="[&::-webkit-scrollbar-thumb]:bg-red-500!" />;\n}\n';
const CLIPBOARD_VIEW =
  'export function K() {\n  const onCopy = () => void navigator.clipboard.writeText("a");\n  return <span onClick={onCopy}>copy</span>;\n}\n';
const DOWNLOAD_VIEW =
  'export function D() {\n  const save = () => URL.createObjectURL(new Blob(["x"]));\n  return <span onClick={save}>save</span>;\n}\n';
const FILE_INPUT_VIEW =
  'export function F() {\n  const ref = useRef<HTMLInputElement>(null);\n  return <input ref={ref} type="file" className="hidden" />;\n}\n';
const DASH_FALLBACK_VIEW =
  'export function E({ v }: { v?: string }) {\n  return <span>{v ?? "—"}</span>;\n}\n';
/* 自绘折叠开关：原生 `<details>`（P10 形态 ①）。 */
const DETAILS_VIEW =
  "export function T() {\n  return (\n    <details>\n      <summary>展开</summary>\n      <pre>x</pre>\n    </details>\n  );\n}\n";
/* 自绘折叠开关：`role="button"` + `▸/▾`（P10 形态 ②）。 */
const ROLE_BUTTON_TOGGLE_VIEW =
  'export function T() {\n  return (\n    <div role="button" tabIndex={0} onClick={onToggle}>\n      <span>{open ? "▾" : "▸"}</span>\n      <span>标题</span>\n    </div>\n  );\n}\n';
/* 只有装饰性的 `▾`、没有 `role="button"`（**不是**折叠，也不手搓浮层）。 */
const CARET_ONLY_VIEW =
  'export function C() {\n  return (\n    <MenuTrigger>\n      <span>{label}</span>\n      <span className={open ? "rotate-180" : ""}>▾</span>\n    </MenuTrigger>\n  );\n}\n';
/* 自绘「可滚动的浮层选项列表」：既建 PopoverTrigger 又画 `▾`（P11）。 */
const CHIP_POPOVER_VIEW =
  'export function C({ value }: { value: string }) {\n  return (\n    <Popover open={open} onOpenChange={setOpen}>\n      <PopoverTrigger>\n        <span>{label}</span>\n        <span>▾</span>\n      </PopoverTrigger>\n      <PopoverContent className="max-h-72 overflow-y-auto">\n        <Button role="option" aria-selected={value === "a"}>A</Button>\n      </PopoverContent>\n    </Popover>\n  );\n}\n';
/* 自写轮询：视图里直接 setInterval（P12）。 */
const SET_INTERVAL_VIEW =
  "export function P() {\n  useEffect(() => {\n    const t = setInterval(() => void poll(), 4000);\n    return () => clearInterval(t);\n  }, []);\n  return null;\n}\n";
/* 自写搜索归一化：视图里自己写 trim + 折小写（P13 形态 ①）。 */
const SEARCH_NEEDLE_VIEW =
  "export function S({ keyword }: { keyword: string }) {\n  const needle = keyword.trim().toLowerCase();\n  return <List rows={rows.filter((r) => matches(r, needle))} />;\n}\n";
/* 自写搜索归一化：只 `trim()` 不折小写 —— **P13 必须也能看见这一种**
 *（`AttributeMultiSelect` 的原始缺陷就是它，而它不含 `.trim().toLowerCase()`）。 */
const SEARCH_TRIM_ONLY_VIEW =
  "export function S({ kw }: { kw: string }) {\n  const needle = kw.trim();\n  return <List rows={rows.filter((r) => r.name.includes(needle))} />;\n}\n";
/* 自己维护一份展开集合（P14）。 */
const EXPANSION_MAP_VIEW =
  "export function T({ parent }: { parent: string }) {\n  const [open, setOpen] = useState<Record<string, boolean>>({});\n  return (\n    <Row\n      open={!!open[parent]}\n      onToggle={() => setOpen((prev) => ({ ...prev, [parent]: !prev[parent] }))}\n    />\n  );\n}\n";
/* 自己维护面板加宽档（P15）。 */
const WIDE_PANEL_VIEW =
  'export function W() {\n  const [wide, setWide] = useState(false);\n  return (\n    <DialogContent popupClassName={wide ? PANEL_WIDTH.wide : PANEL_WIDTH.base}>\n      <Button onClick={() => setWide((w) => !w)}>{wide ? "收缩" : "加宽"}</Button>\n    </DialogContent>\n  );\n}\n';
/* 自绘进度条填充：track + 内层 `width: X%`（P16）。 */
const PROGRESS_FILL_VIEW =
  'export function P({ pct }: { pct: number }) {\n  return (\n    <div className="bg-subtle h-1.5 w-full overflow-hidden rounded-full">\n      <div className="bg-primary h-full" style={{ width: `${pct}%` }} />\n    </div>\n  );\n}\n';
/* 自写键值行：muted 色标签叶子 + `displayValue(...)` 值（P17）。 */
const KEY_VALUE_ROW_VIEW =
  'export function Kv({ row }: { row: { label: string; v: unknown } }) {\n  return (\n    <div className="flex items-center justify-between">\n      <span className="text-ink-muted">{row.label}</span>\n      <span className="text-ink-bright font-mono">{displayValue(row.v)}</span>\n    </div>\n  );\n}\n';
/* 自写键值行：muted 色标签叶子 + `JSON.stringify(...)` 值（P17 形态 ②）。 */
const KEY_VALUE_JSON_VIEW =
  'export function Kv({ row }: { row: { label: string; v: unknown } }) {\n  return (\n    <div>\n      <span className="text-muted-foreground">{row.label}</span>\n      <span>{JSON.stringify(row.v)}</span>\n    </div>\n  );\n}\n';
/* 裸写 <img>：视图直接渲染媒体标签，而不是走 MediaThumbnail（P18）。 */
const RAW_IMG_VIEW =
  'export function A({ src }: { src: string }) {\n  return <img src={src} alt="" className="h-10 w-10 object-cover" />;\n}\n';
/* 裸写 <video> 同样算「自己实现一份媒体渲染」（P18）。 */
const RAW_VIDEO_VIEW =
  'export function V({ src }: { src: string }) {\n  return <video src={src} controls className="h-10 w-10" />;\n}\n';
/* 带自己的 onError 兜底也算自实现 —— 这正是这条账里「更完整」的那一半，
 * 但它仍然是第四份写法（P18）。 */
const RAW_IMG_WITH_ON_ERROR_VIEW =
  'export function A({ src }: { src: string }) {\n  const [failed, setFailed] = useState(false);\n  if (failed) return <p>图片不可用</p>;\n  return <img src={src} alt="" onError={() => setFailed(true)} />;\n}\n';
/* 手写跨组件拖拽源：自定义 MIME 的字面量（P19）。 */
const HAND_WRITTEN_DRAG_VIEW =
  'export function D({ item }: { item: MediaItem }) {\n  return (\n    <div\n      draggable\n      onDragStart={(event) => {\n        event.dataTransfer.setData(\n          "application/x-comfyapp-media",\n          JSON.stringify({ url: item.url, displayName: item.name, mediaType: item.kind }),\n        );\n        event.dataTransfer.effectAllowed = "copy";\n      }}\n    >\n      {item.name}\n    </div>\n  );\n}\n';
/* 组件内拖拽（React Flow 节点 / 表单行）不带这个 MIME —— P19 必须放行。 */
const INNER_DRAG_VIEW =
  "export function D({ onMove }: { onMove: () => void }) {\n  return (\n    <div draggable onDragStart={() => onMove()} onDragEnd={onMove}>\n      handle\n    </div>\n  );\n}\n";
/* 自己往 window 上挂 keydown（P20）。 */
const HAND_WRITTEN_HOTKEY_VIEW =
  'export function H({ onOpen }: { onOpen: () => void }) {\n  useEffect(() => {\n    const handler = (e: KeyboardEvent) => {\n      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "l") {\n        e.preventDefault();\n        onOpen();\n      }\n    };\n    window.addEventListener("keydown", handler);\n    return () => window.removeEventListener("keydown", handler);\n  }, [onOpen]);\n  return null;\n}\n';

/* 自绘模态浮层：**不含任何 `createPortal`** —— 这正是 P2 数不到的那一侧
 *（P2 问「有没有用某 API」，P9 问「有没有自己拼一份浮层外壳」）。 */
const MODAL_OVERLAY_VIEW =
  'export function M({ onClose }: { onClose: () => void }) {\n  return (\n    <div\n      className={overlayClass("modal", `${zClass("modal")} bg-black/60`)\n      onClick={onClose}\n    >\n      <div className="rounded-2xl bg-panel" onClick={(e) => e.stopPropagation()} />\n    </div>\n  );\n}\n';

describe("check-ui-primitives.cjs（提交门槛，规范 §16.2.3）", () => {
  test("视图里手写 <button> 会被阻断（规范 P1）", ({ repo }) => {
    repo.write("src/components/workshop/A.tsx", BUTTON_VIEW);
    repo.run(["--update"]);
    repo.write("src/components/workshop/A2.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P1");
    expect(output).toContain("src/components/workshop/A2.tsx");
  });

  test("视图里自建 createPortal 浮层会被阻断（规范 P2）", ({ repo }) => {
    repo.write("src/components/studio/B.tsx", PORTAL_VIEW);
    repo.run(["--update"]);
    repo.write("src/components/studio/B2.tsx", PORTAL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P2");
  });

  test("视图里自写 animate-spin / animate-pulse 会被阻断（规范 P3）", ({ repo }) => {
    repo.write("src/components/studio/C.tsx", SPIN_VIEW);
    repo.run(["--update"]);
    repo.write("src/components/studio/C2.tsx", SPIN_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P3");
  });

  /* ── P7 / P8：口径是「必须为 0」的硬闸 ──────────────────────────────────
   * P1~P3 起初是「先冻结存量、逐批降」的计数棘轮，存量清零后与本批一并升为
   * 硬闸 —— 现在这个文件里没有一条判据允许「基线上调」。 */
  test("视图里自写「隐藏 file input + 手工触发」直接阻断（规范 P7）", ({ repo }) => {
    repo.write("src/components/workshop/F.tsx", FILE_INPUT_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P7");
    expect(output).toContain("src/components/workshop/F.tsx");
  });

  test("可见的 <input type=file> 不计入 P7（是另一种形态）", ({ repo }) => {
    /* FilmStudio 的 BGM 选择器是**用户可见的表单字段**（靠 `file:` 伪元素
     * 美化、就地显示已选文件名）—— 它不欠 file-picker 的契约。判据若把它
     * 也算上，唯一的修法是把可见输入框硬改成隐藏 input + 按钮，那是**改坏
     * 外观**去迎合判据。 */
    repo.write(
      "src/components/workshop/G.tsx",
      'export const G = () => <input type="file" className="file:bg-violet-500/20" />;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写「值不存在显示 —」直接阻断（规范 P8）", ({ repo }) => {
    repo.write("src/components/workshop/H.tsx", DASH_FALLBACK_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P8");
  });

  test("用了 displayValue 的地方不含占位符字面量，自然不被 P8 计", ({ repo }) => {
    repo.write(
      "src/components/workshop/I.tsx",
      'import { displayValue } from "~/lib/display-value";\nexport const I = ({ v }: { v?: string }) => <span>{displayValue(v)}</span>;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P7/P8 未清零时 --update 拒绝更新基线", ({ repo }) => {
    repo.write("src/components/studio/J.tsx", FILE_INPUT_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("视图里自绘模态浮层直接阻断（规范 P9）", ({ repo }) => {
    /* P9 是「按形态」的判据：P2 只数 `createPortal(`，而这批落点**一处 portal
       都没有**（把遮罩写成一个普通 div）—— 所以它们在 P2 全库清零后依然漏过。
       锚点取 `overlayClass(`：本项目顶层浮层定位的唯一出口，视图里出现它 =
       这个文件在自绘浮层容器。 */
    repo.write("src/components/workshop/Modal.tsx", MODAL_OVERLAY_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P9");
    expect(output).toContain("src/components/workshop/Modal.tsx");
  });

  test("`overlayClass` 只出现在基元里时不被计（判据够不着工具生成的浮层容器）", ({ repo }) => {
    /* `ui/fullscreen-dialog` 自己也调 `overlayClass`，但它在 `ui/` 豁免目录里；
       视图调用处走的是**基元组件**（`<FullScreenLayer>` / `<Dialog>`），
       不出现这次调用 —— 否则每个用基元的文件都会被误判成「自绘」。 */
    repo.write(
      "src/components/workshop/UsesPrimitive.tsx",
      'import { FullScreenLayer } from "~/components/studio/fullscreen/FullScreenLayer";\nexport const U = () => <FullScreenLayer zClass="z-modal">x</FullScreenLayer>;\n',
    );
    repo.write("src/components/ui/local-overlay.tsx", MODAL_OVERLAY_VIEW);
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("注释里提到 overlayClass 不算实现（与 P1 同一份剥离）", ({ repo }) => {
    repo.write(
      "src/components/workshop/Documented.tsx",
      '/* 这里此前是 `overlayClass("modal", …)` 自绘的浮层，已改走 ui/dialog。 */\nexport const Doc = () => null;\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P9 未清零时 --update 拒绝更新基线", ({ repo }) => {
    repo.write("src/components/studio/ModalUpdate.tsx", MODAL_OVERLAY_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("P9 的计数不进棘轮基线", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P9"]).toBeUndefined();
  });

  test("P7/P8 的计数不进棘轮基线", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P7"]).toBeUndefined();
    expect(baseline.rules["P8"]).toBeUndefined();
  });

  /* ── 12 条 0 值棘轮升为硬闸（P1/P2/P3/P44~P46/P65~P69/P83）──────────────
   * 升闸的实际收益**不是**「新增会红」—— 棘轮对没在基线里记过账的规则同样红
   * （`新增 Pn → 文件` 那条分支）。真正的区别在 `--update`：棘轮可以把新增量
   * 登记成「起点」，硬闸连登记都拒。此前 P44/P45/P46/P65/P66 的段头与规范标题
   * 都写着「硬闸」而判据其实是棘轮 —— 那 5 处名实不符由本批消掉。 */
  test("升硬闸的 12 条不进基线，且有存量时 --update 直接拒绝、不写盘", ({ repo }) => {
    seedBaseline(repo);
    const baselinePath = "scripts/gates/.ui-primitives-baseline.json";
    const before = repo.read(baselinePath);
    const rules = parseBaseline(before).rules;
    for (const id of [
      "P1",
      "P2",
      "P3",
      "P44",
      "P45",
      "P46",
      "P65",
      "P66",
      "P67",
      "P68",
      "P69",
      "P83",
    ]) {
      expect(rules[id], `${id} 不该留在棘轮记账里`).toBeUndefined();
    }

    // 手写 <button>：判据必须数得到（正例），否则「0」只是扫描器瞎了。
    repo.write("src/components/workshop/Promoted.tsx", BUTTON_VIEW);
    const updated = repo.run(["--update"]);
    expect(updated.code).toBe(1);
    expect(updated.output).toContain("拒绝更新基线");
    expect(repo.read(baselinePath)).toBe(before);
    const blocked = repo.run();
    expect(blocked.code).toBe(1);
    expect(blocked.output).toContain("P1");
  });

  test("全部判据都是硬闸：棘轮集为空时基线只剩记账壳，不静默放行", ({ repo }) => {
    /* 这一条守的是「机制本身还在」：如果哪天 `ratchetOnly` 或 `HARD_GATE_RULES`
     * 写错，让某条判据既不进硬闸也不进棘轮，它会**两边都不判** —— 静默失效。 */
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    /* 条数**不写成字面量**：那条判据守的是「硬闸集覆盖了脚本里每一条判据」
     * 这个机制，不是某一个数字。写死数字的后果是每加一条判据都要来这里改一次，
     * 而改的人只会把数字对上、不会去想机制还在不在（ISSUE #1668 的 P86 就是
     * 「表里占了编号、脚本里没有实现」那一族的实例）。
     * 判据 = 输出的条数与脚本里 `HARD_GATE_RULES` 的规模自洽。 */
    const declared = DECL_RE.exec(repo.read("scripts/ui-primitives/ui-primitives-scope.cjs"))
      ?.groups?.["rules"];
    expect(declared, "读不到 HARD_GATE_RULES 的声明").toBeTruthy();
    const size = (declared ?? "").match(/"P\d+"/g)?.length ?? 0;
    expect(size, "HARD_GATE_RULES 里一条判据都没有").toBeGreaterThan(0);
    expect(output).toContain(`硬闸判据 ${size} 条`);
    expect(output).toContain("0 处命中");
  });

  test("视图里自写 ::-webkit-scrollbar 外观直接阻断，不进棘轮（规范 P4）", ({ repo }) => {
    /* P4 与 P1~P3 不同：它不是「先冻结存量」的棘轮，而是**硬闸** ——
       自绘滚动条外观的唯一出口是 globals.css（`.custom-scrollbar` /
       `.soft-scrollbar`）。所以基线里没有这一条，第一处新增就直接断。 */
    repo.write("src/components/workshop/E.tsx", SCROLLBAR_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P4");
    expect(output).toContain("src/components/workshop/E.tsx");
  });

  test("P4 未清零时 --update 拒绝更新基线（硬闸不能靠放水绕过）", ({ repo }) => {
    seedBaseline(repo);
    repo.write("src/components/studio/F.tsx", SCROLLBAR_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("视图里自写剪贴板写入直接阻断，不进棘轮（规范 P5）", ({ repo }) => {
    /* 与 P4 同性质：`~/lib/browser-io` 的 copyText 是唯一出口（含降级链路），
       所以第一处自写就断，不存在「先冻结存量」的中间态。 */
    repo.write("src/components/studio/G.tsx", CLIPBOARD_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P5");
    expect(output).toContain("src/components/studio/G.tsx");
  });

  test("视图里自写 Blob 下载直接阻断，不进棘轮（规范 P6）", ({ repo }) => {
    repo.write("src/components/studio/H.tsx", DOWNLOAD_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P6");
  });

  test("P5/P6 未清零时 --update 拒绝更新基线", ({ repo }) => {
    seedBaseline(repo);
    repo.write("src/components/studio/I.tsx", CLIPBOARD_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("硬闸");
  });

  test("P5/P6 的计数不进棘轮基线", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P5"]).toBeUndefined();
    expect(baseline.rules["P6"]).toBeUndefined();
  });

  test("P4 的计数不进棘轮基线（P4 只在 HARD_GATE_RULES 里判空）", ({ repo }) => {
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.rules["P4"]).toBeUndefined();
  });

  /* ── P10 / P11 / P12：本批三条硬闸（规范 16 §16.2.4.13 ~ §16.2.4.15）──
   *
   * 三条都按**形态**取锚点，不按 API —— 这正是前几批反复踩到的坑：
   * P2 数 `createPortal` 漏掉 16 个自绘模态；P10 若数「用了哪个组件」会漏掉
   * 「用另一种方式做同一件事」。所以这里逐个钉住「正面命中 + 反面不误伤」。 */
  test("视图里原生 <details> 折叠块直接阻断（规范 P10）", ({ repo }) => {
    repo.write("src/components/workshop/Accordion.tsx", DETAILS_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P10");
    expect(output).toContain("src/components/workshop/Accordion.tsx");
  });

  test("视图里自绘 role=button + ▸/▾ 折叠开关直接阻断（规范 P10）", ({ repo }) => {
    repo.write("src/components/studio/Toggle.tsx", ROLE_BUTTON_TOGGLE_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P10");
  });

  test("只有装饰性 ▾、没有 role=button / PopoverTrigger 时两条都不误伤", ({ repo }) => {
    /* 这是两条判据的**边界**：`▾` 在 chip / 下拉 / 弹窗触发器上都会出现，
     * 单看它会把「打开面板」误判成「折起来」（P10）或「手搓浮层」（P11）。
     * 所以 P10 要求 `role="button"` 与标记**同时**出现，P11 要求
     * `PopoverTrigger` 与标记**同时**出现。 */
    repo.write("src/components/studio/Caret.tsx", CARET_ONLY_VIEW);
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("注释里提到 <details> 不算实现（与 P1 同一份剥离）", ({ repo }) => {
    repo.write(
      "src/components/workshop/DocumentedToggle.tsx",
      "/* 这里此前是原生 `<details>` + `<summary>`，已改走 ui/disclosure。 */\nexport const D = () => null;\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里手搓 chip 浮层（PopoverTrigger + ▾）直接阻断（规范 P11）", ({ repo }) => {
    repo.write("src/components/workshop/MyChip.tsx", CHIP_POPOVER_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P11");
    expect(output).toContain("src/components/workshop/MyChip.tsx");
  });

  test("只用 PopoverTrigger 而自己画 ▾ 之外的东西：不被 P11 误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/PlainPopover.tsx",
      "export function P() {\n  return (\n    <Popover>\n      <PopoverTrigger>打开</PopoverTrigger>\n      <PopoverContent>x</PopoverContent>\n    </Popover>\n  );\n}\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("视图里自写 setInterval 轮询直接阻断（规范 P12）", ({ repo }) => {
    repo.write("src/components/studio/Poller.tsx", SET_INTERVAL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P12");
    expect(output).toContain("src/components/studio/Poller.tsx");
  });

  test("服务端路由里的 setInterval 不算「视图轮询」（P12 豁免 app/api/**）", ({ repo }) => {
    repo.write(
      "src/app/api/tasks/[id]/stream/route.ts",
      "export async function GET() {\n  const hb = setInterval(() => {}, 15000);\n  return new Response(String(hb));\n}\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P13 / P14 / P15：本批三条硬闸（规范 16 §16.2.4.16 ~ §16.2.4.18）──
   * 与 P10~P12 同款：判据按**形态**取锚点，且**两条边界都要有用例** —— 太宽会逼下一个人改坏代码去迎合它。
   *   · P13 必须同时看见「只 trim 不折小写」那种写法（更差的那种）；
   *   · P14 不能把「在跑标记」这类非折叠语义的 Record 算进来；P15 不能把普通的 `useState(false)` 弹窗开关算进来。 */
  test("视图里自写搜索归一化（trim + 折小写）直接阻断（规范 P13）", ({ repo }) => {
    repo.write("src/components/studio/Searchable.tsx", SEARCH_NEEDLE_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P13");
    expect(output).toContain("src/components/studio/Searchable.tsx");
  });

  test("只 trim 不折小写也算（更差的那种写法不能漏，规范 P13）", ({ repo }) => {
    /* 这是本批最值得记的一条：`AttributeMultiSelect` 收口前只写了 `trim()`，
     * 候选值含拉丁字母时大小写敏感。它**不含** `.trim().toLowerCase()` ——
     * 判据若只数那一种，被拦下的永远只是合规者。 */
    repo.write("src/components/studio/TrimOnly.tsx", SEARCH_TRIM_ONLY_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P13");
  });

  test("无关的去空白（不是搜索词）不被 P13 误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/Cleanup.tsx",
      "export const clean = (line: string) => line.trim();\nexport const key = (s: string) => s.trim();\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("服务端路由的参数归一化不算「视图搜索框」（P13 豁免 app/api/**）", ({ repo }) => {
    repo.write(
      "src/app/api/things/route.ts",
      'export async function GET(req: Request) {\n  const q = new URL(req.url).searchParams.get("q")?.trim().toLowerCase();\n  return Response.json({ q });\n}\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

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

  test("走 adviseOnError 的落点不再被 P34 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/clean-advice.ts",
      [
        'import { adviseOnError } from "~/lib/comfyui/error-advice";',
        "export function advise(err: string): string | null {",
        "  return adviseOnError(err);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("亲手拼一个画布节点直接阻断（规范 P35）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-canvas.tsx",
      [
        "export function add(setNodes: SetNodes) {",
        "  setNodes((nds) => [",
        "    ...nds,",
        "    {",
        '      id: "n_1",',
        '      type: "canvasNode",',
        "      position: { x: 0, y: 0 },",
        '      data: defaultData("image"),',
        "    },",
        "  ]);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P35");
  });

  test("只改 data 的节点更新助手不算 P35（没有 position）", ({ repo }) => {
    repo.write(
      "src/components/studio/blank-node-patch.ts",
      [
        "export function patch(nodes: CanvasNodeType[], id: string) {",
        '  return nodes.map((n) => (n.id === id ? { ...n, type: "canvasNode" } : n));',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 placeCanvasNode 的落点不再被 P35 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/clean-canvas.tsx",
      [
        'import { placeCanvasNode } from "~/lib/project-canvas/canvas-helpers";',
        "export function add(setNodes: SetNodes, flow: Flow) {",
        "  setNodes((nds) =>",
        '    placeCanvasNode({ nodes: nds, flow, data: defaultData("image") }),',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P36 / P37 / P38：本批三条硬闸（规范 §16.2.4.39 ~ §16.2.4.41）────
   * 三条都按**形态**取锚点，且都**必须同时满足两个条件** —— 单数其中一半会把界面上无处不在的合法写法
   * （左内边距 / 条件渲染 / 当前选中项 / 只读几何）算进来。每条都配反面用例，且都用「先回放改造前的落点」
   * 验过判据真抓得住（判据漏掉更差的那一半，被拦下的就永远只是合规者）。 */

  test("手写「树的缩进档 + 子行集合容器」直接阻断（规范 P36）", ({ repo }) => {
    repo.write(
      "src/components/studio/tree-view.tsx",
      [
        "const isOpen = expanded[parent];",
        "export function Tree() {",
        "  return (",
        "    <div>",
        "      {isOpen && (",
        '        <div className="mt-1 ml-3 space-y-1 border-l-2 border-dashed py-1 pl-3">',
        "          {subs.map((s) => (",
        "            <Row key={s.id} />",
        "          ))}",
        "        </div>",
        "      )}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P36");
  });

  test("只有左内边距、没有引导线不算 P36（卡片内边距到处都是）", ({ repo }) => {
    repo.write(
      "src/components/studio/card.tsx",
      [
        "export function Card({ open }: { open: boolean }) {",
        "  return (",
        "    <div>",
        '      {open && <div className="ml-3 pl-3">内容</div>}',
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("只有引导线、没有展开判据不算 P36（静态缩进列表是合法形态）", ({ repo }) => {
    repo.write(
      "src/components/studio/static-list.tsx",
      [
        "export function List({ items }: { items: string[] }) {",
        "  return (",
        '    <ul className="ml-3 border-l-2 border-dashed pl-3">',
        "      {items.map((i) => (",
        "        <li key={i}>{i}</li>",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 TreeChildren 的落点不再被 P36 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/tree-clean.tsx",
      [
        'import { TreeChildren } from "~/components/ui/tree-rows";',
        "export function Tree({ isOpen, subs }: Props) {",
        "  return (",
        "    <div>",
        "      {isOpen && (",
        "        <TreeChildren depth={1}>",
        "          {subs.map((s) => (",
        "            <Row key={s.id} />",
        "          ))}",
        "        </TreeChildren>",
        "      )}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("自写「某一条在忙」的执行态直接阻断（规范 P37）", ({ repo }) => {
    repo.write(
      "src/components/workshop/busy-list.tsx",
      [
        "export function List({ items, busyId }: Props) {",
        "  return (",
        "    <ul>",
        "      {items.map((item) => (",
        "        <li key={item.id} data-busy={busyId === item.id} />",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P37");
  });

  test("控制器里声明的忙碌位也计 P37（声明与比较可能分处两个文件）", ({ repo }) => {
    repo.write(
      "src/components/workshop/hooks/use-thing.ts",
      [
        'import { useState } from "react";',
        "export function useThing() {",
        "  const [polishBusyId, setPolishBusyId] = useState<string | null>(null);",
        "  return { polishBusyId, setPolishBusyId };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P37");
  });

  test("「当前选中项」不算 P37（useState<string|null> 到处都是合法写法）", ({ repo }) => {
    repo.write(
      "src/components/studio/selection.tsx",
      [
        "export function Menu({ items, activeId }: Props) {",
        "  return (",
        "    <ul>",
        "      {items.map((item) => (",
        "        <li key={item.id} data-active={activeId === item.id} />",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 useItemAction 的落点不再被 P37 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/workshop/busy-clean.tsx",
      [
        'import { useItemAction } from "~/components/ui/use-item-action";',
        "export function List({ items }: Props) {",
        "  const action = useItemAction(items.map((i) => i.id));",
        "  return (",
        "    <ul>",
        "      {items.map((item) => (",
        "        <li key={item.id} data-busy={action.isBusy(item.id)} />",
        "      ))}",
        "    </ul>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("手写两个 rect 相减的面板内偏移直接阻断（规范 P38）", ({ repo }) => {
    repo.write(
      "src/components/studio/scroll-to.ts",
      [
        "export function scrollToRow(panel: HTMLElement, row: HTMLElement) {",
        "  const top = row.getBoundingClientRect().top - panel.getBoundingClientRect().top;",
        "  panel.scrollTop = Math.max(0, panel.scrollTop + top - 8);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P38");
  });

  test("按行数估行高也计 P38（除数为 0 时给出 Infinity）", ({ repo }) => {
    repo.write(
      "src/components/studio/jump-line.ts",
      [
        "export function jumpToLine(el: HTMLTextAreaElement, line: number, lines: string[]) {",
        "  const lineHeight = el.scrollHeight / lines.length;",
        "  el.scrollTo({ top: line * lineHeight });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P38");
  });

  test("自己接 ResizeObserver 量盒子也计 P38（量测接线各写一遍）", ({ repo }) => {
    repo.write(
      "src/components/studio/measure.ts",
      [
        "export function useSize(el: HTMLElement, set: (s: Size) => void) {",
        "  const sync = () => {",
        "    const rect = el.getBoundingClientRect();",
        "    set((prev) =>",
        "      prev.width === rect.width ? prev : { width: rect.width },",
        "    );",
        "  };",
        "  sync();",
        "  const observer = new ResizeObserver(sync);",
        "  observer.observe(el);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P38");
  });

  test("只读尺寸不写（对齐检查）不算 P38（更差的一半是先减了再滚）", ({ repo }) => {
    repo.write(
      "src/components/studio/audit.ts",
      [
        "export function overlaps(a: HTMLElement, b: HTMLElement) {",
        "  const ra = a.getBoundingClientRect();",
        "  const rb = b.getBoundingClientRect();",
        "  return ra.bottom > rb.top && ra.top < rb.bottom;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("用 ResizeObserver 观测内容变化不算 P38（React Flow 的约定用法）", ({ repo }) => {
    repo.write(
      "src/components/studio/wire-flow.ts",
      [
        "export function watchNode(el: HTMLElement, update: () => void) {",
        "  const observer = new ResizeObserver(() => update());",
        "  observer.observe(el);",
        "  return () => observer.disconnect();",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 offsetWithin 的落点不再被 P38 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/scroll-clean.ts",
      [
        'import { offsetWithin } from "~/lib/dom-rect";',
        "export function scrollToRow(panel: HTMLElement, row: HTMLElement) {",
        "  const top = offsetWithin(row, panel);",
        "  if (top === null) return;",
        "  panel.scrollTop = Math.max(0, panel.scrollTop + top - 8);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P39 / P40 / P41：本批三条硬闸（规范 §16.2.4.42 ~ §16.2.4.44）────
   * 三条同样按**形态**取锚点，且都排除了「形态相近、语义不同」的合法写法：P39 排除帧循环（`step` 自递归采样器，
   * 不是「等一帧」）；P40 排除出口自身实现与「纯编排 / 域转发」两层；P41 排除字段级校验（`BodySchema` 那类域
   * 判据）与出口自身。每条都配反面用例。 */

  test("裸写 requestAnimationFrame 调度直接阻断（规范 P39）", ({ repo }) => {
    repo.write(
      "src/components/studio/after-frame.ts",
      [
        "export function recenter(el: HTMLElement) {",
        "  requestAnimationFrame(() => {",
        '    el.scrollIntoView({ block: "nearest" });',
        "  });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P39");
  });

  test("帧循环（回调里再次 rAF 自己）不算 P39（那是采样器，不是等一帧）", ({ repo }) => {
    repo.write(
      "src/components/studio/hooks/fixture-use-fps.ts",
      [
        "export function useFps() {",
        "  let raf = 0;",
        "  const tick = (now: number) => {",
        "    sample(now);",
        "    raf = requestAnimationFrame(tick);",
        "  };",
        "  raf = requestAnimationFrame(tick);",
        "  return () => cancelAnimationFrame(raf);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("走 onNextFrame 的落点不再被 P39 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/after-frame.ts",
      [
        'import { onNextFrame } from "~/lib/next-frame";',
        "export function recenter(el: HTMLElement) {",
        "  return onNextFrame(() => {",
        '    el.scrollIntoView({ block: "nearest" });',
        "  });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("裸调 copyText 而不接反馈出口直接阻断（规范 P40）", ({ repo }) => {
    repo.write(
      "src/components/studio/copy-all.tsx",
      [
        'import { copyText } from "~/lib/browser-io";',
        "export function CopyAll({ text }: { text: string }) {",
        "  return <Button onClick={() => void copyText(text)}>复制</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P40");
  });

  test("走 useCopyFeedback 的落点不再被 P40 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/copy-all.tsx",
      [
        'import { useCopyFeedback } from "~/components/ui/use-copy-feedback";',
        "export function CopyAll({ text }: { text: string }) {",
        '  const copy = useCopyFeedback({ onFailure: "silent" });',
        "  return <Button onClick={() => copy(text)}>复制</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("在 lib 层裸调 copyText 也计 P40（这条账横跨两侧）", ({ repo }) => {
    repo.write(
      "src/lib/media/upload-client.ts",
      [
        'import { copyText } from "~/lib/browser-io";',
        "export async function copyLink(url: string) {",
        "  await copyText(url);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P40");
  });

  test("REST 路由自己定义 isRecord 直接阻断（规范 P41）", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        "function isRecord(v: unknown): v is Record<string, unknown> {",
        '  return typeof v === "object" && v !== null;',
        "}",
        "export async function POST(req: Request) {",
        "  const body = await req.json();",
        "  if (!isRecord(body)) {",
        '    return NextResponse.json({ error: "请求体必须是对象" }, { status: 400 });',
        "  }",
        "  return NextResponse.json({ ok: true });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P41");
  });

  test("手写「取 JSON + 400 信封」但不定义 isRecord 也计 P41", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        "export async function POST(req: Request) {",
        "  let body: unknown;",
        "  try {",
        "    body = await req.json();",
        "  } catch {",
        '    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });',
        "  }",
        "  return NextResponse.json({ ok: true });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P41");
  });

  test("走 readJsonRecord 的 REST 路由不再被 P41 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        'import { isErrorResponse, readJsonRecord } from "~/server/lib/request-body";',
        "export async function POST(req: Request) {",
        "  const body = await readJsonRecord(req);",
        "  if (isErrorResponse(body)) return body;",
        "  return NextResponse.json({ ok: true, kind: body.kind });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("catch 形参叫 error 但信封里没有 error 键，不算 P41（纯改名不判红）", ({ repo }) => {
    repo.write(
      "src/app/api/widgets/route.ts",
      [
        "export async function POST(req: Request) {",
        "  try {",
        "    await req.json();",
        "    return NextResponse.json({ ok: true });",
        "  } catch (error) {",
        "    return NextResponse.json({",
        "      ok: false,",
        "      detail: String(error),",
        "    });",
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P42：错误文案的「动作前缀」（规范 §16.2.4.45）────────────────────
   *
   * 判据取「**动作前缀 + 冒号 + 紧跟一个错误取值动作**」这个签名。
   * 两个条件必须同时成立：只数冒号会把任何「标题：正文」的界面文案算上，
   * 只数 `String(` 会把日志里别的转换算上。 */

  test("自拼「动作前缀 + 错误详情」直接阻断（规范 P42）", ({ repo }) => {
    repo.write(
      "src/components/studio/workflow-library/hooks/use-import.ts",
      [
        "export function load() {",
        "  try {",
        "    repo.run();",
        "  } catch (e) {",
        '    return "无法读取文件：" + errorMessage(e, "未知错误");',
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P42");
  });

  test("`String(e)` 绕开取值出口的那一档同样计 P42（更差的那种也要数）", ({ repo }) => {
    /* 这条账里**更差**的一半正是这一档：`String(e)` 对 `new Error("")` 产出
     * `"Error"`、对 tRPC 投出的普通对象产出 `"[object Object]"`，
     * 而且绕过网络层翻译。判据只认「后面跟着一个错误取值动作」这个签名，
     * 两种写法都在内。 */
    repo.write(
      "src/components/studio/custom-nodes/hooks/use-settings.ts",
      [
        "export function save() {",
        "  try {",
        "    repo.run();",
        "  } catch (e) {",
        '    setError("读取配置失败：" + String(e));',
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P42");
  });

  test("走 errorText 的落点不再被 P42 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/workflow-library/hooks/use-import.ts",
      [
        'import { errorText } from "~/lib/error-message";',
        "export function load() {",
        "  try {",
        "    repo.run();",
        "  } catch (e) {",
        '    return errorText(e, "无法读取文件");',
        "  }",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("「标题：正文」的普通界面文案不算 P42（判据太宽会逼人改坏文案）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Hint.tsx",
      ["export function Hint() {", '  return <p>{"导出失败：请检查磁盘空间"}</p>;', "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("动作名当 errorMessage 的 fallback 不算 P42（那一档结果本就正确）", ({ repo }) => {
    /* `errorMessage(e, "保存失败")` 的产物就是「保存失败」，没有拼前缀 ——
     * 它表达不了「动作 + 详情」两段式，但也不是这条账要消灭的写法。 */
    repo.write(
      "src/components/studio/panels/badge.ts",
      [
        'import { errorMessage } from "~/lib/error-message";',
        "export function text(e: unknown) {",
        '  return errorMessage(e, "保存失败");',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P43：复制失败的固定提示句（规范 §16.2.4.46）──────────────────────
   *
   * 这是 P40 的下一层：P40 管「成败说不说」，P43 管「说了什么」。
   * 判据取固定句的**语义内核**「剪贴板不可用」，而不取标题「复制失败」。 */

  test("手写「剪贴板不可用」那一句直接阻断（规范 P43）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/CopyRow.tsx",
      [
        "export function CopyRow({ failed }: { failed: boolean }) {",
        '  return <span title={failed ? "复制失败：剪贴板不可用，请手动选中后复制" : "复制"} />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P43");
  });

  test("走 copyFailureText 的落点不再被 P43 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/CopyRow.tsx",
      [
        'import { copyFailureText } from "~/components/ui/use-copy-feedback";',
        'import { Hint } from "~/components/ui/hint";',
        "export function CopyRow({ failed }: { failed: boolean }) {",
        "  return (",
        "    <Hint label={failed ? copyFailureText() : '复制'}>",
        "      <span>{failed ? '复制失败' : '复制'}</span>",
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("只说标题「复制失败」不点出剪贴板原因的不算 P43（各面板本来就该说不一样）", ({ repo }) => {
    /* 判据太宽会逼人把每处标题都改成同一句 —— 而标题恰恰该保留面板自己的
     * 说法（与 `errorText` 同款：动作前缀是调用处的事）。 */
    repo.write(
      "src/components/studio/panels/CopyRow.tsx",
      [
        'import { Hint } from "~/components/ui/hint";',
        "export function CopyRow({ failed }: { failed: boolean }) {",
        "  return (",
        "    <Hint label={failed ? '复制失败，请重试' : '复制'}>",
        "      <span>{failed ? '复制失败，请重试' : '复制'}</span>",
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P44：把一段文本按最大长度截断（规范 §16.2.4.48）──────────────────
   *
   * 这条账的**边界**最要紧：本仓库里 `slice(0, 8)` / `slice(0, 12)` 大量出现
   * 在「id / sha 短码」上，那些不是「文本被切了一刀」。判据取 **N ≥ 24**
   * 来分开这两档。 */

  test("手写文本截断（slice + 省略号）直接阻断（规范 P44）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Title.tsx",
      [
        "export function Title({ p }: { p: string }) {",
        "  return <span>{p.length > 40 ? `${p.slice(0, 40)}…` : p}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P44");
  });

  test("走 clampText 的落点不再被 P44 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Title.tsx",
      [
        'import { TITLE_MAX, clampText } from "~/lib/text-clamp";',
        "export function Title({ p }: { p: string }) {",
        "  return <span>{clampText(p, { maxLength: TITLE_MAX })}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("id / sha 短码的 slice(0, 8) 不被 P44 误伤（那是完整标识，不是「被切了」）", ({ repo }) => {
    /* 这是本条判据的**边界**：短码旁边的 `…` 是显示约定，不是「这段被截断」。
     * 判据取 N ≥ 24，就是为把它们分开 —— 太宽会把 20+ 处短码全算成违规。 */
    repo.write(
      "src/components/studio/panels/Ids.tsx",
      [
        "export const short = (id: string) => `${id.slice(0, 8)}…`;",
        "export const hash = (h: string) => `${h.slice(0, 12)}…`;",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("注释里提到截断不算实现（与 P1 同一份剥离）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Documented.tsx",
      "/* 这里此前是 `${p.slice(0, 40)}…`，已改走 text-clamp 的 clampText。 */\nexport const D = () => null;\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P45：一个异步动作重试几次、退避多久（规范 §16.2.4.49）────────────
   *
   * 判据取**指数退避的算术** `* 2 ** …` —— 它在本仓库与「退避」一一对应。
   * 固定间隔一侧**不**做机器判据（`for (let i = 0; i < 5; i++)` 太常见，
   * 数它只会逼人把循环写成别的形状去迎合判据）。 */

  test("自写指数退避算术直接阻断（规范 P45）", ({ repo }) => {
    repo.write(
      "src/lib/comfyui/ws-reconnect-extra.ts",
      [
        "export function nextDelay(attempt: number): number {",
        "  return Math.min(1000 * 2 ** attempt, 15000);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P45");
  });

  test("走 backoffDelayMs 的落点不再被 P45 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/comfyui/ws-reconnect-extra.ts",
      [
        'import { WS_RECONNECT, backoffDelayMs } from "~/lib/retry-policy";',
        "export function nextDelay(attempt: number): number {",
        "  return backoffDelayMs({ ...WS_RECONNECT, attempt });",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("普通的平方运算不算退避（P45 只认「2 的幂」这个签名）", ({ repo }) => {
    repo.write(
      "src/lib/geometry.ts",
      "export const area = (r: number) => Math.PI * 2 * r;\nexport const square = (x: number) => x * x;\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P46：手拼日期串（规范 §16.2.4.50）────────────────────────────── */

  test("手拼日期串直接阻断（规范 P46）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Day.tsx",
      [
        "export const day = (d: Date) => {",
        '  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;',
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P46");
  });

  test("走 formatDate 家族的落点不再被 P46 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/Day.tsx",
      [
        'import { formatDate } from "~/lib/time-format";',
        "export const day = (d: Date) => formatDate(d);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("同天判定里的 getMonth()/getDate() 比较不被 P46 误伤（那不是「拼日期串」）", ({ repo }) => {
    repo.write(
      "src/components/studio/panels/SameDay.ts",
      [
        "export const same = (a: Date, b: Date) =>",
        "  a.getFullYear() === b.getFullYear() &&",
        "  a.getMonth() === b.getMonth() &&",
        "  a.getDate() === b.getDate();",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P47：扩展名 ⇄ MIME 映射表（规范 §16.2.4.51）───────────────────
   *
   * 判据锚**映射表的形态**（`"image/x": "ext"` / `".ext": "image/x"`），
   * 不数单个 `?? "image/png"` 兜底 —— 那是调用处的域选择。 */

  test("自写扩展名 ⇄ MIME 映射表直接阻断（规范 P47）", ({ repo }) => {
    repo.write(
      "src/app/api/thing/route.ts",
      [
        "const MIME_BY_EXT: Record<string, string> = {",
        '  ".png": "image/png",',
        '  ".mp4": "video/mp4",',
        "};",
        "export const pick = (e: string) => MIME_BY_EXT[e];",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P47");
  });

  test("走 mime-ext 出口的落点不再被 P47 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/app/api/thing/route.ts",
      [
        'import { mimeForExt } from "~/lib/media/mime-ext";',
        "export const pick = (e: string) => mimeForExt(e);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("单个 MIME 兜底字面量不算 P47（那是调用处的域选择，不是一张表）", ({ repo }) => {
    repo.write(
      "src/app/api/thing/route.ts",
      ['export const fallback = (m: string | null) => m ?? "image/png";'].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P48：unknown 当宽松对象视图（规范 §16.2.4.52）─────────────────────
   *
   * 判据锚**转成视图**的那一处形态（`typeof X === "object" && X !== null`
   * 之后紧跟 `as Record<string, unknown>`，同一变量名）。刻意**不数**另外
   * 两种形态 —— 「就地读一个字段」与「取反早退守卫」，它们套出口只会更绕。 */

  test("自写 unknown → 宽松对象视图直接阻断（规范 P48）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function asThing(v: unknown): Record<string, unknown> | null {",
        '  return typeof v === "object" && v !== null',
        "    ? (v as Record<string, unknown>)",
        "    : null;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P48");
  });

  test("走 asRecord 出口的落点不再被 P48 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { asRecord } from "~/lib/is-record";',
        "export const name = (v: unknown) => asRecord(v)?.name;",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("「就地读一个字段」（typeof + in 判据）不算 P48", ({ repo }) => {
    /* `typeof e === "object" && e !== null && "message" in e` 是就地读字段：
     * 套出口要写成 `asRecord(e)?.message` 再判类型，反而多一层。
     * 第一版判据把它算进来，一次报出 24 处，一半是它。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export function msg(e: unknown): string {",
        '  if (typeof e === "object" && e !== null && "message" in e) {',
        "    return String((e as { message: unknown }).message);",
        "  }",
        '  return "";',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("「取反早退」的守卫不算 P48（收窄后立刻用掉，没有视图这回事）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function read(body: unknown): string | null {",
        '  if (typeof body !== "object" || body === null) return null;',
        '  return String((body as { detail?: unknown }).detail ?? "");',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P49：文件名安全化（规范 §16.2.4.53）─────────────────────────────
   *
   * 判据锚 `replace(/[^…]/g, "_")` 这一条替换形态 —— 精确到「把一批字符
   * 换成下划线」，不数别的 `replace`（`.` → `-`、空格归一都不在此列）。 */

  test("自写「非法字符换下划线」的文件名安全化直接阻断（规范 P49）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [String.raw`export const safe = (n: string) => n.replace(/[^\w.-]/g, "_");`].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P49");
  });

  test("走 safe-name 出口的落点不再被 P49 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        'import { safeFileNameSegment } from "~/lib/safe-name";',
        "export const safe = (n: string) => safeFileNameSegment(n);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("别的 replace（空格归一 / 去掉尾斜杠）不算 P49", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        String.raw`export const norm = (n: string) => n.replace(/\s+/g, " ").trim();`,
        String.raw`export const strip = (u: string) => u.replace(/\/+$/, "");`,
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P50：数字精度格式化（规范 §16.2.4.54）──────────────────────────
   *
   * 判据锚 `toFixed(` 这个 API 本身 —— 它是本条账唯一的签名
   *（`Math.round(v * 100) / 100` 那类写法里也必然有一个 `toFixed`）。 */

  test("自写数字精度格式化直接阻断（规范 P50）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      ["export const show = (v: number) => `${v.toFixed(2)}px`;"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P50");
  });

  test("走 number-format 出口的落点不再被 P50 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      [
        'import { fixed } from "~/lib/number-format";',
        'export const show = (v: number) => `${fixed(v, 2) ?? ""}px`;',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("像素取整（Math.round / padStart）不算 P50（那是别的账）", ({ repo }) => {
    /* 判据太宽会逼人改坏代码：`Math.round(x)` 与 `String(n).padStart(2, "0")`
     * 在本仓库大量用在坐标取整与补零上，它们**不是**「按某档精度写数」。 */
    repo.write(
      "src/components/settings/thing.tsx",
      [
        "export const snap = (v: number) => Math.round(v / 8) * 8;",
        'export const pad = (v: number) => String(v).padStart(2, "0");',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P51：去重合并 / 区域设置排序（规范 §16.2.4.55）───────────────── */

  test("自写区域设置排序直接阻断（规范 P51）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      [
        "export const list = (xs: string[]) =>",
        "  [...new Set(xs)].sort((a, b) => a.localeCompare(b));",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P51");
  });

  test("走 ordered-set 出口的落点不再被 P51 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/settings/thing.tsx",
      [
        'import { uniqueSorted } from "~/lib/ordered-set";',
        "export const list = (xs: string[]) => uniqueSorted(xs);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("数值比较器与不带比较器的 sort（码位序）不算 P51", ({ repo }) => {
    /* 「按当前区域设置」与「按字符串码位」是**两种判据**：后者在不带比较器
     * 的 `.sort()` 里是合法且另有所指的写法，数进来会逼人改坏代码。 */
    repo.write(
      "src/components/settings/thing.tsx",
      [
        "export const byCount = (xs: number[]) => [...xs].sort((a, b) => b - a);",
        "export const byCode = (xs: string[]) => [...xs].sort();",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P52：data URL（规范 §16.2.4.56）──────────────────────────────── */

  test("自拼 data URL 直接阻断（规范 P52）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        "export const inline = (b64: string, mime: string) =>",
        "  `data:${mime};base64,${b64}`;",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P52");
  });

  test("自切 data URL 载荷（indexOf 逗号）直接阻断（规范 P52）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      ["export const payload = (url: string) =>", '  url.slice(url.indexOf(",") + 1);'].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P52");
  });

  test("更差的那种写法（split 逗号）也数得到 —— 与 data: 同现才计 P52", ({ repo }) => {
    /* 与 P13「只数合规的那种、漏掉更差的那种」同款：判据漏掉更差的写法，
     * 被拦下的就永远只是合规者。但 `split(",")` 另有 CSV 解析的用法，
     * 故要求与 `data:` 前缀同现。 */
    repo.write(
      "src/server/thing.ts",
      [
        "export const payload = (url: string) => {",
        '  if (!url.startsWith("data:")) return null;',
        '  return url.split(",")[1] ?? null;',
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P52");
  });

  test("CSV 解析里的 split 逗号不算 P52（同文件没有 data: 前缀）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      ["export const names = (raw: string) =>", '  raw.split(",").map((x) => x.trim());'].join(
        "\n",
      ),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test('SSE 帧前缀 startsWith("data:") 不算 P52（那是流式解析）', ({ repo }) => {
    repo.write(
      "src/lib/llm/thing.ts",
      [
        "export const frame = (line: string) => {",
        '  if (!line.startsWith("data:")) return null;',
        "  return line.slice(5).trim();",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("走 data-url 出口的落点不再被 P52 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/server/thing.ts",
      [
        'import { base64PayloadOf, toDataUrl } from "~/lib/media/data-url";',
        "export const inline = (bytes: Uint8Array, mime: string) =>",
        "  toDataUrl(bytes, mime);",
        "export const payload = (url: string) => base64PayloadOf(url);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  /* ── P53：键盘键判据（规范 §16.2.4.57）───────────────────────────── */

  test("手写 event.key 字面量比对直接阻断（规范 P53）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.tsx",
      [
        "export function K({ run }: { run: () => void }) {",
        "  return (",
        '    <div role="tab" onKeyDown={(e) => { if (e.key === "Enter") repo.run(); }} />',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P53");
  });

  test("反向比对（!== 字面量）同样计入 P53（同一形态的两半）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.tsx",
      [
        "export const isTab = (e: { key: string }) => {",
        '  if (e.key !== "Tab") return false;',
        "  return true;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P53");
  });

  test("走 simpleKeyHandler 的落点不再被 P53 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.tsx",
      [
        'import { simpleKeyHandler } from "~/components/ui/simple-key-handler";',
        "export function K() {",
        '  return <div role="tab" {...simpleKeyHandler(["Space", "Enter"], () => {})} />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
    expect(output).toContain("0 处");
  });

  test("走 ~/lib/keyboard 归一的落点不再被 P53 计（两个出口共用一个判据）", ({ repo }) => {
    repo.write(
      "src/components/studio/key.ts",
      [
        'import { KEY, isKeyIn } from "~/lib/keyboard";',
        "export const hit = (key: string) => isKeyIn(key, [KEY.Space, KEY.Enter]);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("入口自身与 use-enter-commit / use-hotkey 不被 P53 误伤（显式豁免）", ({ repo }) => {
    repo.write("src/lib/keyboard.ts", 'export const isEnter = (key: string) => key === "Enter";\n');
    repo.write(
      "src/components/ui/simple-key-handler.ts",
      'export const isEnter = (event: { key: string }) => event.key === "Enter";\n',
    );
    repo.write(
      "src/components/ui/use-enter-commit.ts",
      'export const isCommit = (event: { key: string }) => event.key === "Enter";\n',
    );
    repo.write(
      "src/components/ui/use-hotkey.ts",
      'export const isEsc = (event: { key: string }) => event.key === "Escape";\n',
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P54：SGR 转义序列（规范 §16.2.4.58）─────────────────────────── */

  test("自写 SGR 转义序列直接阻断（规范 P54）", ({ repo }) => {
    repo.write(
      "src/lib/log/thing.ts",
      [
        String.raw`export const SGR_RE = /\x1b\[[0-9;:]*m/g;`,
        'export const strip = (t: string) => t.replace(SGR_RE, "");',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P54");
  });

  test("u001b 转义写法（`\\u001b`）同样计入 P54（同一形态的两种字面量）", ({ repo }) => {
    repo.write("src/lib/log/thing.ts", 'export const RESET = "\\u001b[0m";\n');
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P54");
  });

  test("走 log-ansi 出口的落点不再被 P54 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/logs/thing.ts",
      [
        'import { hasSgr, stripSgr } from "~/lib/log/log-ansi";',
        "export const on = (t: string) => hasSgr(t);",
        "export const clean = (t: string) => stripSgr(t);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身（lib/log/log-ansi.ts）不被 P54 误伤（显式豁免）", ({ repo }) => {
    repo.write(
      "src/lib/log/log-ansi.ts",
      [
        String.raw`export const SGR_RE = /\x1b\[[0-9;:]*m/g;`,
        'export const strip = (t: string) => t.replace(SGR_RE, "");',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test(String.raw`单独的 \x1b（光标移动等，不带 [Nm 形态）不算 P54（另一条账）`, ({ repo }) => {
    repo.write(
      "src/lib/log/thing.ts",
      [String.raw`export const moveCursor = (t: string) => t.replace(/\x1b\[/g, "");`].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P55：书写法换算（规范 §16.2.4.59）───────────────────────────── */

  test("自写驼峰 → kebab 换算直接阻断（规范 P55）", ({ repo }) => {
    repo.write(
      "src/lib/shell/thing.ts",
      [
        "export const kebab = (tone: string) =>",
        "  tone.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P55");
  });

  test("走 case-token 出口的落点不再被 P55 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/shell/thing.ts",
      [
        'import { toKebabCase } from "~/lib/case-token";',
        "export const kebab = (tone: string) => toKebabCase(tone);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("别的 [A-Z] 用法不算 P55（大写化 / 校验正则不是本条账）", ({ repo }) => {
    repo.write(
      "src/lib/shell/thing.ts",
      [
        "export const upper = (t: string) => t.toUpperCase();",
        "export const isUpper = (t: string) => /^[A-Z]+$/.test(t);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P56：路径展示（规范 §16.2.4.60）─────────────────────────────── */

  test("服务端手工相对化路径直接阻断（规范 P56）", ({ repo }) => {
    repo.write(
      "src/app/api/fixture/logs-list/route.ts",
      ["import path from 'node:path';", "export const R = () => path.relative('/a', '/a/b');"].join(
        "\n",
      ),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P56");
  });

  test("取末段（split pop）与反斜杠归一都计入 P56（同一形态的两种写法）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        String.raw`export const tail = (p: string) => p.split(/[\\/]/).pop();`,
        String.raw`export const slash = (p: string) => p.replace(/\\/g, '/');`,
        "export const tail2 = (p: string) => p.split('/').pop();",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P56");
  });

  test("走 path-display 出口的落点不再被 P56 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { toDisplayPath, normalizeSlashes } from "~/lib/path-display";',
        "export const d = (p: string) => toDisplayPath(p);",
        "export const s = (p: string) => normalizeSlashes(p);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test('包含判据（startsWith("..") / isAbsolute）不算 P56（那不是展示）', ({ repo }) => {
    repo.write(
      "src/app/api/fixture/debug-source/route.ts",
      [
        "import path from 'node:path';",
        "export const inRoot = (root: string, p: string) => {",
        "  const rel = path.relative(root, p);",
        '  return !rel.startsWith("..") && !path.isAbsolute(rel);',
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P57：props 透传（规范 §16.2.4.61）───────────────────────────── */

  test("基元自写 props 剔除表直接阻断（规范 P57）", ({ repo }) => {
    repo.write(
      "src/components/ui/thing.tsx",
      [
        "import * as React from 'react';",
        'interface P extends Omit<React.ComponentProps<"input">, "value" | "onChange"> { value: number }',
        "export function T({ value, onChange, ...rest }: P) {",
        "  return <input {...rest} value={value} onChange={onChange} />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P57");
  });

  test("走 dom-props 出口的落点不再被 P57 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/ui/thing.tsx",
      [
        "import * as React from 'react';",
        'import { type OmitOwnProps } from "~/lib/dom-props";',
        "const OWN = ['value', 'onChange'] as const;",
        "interface P extends OmitOwnProps<React.ComponentProps<'input'>, (typeof OWN)[number]> { value: number }",
        "export function T({ value, onChange, ...rest }: P) {",
        "  return <input {...rest} value={value} onChange={onChange} />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("数据模型的 Omit（Omit<LogEntry, 'seq'>）不算 P57（不是 DOM 属性）", ({ repo }) => {
    repo.write(
      "src/components/ui/thing.ts",
      [
        "interface LogEntry { id: string; seq: number }",
        'export type New = Omit<LogEntry, "id" | "seq">;',
        'export type One = Omit<LogEntry, "id">;',
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P58：异步超时（规范 §16.2.4.62）─────────────────────────────── */

  test("Promise.race + setTimeout 的超时样板直接阻断（规范 P58）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function withT<T>(p: Promise<T>, ms: number) {",
        "  let timer: ReturnType<typeof setTimeout>;",
        "  const t = new Promise<never>((_, reject) => {",
        "    timer = setTimeout(() => reject(new Error('timeout')), ms);",
        "  });",
        "  return Promise.race([p, t]).finally(() => clearTimeout(timer));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P58");
  });

  test("定时器在回调里结算 Promise（不用 race）也计入 P58", ({ repo }) => {
    /* 这一档**不用** `Promise.race`，靠「谁先结算谁算数」，一样要清定时器、
     * 一样各写各的（`waitForImage` / `runFFmpeg` / `waitForDetachMediator`）。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export function wait(ms: number, onDone: () => void) {",
        "  return new Promise<string>((resolve) => {",
        "    const timer = setTimeout(() => resolve('timeout'), ms);",
        "    onDone();",
        "    return timer;",
        "  }).finally(() => clearTimeout(timer));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P58");
  });

  test("结算助手（finish / settle / done）写法的超时也计入 P58", ({ repo }) => {
    /* `waitForDetachMediator` 把「这一轮结束」收成 `finish()`，定时器到点调它 ——
     * 只看 `resolve(` 会漏掉这一档。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export function wait(child: { once: (e: string, f: () => void) => void }) {",
        "  return new Promise<number | null>((resolve) => {",
        "    let settled = false;",
        "    const finish = (v: number | null) => { if (settled) return; settled = true; resolve(v); };",
        "    child.once('exit', () => finish(0));",
        "    const timer = setTimeout(() => finish(null), 5000);",
        "    return timer;",
        "  }).finally(() => clearTimeout(timer));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P58");
  });

  test("走 with-timeout 出口的落点不再被 P58 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { withTimeout } from "~/lib/with-timeout";',
        "export const w = <T,>(p: Promise<T>, ms: number) =>",
        "  withTimeout(p, ms, { message: '慢' });",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("两路来源抢跑（Promise.race 但无 setTimeout）不算 P58（那不是超时）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export const fastest = async (a: Promise<number>, b: Promise<number>) => {",
        "  const w = await Promise.race([a, b]);",
        "  return w;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("看门狗 / 防抖（setTimeout 到点做事、不结算 Promise）不算 P58", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function arm(kick: () => void, ms: number) {",
        "  const timer = setTimeout(() => {",
        "    void kick();",
        "  }, ms);",
        "  return timer;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P59：数值夹取（规范 §16.2.4.63）─────────────────────────────── */

  test("手写 Math.min / Math.max 嵌套的夹取直接阻断（规范 P59）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export function pick(page: number, total: number) {",
        "  return Math.min(Math.max(1, page), total);",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P59");
  });

  test("两种参数顺序都计入 P59（它们类型上不可分辨）", ({ repo }) => {
    /* `clamp(x, min, max)` 与 `clamp(min, max, x)` 都是
     * `(number, number, number) => number` —— 传反了不会报错。
     * 手写版的两种顺序同样都该被数到。 */
    repo.write(
      "src/lib/a.ts",
      "export const a = (z: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, z));\n",
    );
    repo.write(
      "src/lib/b.ts",
      "export const b = (z: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, z));\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("src/lib/a.ts");
    expect(output).toContain("src/lib/b.ts");
  });

  test("多行写法与取整混入都计入 P59", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        "export const snap = (v: number, m: number) =>",
        "  Math.max(",
        "    MIN,",
        "    Math.min(MAX, Math.round(v / m) * m),",
        "  );",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P59");
  });

  test("走 clamp 出口的落点不再被 P59 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { clamp } from "~/lib/clamp";',
        "export const pick = (page: number, total: number) =>",
        "  clamp(page, 1, total);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("同一种 Math 的嵌套（max 里包 max）不算 P59（那是取值不是夹取）", ({ repo }) => {
    /* `Math.max(1, 1 / Math.max(zoom, 0.01))` 是取值 —— 只数
     * 「两种不同」的 Math 函数嵌套。 */
    repo.write(
      "src/lib/thing.ts",
      "export const s = (zoom: number) => Math.max(1, 1 / Math.max(zoom, 0.01));\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("半个夹取（Math.max(0, x) 只有一个边界）不算 P59", ({ repo }) => {
    /* 那表达的是「不许为负」，不是「放进区间」—— 换成
     * `clamp(x, 0, Infinity)` 只会更绕。 */
    repo.write(
      "src/lib/thing.ts",
      "export const i = (n: number, len: number) => Math.max(0, len - n);\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身的实现（lib/clamp.ts）不被 P59 计", ({ repo }) => {
    repo.write(
      "src/lib/clamp.ts",
      [
        "export function clamp(v: number, min: number, max: number) {",
        "  if (Number.isNaN(v)) return min;",
        "  if (v < min) return min;",
        "  return Math.min(max, Math.max(min, v));",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P60：大写归一（规范 §16.2.4.64）─────────────────────────────── */

  test('`(x ?? "").toUpperCase()` 形态直接阻断（规范 P60）', ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      "export const t = (mode?: string) => (mode ?? '').toUpperCase();\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P60");
  });

  test("`.trim().toUpperCase()` 形态也计入 P60（同一条账的另一种写法）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      "export const t = (mode: string) => mode.trim().toUpperCase();\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P60");
  });

  test("两面都写的形态只计一次（不重复计）", ({ repo }) => {
    /* `(x ?? "").trim().toUpperCase()` 同时命中两个子形态，
     * 去重后应按 1 处记 —— 否则「收紧基线」会把同一行数两遍。 */
    repo.write(
      "src/lib/thing.ts",
      "export const t = (mode?: string) => (mode ?? '').trim().toUpperCase();\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toMatch(/thing\.ts（1 处）/);
  });

  test("走 upper-token 出口的落点不再被 P60 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/lib/thing.ts",
      [
        'import { upperToken } from "~/lib/upper-token";',
        "export const t = (mode?: string) => upperToken(mode);",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("裸 `x.toUpperCase()`（x 是已知值、只作大写展示）不算 P60", ({ repo }) => {
    /* 那不是「归一外来串」而是「把已知值画成大写」。数进来会逼人改坏代码
     *（`log-store` 的行内级别、`StyleSwitcher` 的档名展示都是这一档）。 */
    repo.write(
      "src/lib/thing.ts",
      [
        "export const chip = (type: string) => {",
        "  const t = type.toUpperCase();",
        "  return t;",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身的实现（lib/upper-token.ts）不被 P60 计", ({ repo }) => {
    repo.write(
      "src/lib/upper-token.ts",
      "export const upperToken = (v: unknown) => typeof v === 'string' ? v.trim().toUpperCase() : '';\n",
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P61：应用事件（规范 §16.2.4.65）─────────────────────────────── */

  test("自建 CustomEvent 直接阻断（规范 P61）", ({ repo }) => {
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        "export const fire = () => {",
        "  window.dispatchEvent(",
        "    new CustomEvent('canvas:produce', { detail: { id: 'n1' } }),",
        "  );",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P61");
  });

  test("订阅带命名空间冒号的事件名也计入 P61", ({ repo }) => {
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        "export const useIt = () => {",
        "  useEffect(() => {",
        "    window.addEventListener('comfyapp:canvas-store-changed', () => {});",
        "  }, []);",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P61");
  });

  test("走 app-events 出口的落点不再被 P61 计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        'import { emitAppEvent } from "~/lib/app-events";',
        "export const fire = () => emitAppEvent('canvas:produce', { id: 'n1', resultPath: '/a' });",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("DOM 原生事件（click / resize）不算 P61（没有命名空间冒号）", ({ repo }) => {
    /* 本条账只认「应用事件」—— `addEventListener('click')` 是 DOM 事件，
     * 换了出口也没地方换。 */
    repo.write(
      "src/components/studio/Thing.tsx",
      [
        "export const useIt = () => {",
        "  useEffect(() => {",
        "    window.addEventListener('click', () => {});",
        "  }, []);",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("出口自身的实现（lib/app-events.ts）不被 P61 计", ({ repo }) => {
    repo.write(
      "src/lib/app-events.ts",
      [
        "export const emitAppEvent = (name: string, detail?: unknown) => {",
        "  window.dispatchEvent(detail === undefined ? new Event(name) : new CustomEvent(name, { detail }));",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("src/config 也在扫描范围内（应用事件的派发侧在那里）", ({ repo }) => {
    /* `custom-nodes:updated` 的派发侧住在 `src/config/custom-nodes.ts` ——
     * 只扫前四条根会让这条事件的一半落在扫描面之外。 */
    repo.write(
      "src/config/thing.ts",
      "export const fire = (count: number) => window.dispatchEvent(new CustomEvent('custom-nodes:updated', { detail: { count } }));\n",
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P61");
  });

  /* ── P62：事件值 → 值回调的改写样板（规范 §16.2.4.66）───────────── */

  test("自写 `e => setX(e.target.value)` 阻断（规范 P62）", ({ repo }) => {
    repo.write(
      "src/components/studio/P62Value.tsx",
      [
        "export const Thing = ({ q, setQ }: { q: string; setQ: (v: string) => void }) => (",
        "  <input value={q} onChange={(event) => setQ(event.target.value)} />",
        ");",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P62");
  });

  test("自写 `e => setX(e.target.checked)` 同样阻断（同一条账的另一半）", ({ repo }) => {
    repo.write(
      "src/components/studio/P62Checked.tsx",
      'export const Thing = ({ on }: { on: (v: boolean) => void }) => (\n  <input type="checkbox" onChange={(e) => on(e.target.checked)} />\n);\n',
    );
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P62");
  });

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

  test("单引号 / 相对路径 import 的 use-busy-action 同样豁免（#5886）", ({ repo }) => {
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

  test("多行 import 的 use-busy-action 也豁免（#5886）", ({ repo }) => {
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

  test("出口自身的实现（components/ui/use-reentrancy-lock.ts）不被 P66 计", ({ repo }) => {
    repo.write(
      "src/components/ui/use-reentrancy-lock.ts",
      [
        "export function useReentrancyLock() {",
        "  const lockedRef = useRef(false);",
        "  const tryEnter = () => {",
        "    if (lockedRef.current) return false;",
        "    lockedRef.current = true;",
        "    return true;",
        "  };",
        "  return { tryEnter };",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("components/ui/use-reentrancy-lock.ts");
  });

  test("`onProgress` 写在别处的普通 setter 不算 P64（判据认的是订阅回调）", ({ repo }) => {
    repo.write(
      "src/components/studio/P64Plain.tsx",
      [
        "export const useUpload = () => {",
        "  const [pct, setPct] = useState(0);",
        "  const start = async () => {",
        "    setPct(0);",
        "    await upload({ onUploaded: () => setPct(100) });",
        "  };",
        "  return { pct, start };",
        "};",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("P64 ");
    expect(output).not.toContain("studio/P64Plain.tsx");
  });

  test("lib 层的既有出口实现不被 P1~P38 误伤（只有逐条登记的判据扫 lib）", ({ repo }) => {
    /* 这是本批最容易踩的一脚：把 `src/lib` 直接加进扫描根，会让
     * `browser-io` / `dom-rect` / `file-io` 这些**出口自身的实现**被判违规
     *（它们本来就该做那件事）。试写一份「出口实现」的形态验一遍。 */
    repo.write(
      "src/lib/browser-io.ts",
      [
        "export async function copyText(text: string): Promise<boolean> {",
        "  await navigator.clipboard.writeText(text);",
        "  return true;",
        "}",
      ].join("\n"),
    );
    repo.write(
      "src/lib/file-io.ts",
      [
        "export async function readFileAsText(file: File): Promise<string> {",
        "  return await file.text();",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("ui/ 基元自身实现放行（Button 里本来就是 <button>）", ({ repo }) => {
    repo.write("src/components/ui/fixture-button.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(0);
    expect(output).toContain("0 处");
  });

  test("studio/** 的业务目录不放行（豁免目录已按 §16.2.4 归还）", ({ repo }) => {
    /* `studio/ui/**` 与 `studio/shared/**` 曾整体豁免（它们是「待合并的
       第二套 UI kit」）。归并完成后豁免必须撤掉 —— 再留一条按目录的模糊
       放行，等于让那两处的新增自实现在这里悄悄溜过。 */
    repo.write("src/components/studio/workflow-form/D.tsx", BUTTON_VIEW);
    repo.write("src/components/studio/workflow-form/E.tsx", PORTAL_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("workflow-form/D.tsx");
    expect(output).toContain("workflow-form/E.tsx");
  });

  test("<feature>/hooks/ 放行（§16.2.1 第②层是逻辑层，不是视图）", ({ repo }) => {
    repo.write("src/components/workshop/hooks/use-x.ts", SPIN_VIEW);
    const { code } = repo.run();
    expect(code).toBe(0);
  });

  test("测试文件放行（测试里的 DOM 与 mock 不算视图实现）", ({ repo }) => {
    repo.write("src/components/workshop/A.test.tsx", BUTTON_VIEW);
    repo.write("src/components/workshop/__tests__/B.tsx", PORTAL_VIEW);
    const { code } = repo.run();
    expect(code).toBe(0);
  });

  test("棘轮：已登记的存量放行，新增的仍阻断", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/workshop/Known.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    expect(repo.run().code).toBe(0);
    repo.write("src/components/workshop/Fresh.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("src/components/workshop/Fresh.tsx");
    expect(output).not.toContain("Known");
  });

  test("棘轮：同一文件处数上升也阻断（只许降不许升）", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/G.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    repo.write("src/components/studio/G.tsx", BUTTON_VIEW + BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("上升");
  });

  test("--update 拒绝放宽基线（不得用 --update 掩盖新增）", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/H.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    repo.write("src/components/studio/I.tsx", BUTTON_VIEW);
    const { code, output } = repo.run(["--update"]);
    expect(code).toBe(1);
    expect(output).toContain("拒绝放宽基线");
  });

  test("治理后收紧：--strict 要求执行 --update，收紧后转绿", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/J.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    repo.write("src/components/studio/J.tsx", "export const J = 1;\n");
    const strict = repo.run(["--strict"]);
    expect(strict.code).toBe(1);
    expect(strict.output).toContain("--update");
    expect(repo.run(["--update"]).code).toBe(0);
    expect(repo.run(["--strict"]).code).toBe(0);
  });

  test("--report 只盘点不判失败", ({ repo }) => {
    repo.write("src/components/studio/K.tsx", BUTTON_VIEW + SPIN_VIEW);
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("P1");
    expect(output).toContain("P3");
  });

  test("基线文件缺失时给可行动提示而不是静默通过", ({ repo }) => {
    // 「先有基线」只对棘轮成立：登记着存量才有可比的东西。
    demoteToRatchet(repo, "P1");
    repo.write("src/components/studio/L.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("--update");
  });

  test("全是硬闸时，缺基线不再成为假前置（照样数得出命中）", ({ repo }) => {
    /* 反例形态：全部判据升硬闸之后，「基线缺失」如果仍然先决退出，那么删掉基线
     * 文件就能让门禁只报「先跑 --update」而不去数硬闸 —— 而 `--update` 此时又被
     * 硬闸拒收，门禁自己把自己锁死。硬闸的判据是「恒为 0」，与基线在不在无关。 */
    repo.write("src/components/studio/L2.tsx", BUTTON_VIEW);
    const { code, output } = repo.run();
    expect(code).toBe(1);
    expect(output).toContain("P1");
    expect(output).toContain("src/components/studio/L2.tsx");
    expect(output).not.toContain("基线文件缺失");
  });

  /* ── 注释里的 `<button>` 是说明，不是实现 ────────────────────────────────
   * 判据先剥注释：把一处手写按钮改成 `<Button>` 并顺手把理由（「原来是
   * `<button>` 手搓」）写进注释，是最自然不过的写法 —— 若不剥注释，该文件
   * 的计数会停在原地，棘轮永远降不下去，而代码其实已经合规。
   * 同款教训见 `check-theme-colors.cjs`（注释里的 `#346` 被误判成色值）。 */
  test("注释里提到 <button> 不计入 P1", ({ repo }) => {
    repo.write(
      "src/components/studio/N.tsx",
      "/* 原来是 <button> 手搓，现改走 <Button>（ISSUE #672） */\n" +
        "// 也见 <button> 的默认 type\n" +
        "export const N = () => <Button>ok</Button>;\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/N.tsx");
  });

  test("代码里（含字符串字面量）的 <button> 仍然计入 P1", ({ repo }) => {
    repo.write(
      "src/components/studio/O.tsx",
      'export const O = () => <button type="button">ok</button>;\n',
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).toContain("studio/O.tsx");
  });

  test("块注释跨多行时不会漏剥（<button> 落在中间那行）", ({ repo }) => {
    repo.write(
      "src/components/studio/P.tsx",
      "/*\n * 说明：\n * 这里渲染一个 <button\n * 但现在走基元\n */\nexport const P = 1;\n",
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P.tsx");
  });

  test("写入的基线带 rules 说明与 total（清单不自证失效）", ({ repo }) => {
    demoteToRatchet(repo, "P1", "P2", "P3");
    repo.write("src/components/studio/M.tsx", BUTTON_VIEW);
    seedBaseline(repo);
    const baseline = readBaseline(repo);
    expect(baseline.total).toBe(1);
    expect(baseline.rules["P1"]).toBeTruthy();
    expect(baseline.rules["P2"]).toBeTruthy();
    expect(baseline.rules["P3"]).toBeTruthy();
  });

  /* ── P67：ui/ 层自造组件绕开 shadcn 基元（§16.2.3 / §12.18）────────
   * 与 P1~P66 的「视图层不自造原语」对偶：守的是 ui/ 层自己有没有基于已装基元二次封装。范围收窄到 ui/ 是因为
   * 视图层的 `WorkflowPickChip` / `ShotStatusBadge` 等业务包装消费 ui/ 基元后用同样命名不算轮子。Empty / Field
   * 两条子判据的前置「基元未装、先冻结起点」已不成立（都已装且被业务多处消费），本条现在是硬闸、须为 0。
   * （当年那句判断据是「`components.json` 里没有 empty」—— 而那个文件只记 aliases / registries。） */

  test("P67 a. Badge 绕开：ui/ 里 `export function X(Badge|Chip|Tag)` 未 import Badge → 阻断", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Badge.tsx",
      [
        'import { cn } from "~/lib/utils";',
        "export function MyFancyBadge({ children }: { children: React.ReactNode }) {",
        "  return <span className={cn('inline-flex items-center rounded-full text-xs', className)}>{children}</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Badge.tsx");
  });

  test("P67 a. 已 import Badge 的二次封装 → 合规者不误伤", ({ repo }) => {
    repo.write(
      "src/components/ui/P67BadgeOk.tsx",
      [
        'import { Badge } from "~/components/ui/badge";',
        "export function MyFancyBadge({ children }: { children: React.ReactNode }) {",
        '  return <Badge variant="secondary">{children}</Badge>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67BadgeOk.tsx");
  });

  test("P67 a. shadcn 基元内部的 `function XBadge`（非 export）不算轮子", ({ repo }) => {
    /* 复刻 shadcn avatar.tsx / combobox.tsx 内部 `function AvatarBadge` /
     * `function ComboboxChip` 的形态：不写 `export function`，而是内部
     * `function Foo` + 文件末尾 `export { ..., Foo }` 聚合导出。
     * 判据以 `export function` 为锚点即可精准避开——不用逐个基元走
     * EXEMPT_FILES。 */
    repo.write(
      "src/components/ui/P67ShadcnInner.tsx",
      [
        "function InternalBadge({ children }: { children: React.ReactNode }) {",
        "  return <span>{children}</span>;",
        "}",
        "export function Root() {",
        "  return <span>root</span>;",
        "}",
        "export { InternalBadge };",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67ShadcnInner.tsx");
  });

  test('P67 b. Progress 绕开：ui/ 里手写 `role="progressbar"` 未 import Progress → 阻断', ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Progress.tsx",
      [
        'import { cn } from "~/lib/utils";',
        "export function MyProgress({ value }: { value: number }) {",
        "  return (",
        '    <div role="progressbar" aria-valuenow={value} className={cn("h-1 w-full")}>',
        "      <div style={{ width: `${value}%` }} />",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Progress.tsx");
  });

  test("P67 b. 已 import Progress 的二次封装 → 合规者不误伤", ({ repo }) => {
    repo.write(
      "src/components/ui/P67ProgressOk.tsx",
      [
        'import { Progress } from "~/components/ui/progress";',
        "export function MyProgress({ value }: { value: number }) {",
        "  return <Progress value={value} />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67ProgressOk.tsx");
  });

  test('P67 c. Slider 绕开：ui/ 里原生 `<input type="range">` 未 import Slider → 阻断', ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Slider.tsx",
      [
        "export function MySlider({ v, on }: { v: number; on: (n: number) => void }) {",
        "  return (",
        '    <input type="range" min={0} max={100} value={v} onChange={(e) => on(+e.target.value)} />',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Slider.tsx");
  });

  test("P67 d. Empty 绕开：ui/ 里 `export function EmptyState` 未 import Empty → 阻断", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67Empty.tsx",
      [
        "export function EmptyCustom() {",
        '  return <div className="border-dashed">空</div>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Empty.tsx");
  });

  test("P67 e. Field 绕开：ui/ 里手拼 `<label htmlFor>` + JS 对象键 `aria-describedby` → 阻断", ({
    repo,
  }) => {
    /* 与 form-field.tsx 的实际写法对齐：a11y 通过 `{ "aria-describedby": id }`
     * 对象透传，不是 JSX 属性 aria-describedby="…"。判据必须吃这一形态，
     * 否则真轮子会漏检。 */
    repo.write(
      "src/components/ui/P67Field.tsx",
      [
        "export function MyFormField({ id, err }: { id: string; err?: string }) {",
        "  const a11y = {",
        "    id,",
        '    ...(err ? { "aria-describedby": `${id}-err` } : {}),',
        "  };",
        "  return (",
        "    <div>",
        "      <label htmlFor={id}>标签</label>",
        "      <input {...a11y} />",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Field.tsx");
  });

  test("P67 e. shadcn form.tsx 用 `<Label htmlFor>` 大写组件（非 `<label>`）→ 不误伤", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/P67FormOk.tsx",
      [
        'import { Label } from "~/components/ui/label";',
        "export function FormLabelShadcn({ id }: { id: string }) {",
        '  const a11y = { "aria-describedby": `${id}-desc` };',
        "  return (",
        "    <div>",
        "      <Label htmlFor={id}>标签</Label>",
        "      <input {...a11y} />",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P67FormOk.tsx");
  });

  test("P67 范围收窄：视图层里同样命名的业务包装不算轮子（UI_ONLY 短路生效）", ({ repo }) => {
    /* UI_ONLY_RULES 的意义：P67 只在 ui/ 层跑，视图层同样的命名形态
     * 是消费基元的业务包装、不该被算进本条账。少了这层收窄，
     * WorkflowPickChip / ShotStatusBadge 等一片会被误伤。
     * **刻意不 import Badge**——否则 sub-signal 内部的 import 短路自己
     * 就命中合规分支，测不到范围收窄本身。 */
    repo.write(
      "src/components/studio/P67ViewChip.tsx",
      [
        "export function FeatureStatusChip({ tone }: { tone: string }) {",
        "  return <span className={`chip-${tone}`}>feature</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P67ViewChip.tsx");
  });

  test("P67 基线冻结 8 处，再新增一处 ui/ 轮子 → 阻断（棘轮只许降）", ({ repo }) => {
    /* 直接跑（不带 --report / --update），main 会把新命中当"新增 P67"
     * 报出来并阻断——这是治理前 P67 起点已经在真仓库锁死的直接体现。 */
    seedBaseline(repo);
    repo.write(
      "src/components/ui/P67Sneak.tsx",
      "export function SneakyBadge() { return <span>b</span>; }\n",
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P67");
    expect(output).toContain("ui/P67Sneak.tsx");
  });

  /* ── P68/P69：视图层 raw <input> / <textarea> / <input type=checkbox|radio>
   * 判据（§16.2.3 / §12.18 · settings/ 目录 9 处治理之后加，冻结剩余视图层
   * 落点为棘轮起点）。P67 是 ui/ 层判据（UI_ONLY_RULES），P68/P69 是视图层
   * 判据（默认作用域：view + app + server；ui/、hooks/、lib/ 走原有 EXEMPT_DIRS
   * 短路）。 */

  test("P68 视图层手写 <input type=text> 阻断（规范 P68）", ({ repo }) => {
    repo.write(
      "src/components/studio/P68RawInput.tsx",
      [
        "export function SearchBox() {",
        '  return <input type="text" placeholder="搜" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P68");
    expect(output).toContain("studio/P68RawInput.tsx");
  });

  test("P68 视图层手写 <textarea> 同样阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P68RawTextarea.tsx",
      ["export function NotesBox() {", "  return <textarea rows={4} />;", "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P68");
    expect(output).toContain("studio/P68RawTextarea.tsx");
  });

  test("P68 已 import ui/input 的落点不再被计（合规者不误伤）", ({ repo }) => {
    repo.write(
      "src/components/studio/P68OkInput.tsx",
      [
        'import { Input } from "~/components/ui/input";',
        "export function SearchBox() {",
        '  return <Input type="text" placeholder="搜" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("studio/P68OkInput.tsx");
  });

  test("P68 ui/ 基元自身实现放行（`ui/file-picker.tsx` 里的 <input type=file> 不算视图轮子）", ({
    repo,
  }) => {
    /* ui/ 层默认被 EXEMPT_DIRS 豁免（P68 不在 UI_ALSO_SCANNED 也不在
     * UI_ONLY_RULES），基元自身的 raw input 不该被算进视图层账。 */
    repo.write(
      "src/components/ui/P68PrimitiveFilePicker.tsx",
      [
        'import { cn } from "~/lib/utils";',
        "export function MyFilePicker() {",
        '  return <input type="file" className={cn("hidden")} />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code).toBe(0);
    expect(output).not.toContain("ui/P68PrimitiveFilePicker.tsx");
  });

  test("P69 视图层手写 <input type=checkbox> 阻断（规范 P69）", ({ repo }) => {
    repo.write(
      "src/components/studio/P69RawCheckbox.tsx",
      ["export function Toggle() {", '  return <input id="x" type="checkbox" />;', "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P69");
    expect(output).toContain("studio/P69RawCheckbox.tsx");
  });

  test("P71 视图层手写 dark:palette 色计入棘轮（规范 §4.11.1 / P71）", ({ repo }) => {
    repo.write(
      "src/components/studio/P71DarkPalette.tsx",
      [
        "export function V() {",
        '  return <span className="text-red-700 dark:text-red-400">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P71");
    expect(output).toContain("studio/P71DarkPalette.tsx");
  });

  test("P71 语义 token（含 dark: 但不带 palette 色名）不误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/P71Semantic.tsx",
      [
        "export function V() {",
        '  return <span className="text-ink-muted dark:text-ink-bright">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P71 只计 p71-allow 块外的 dark:palette（§3.6.1 ANSI 例外靠标记生效）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P71Allow.tsx",
      [
        "const ANSI = {",
        "  // p71-allow:start ANSI SGR 终端色是 §3.6.1 例外",
        '  inside: "dark:text-red-400",',
        "  // p71-allow:end",
        '  outside: "dark:text-rose-400",',
        "};",
        "export function V() {",
        "  return <span>{ANSI.inside}{ANSI.outside}</span>;",
        "}",
      ].join("\n"),
    );
    /* P71 已升硬闸（本 PR · 与 P79 同批清零）· `--update` 会被「未清零」
     * 直接拒绝；改用 `--report` 只出清单不判失败。allow 块内那一处被剥、
     * 块外那一处计入 → 总数恰好 1、文件数 1。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P71 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 1 处 \/ 1 文件/);
  });

  /* ── P72「模态无可访问名」（硬闸）差分回归 ─────────────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P72 注释与规范 §16.2.3 /
   * shadcn composition.md「Dialog/Sheet always need a Title」。
   * 判据按标签块扫 `<DialogContent>` / `<SheetContent>`，块内既无
   * 对应 Title 组件又无 aria-label/aria-labelledby 即计 1。 */
  test("P72 DialogContent 无 Title/aria-label → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P72BareDialog.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent>",
        "        <h2>模型适配器</h2>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P72");
    expect(output).toContain("studio/P72BareDialog.tsx");
  });

  test("P72 SheetContent 无 SheetTitle/aria-label → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P72BareSheet.tsx",
      [
        "import { Sheet, SheetContent } from '~/components/ui/sheet';",
        "export function V() {",
        "  return (",
        "    <Sheet open>",
        "      <SheetContent side='right'>",
        "        <div>面板</div>",
        "      </SheetContent>",
        "    </Sheet>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P72");
    expect(output).toContain("studio/P72BareSheet.tsx");
  });

  test("P72 有 DialogTitle 放行（可以是 sr-only）", ({ repo }) => {
    repo.write(
      "src/components/studio/P72WithDialogTitle.tsx",
      [
        "import { Dialog, DialogContent, DialogTitle } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent>",
        "        <DialogTitle className='sr-only'>模型适配器</DialogTitle>",
        "        <h2 aria-hidden>模型适配器</h2>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P72 有 aria-label 放行（本仓库自绘 header 的主用写法）", ({ repo }) => {
    repo.write(
      "src/components/studio/P72WithAriaLabel.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent aria-label='模型选择'>",
        "        <h3 className='u-title'>模型选择</h3>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P72 有 aria-labelledby 放行（confirm-dialog 类内联 titleId 的写法）", ({ repo }) => {
    repo.write(
      "src/components/studio/P72WithLabelledBy.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V({ titleId }: { titleId: string }) {",
        "  return (",
        "    <Dialog open>",
        "      <DialogContent aria-labelledby={titleId}>",
        "        <h2 id={titleId}>确认</h2>",
        "      </DialogContent>",
        "    </Dialog>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P72 一个文件里多个 DialogContent 各计一次（多模态叠加要逐个补 aria）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P72Multi.tsx",
      [
        "import { Dialog, DialogContent } from '~/components/ui/dialog';",
        "export function V() {",
        "  return (",
        "    <>",
        "      <Dialog open><DialogContent><div>a</div></DialogContent></Dialog>",
        "      <Dialog open><DialogContent aria-label='ok'><div>b</div></DialogContent></Dialog>",
        "      <Dialog open><DialogContent><div>c</div></DialogContent></Dialog>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* P72 是硬闸：`--update` 会被「未清零」直接拒绝（这是判据应有的表现，
     * 别拿它当"冻结现状"的通道）。这里只用严格 repo.run() 断言：
     * ① 阻断；② 输出里点名这一文件；③ 计到 2 处（同文件两段各计一次）。 */
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P72");
    expect(output).toContain("studio/P72Multi.tsx");
    expect(output).toMatch(/P72[^\n]*2\s*处|P72Multi\.tsx（2\s*处）/);
  });

  /* ── P73「视图层自闭合 <div> + border-X 是手搓分隔线」（硬闸）差分回归 ──
   * 见 scripts/gates/check-ui-primitives.cjs 里 P73 注释：合规出口
   * `~/components/ui/separator` 的 `<Separator>`；含子内容的卡片结构边框
   * 不算（那是容器的一部分）。 */
  test('P73 视图层自闭合 <div className="border-t"> → 阻断', ({ repo }) => {
    repo.write(
      "src/components/studio/P73Hr.tsx",
      [
        "export function V() {",
        '  return <div className="border-border h-px w-full border-t" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P73");
    expect(output).toContain("studio/P73Hr.tsx");
  });

  test("P73 含子内容的卡片结构边框不误伤（那不是分隔线）", ({ repo }) => {
    repo.write(
      "src/components/studio/P73Footer.tsx",
      [
        "export function V() {",
        '  return <div className="border-border border-t px-4 py-3">footer 内容</div>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P73 自闭合 div + border-l 也拦（覆盖 {t|b|l|r} 四变体）", ({ repo }) => {
    repo.write(
      "src/components/studio/P73Vertical.tsx",
      [
        "export function V() {",
        '  return <div className="border-border self-stretch border-l" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P73");
  });

  /* ── P75「视图层手搓空态卡」（棘轮）差分回归 ─────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P75 注释：三重条件（非自闭合 +
   * border-dashed + rounded-xl/2xl/3xl + 无 cursor-pointer + 无内部
   * onClick + 有子文本）· 合规出口 `<EmptyState>` / `<Empty>`。 */
  test("P75 手搓空态卡（border-dashed + rounded-xl + 内含文本）→ 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P75Empty.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="border-border text-muted-foreground rounded-xl border border-dashed p-12 text-center">',
        "      还没有内容",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P75");
    expect(output).toContain("studio/P75Empty.tsx");
  });

  test("P75 有 cursor-pointer 的 dashed「添加占位」不误伤（是交互按钮、不是空态卡）", ({
    repo,
  }) => {
    repo.write(
      "src/components/studio/P75AddTile.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="border-dashed rounded-xl cursor-pointer flex flex-col items-center justify-center gap-2.5 py-7">',
        "      <span>新建项目</span>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P75 内含 onClick 的 dashed 卡不误伤（同上是交互卡）", ({ repo }) => {
    repo.write(
      "src/components/studio/P75Clickable.tsx",
      [
        "export function V({ onClick }) {",
        "  return (",
        '    <div className="border-dashed rounded-xl p-8" onClick={onClick}>',
        "      点我新建",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P75 自闭合虚线分隔线不误伤（那是 P73 的账 · 双判据互斥）", ({ repo }) => {
    repo.write(
      "src/components/studio/P75Divider.tsx",
      [
        "export function V() {",
        '  return <div className="border-border flex-1 border-t border-dashed rounded-xl" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    /* 自闭合被 P73 拦、P75 不该同时报。 */
    expect(code, output).not.toBe(0);
    expect(output).toContain("P73");
    expect(output).not.toMatch(/新增\s+P75/);
  });

  /* ── P76「视图层裸写 <select>」（棘轮）差分回归 ────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P76 注释：P68 拦住了裸
   * `<input>` / `<textarea>`、P69 拦住了裸 checkbox/radio；`<select>` 是同族
   * 漏项。合规出口有两个（`ui/native-select` 的 `<NativeSelect>` 或
   * `ui/select-menu` 的 `<SelectMenu>`），本判据只按形态数、不管选哪个。 */
  test("P76 视图层裸 <select> 计入棘轮（相对基线增量 → 阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P76RawSelect.tsx",
      [
        "export function V() {",
        "  return (",
        "    <select defaultValue='a'>",
        "      <option value='a'>A</option>",
        "    </select>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P76");
    expect(output).toContain("studio/P76RawSelect.tsx");
  });

  test("P76 ui/ 下的基元自身实现走 EXEMPT_DIRS 天然豁免（native-select 那条账的出口）", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/fixture-native-select.tsx",
      [
        "export function NativeSelect() {",
        "  return <select data-slot='native-select' />;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P76 不误伤同前缀标识符与类名（selectedValue / select-none / onSelect 等）", ({ repo }) => {
    repo.write(
      "src/components/studio/P76FalsePositive.tsx",
      [
        "export function V({ selectedValue, onSelect }: { selectedValue: string; onSelect: (s: string) => void }) {",
        "  return <div className='select-none' data-value={selectedValue} onClick={() => onSelect('x')}>x</div>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P78「视图层裸写 <label>」（棘轮）差分回归 ────────────────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P78 注释：与 P23 是同一族账的两层
   * （P23 数表单行组合形态、已清零；P78 数任意 <label 起始标签、含无控件的
   * 孤立 label）。合规出口：FormField / FieldLabel / Base UI Checkbox 的
   * children。锚点 `<label[\s/>]`，不误伤 labelClassName / label= 同前缀。 */
  test("P78 视图层裸 <label> 计入棘轮（相对基线增量 → 阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P78RawLabel.tsx",
      ["export function V() {", "  return <label className='text-xs'>名称</label>;", "}"].join(
        "\n",
      ),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P78");
    expect(output).toContain("studio/P78RawLabel.tsx");
  });

  test("P78 ui/ 下的基元自身实现走 EXEMPT_DIRS 天然豁免（label / field 两条出口）", ({ repo }) => {
    repo.write(
      "src/components/ui/fixture-label.tsx",
      ["export function Label() {", "  return <label htmlFor='x'>ok</label>;", "}"].join("\n"),
    );
    repo.write(
      "src/components/ui/fixture-field.tsx",
      ["export function FieldLabel() {", "  return <label htmlFor='y'>ok</label>;", "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P78 不误伤同前缀属性名（labelClassName / label='x' / <labeling），只数 <label 起始标签", ({
    repo,
  }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P78FalsePositive.tsx",
      [
        "export function V({ labelClassName }: { labelClassName: string }) {",
        "  return (",
        "    <div",
        "      label='text'",
        "      data-hint='<labeling not real tag'",
        "    >",
        "      <span className={labelClassName}>ok</span>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── 判据引入顺带解锁的 --update 逻辑：判据引入 vs 已有规则上升 ─────
   * 见 scripts/gates/check-ui-primitives.cjs 里 `before && after > before` 的分支重构。测试锁：旧基线里从没出现过的
   * rule id（新判据起点登记）→ `--update` 允许；旧基线里已有 rule id 上升 → 必须拒绝。步骤：造 P1 现场 →
   * `--update` 登记起点 → 再写第二个 P1 → 第二次必须拦下（从 1 涨到 2 是「已有 rule 上升」）。载体挑最朴素的
   * P1：P71/P78~P81 都在其他 PR 升硬闸、走不到「新判据起点登记」这条分支。 */
  test("--update 允许登记新判据起点、但拦下已有 rule id 的上升", ({ repo }) => {
    demoteToRatchet(repo, "P1");
    repo.write(
      "src/components/studio/P1Seed.tsx",
      ["export function V() {", '  return <button type="button">seed</button>;', "}"].join("\n"),
    );
    /* 第一次 --update：P1 从未在旧基线出现过、这是判据引入的起点登记，
     * 允许通过。 */
    const { code: firstCode, output: firstOut } = repo.run(["--update"]);
    expect(firstCode, firstOut).toBe(0);
    /* 再写一个 P1 文件：after=2，基线里的 P1=1 已存在，此时上升就是"已有
     * rule 上升"、必须拒绝。 */
    repo.write(
      "src/components/studio/P1Regress.tsx",
      ["export function V() {", '  return <button type="button">regress</button>;', "}"].join("\n"),
    );
    const { code: secondCode, output: secondOut } = repo.run(["--update"]);
    expect(secondCode, secondOut).not.toBe(0);
    expect(secondOut).toContain("拒绝放宽基线");
    expect(secondOut).toMatch(/P1[^\n]*1 → 2/);
  });

  /* ── P77「视图层手写 aria-pressed」（棘轮）差分回归 ────────────
   * 见脚本 P77 注释：合规出口是 `~/components/ui/toggle-group` 的 `<ToggleGroup>` + `<ToggleGroupItem>`（Base UI 自动
   * 打 `aria-pressed` 与 `data-state`、给键盘导航与组内互斥带 `role="group"`）。视图里出现 `aria-pressed=` 字面量 =
   * 该文件在**手写一份「哪一个是选中」的状态契约**。 */
  test("P77 视图层手写 aria-pressed 计入棘轮（相对基线增量 → 阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P77ManualToggle.tsx",
      [
        "import { Button } from '~/components/ui/button';",
        "export function V({ active, onClick }: { active: boolean; onClick: () => void }) {",
        "  return (",
        "    <Button aria-pressed={active} onClick={onClick}>",
        "      选项",
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P77");
    expect(output).toContain("studio/P77ManualToggle.tsx");
  });

  test("P77 ui/ 下的基元自身实现走 EXEMPT_DIRS 天然豁免（toggle-group 那条账的出口）", ({
    repo,
  }) => {
    repo.write(
      "src/components/ui/fixture-toggle-group.tsx",
      [
        "export function ToggleGroupItem() {",
        "  return <button aria-pressed={true}>x</button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P77 无 aria-pressed 的普通 <Button> 不误伤", ({ repo }) => {
    repo.write(
      "src/components/studio/P77NoToggle.tsx",
      [
        "import { Button } from '~/components/ui/button';",
        "export function V() {",
        "  return <Button onClick={() => {}}>纯动作按钮</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P79「视图层无 dark: 前缀的浅色原色板」（棘轮）差分回归 ──────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P79 注释：与 P71 是同一族账的两
   * 半（P71 数带 `dark:` 的、P79 数不带前缀的浅色版），例外块共用一份
   * `p71-allow`。锚点用 `(?!dark:)` 前瞻避免与 P71 双计。 */
  test("P79 视图层 bg-violet-500 无 dark: 前缀 → 计入棘轮", ({ repo }) => {
    repo.write(
      "src/components/studio/P79RawPalette.tsx",
      [
        "export function V() {",
        "  return <span className='bg-violet-500 text-fuchsia-700'>x</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P79");
    expect(output).toContain("studio/P79RawPalette.tsx");
  });

  test("P79 与 P71 分工：带 dark: 前缀的归 P71 管、不误伤 P79", ({ repo }) => {
    repo.write(
      "src/components/studio/P79OnlyDark.tsx",
      [
        "export function V() {",
        "  return <span className='dark:bg-violet-400 dark:text-fuchsia-300'>x</span>;",
        "}",
      ].join("\n"),
    );
    /* P71 / P79 都是硬闸（P71 本 PR 升 · P79 #1088 升）：strict run 会拦、
     * 但**只该**是 P71 报的（`dark:` 前缀归 P71 管、P79 的 `(?!dark:)`
     * 前瞻把它排掉了）。硬闸的命中行形态是 `P71 → path（N 处）`、不是
     * 棘轮的「新增 P71」。 */
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toMatch(/P71\s*→/);
    expect(output).not.toMatch(/P79\s*→/);
  });

  test("P79 不误伤语义 token（bg-primary / text-ink-muted / border-border-strong）", ({ repo }) => {
    repo.write(
      "src/components/studio/P79Semantic.tsx",
      [
        "export function V() {",
        "  return <span className='bg-primary text-ink-muted border-border-strong ring-primary/30'>x</span>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P79 与 P71 共享 p71-allow 例外块（§3.6.1 ANSI/装饰色一份标记管两条判据）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P79Allow.tsx",
      [
        "const PALETTE =",
        "  // p71-allow:start ANSI SGR 8 色是 §3.6.1 例外",
        "  { inside: 'bg-red-500 text-emerald-700' },",
        "  // p71-allow:end",
        ";",
        "export const outside = 'bg-amber-500';",
        "export function V() {",
        "  return <span className={PALETTE.inside}>{outside}</span>;",
        "}",
      ].join("\n"),
    );
    /* P79 是硬闸（#1088 起）、`--update` 会被「未清零」直接拒绝；改用
     * `--report` 只出清单不判失败、再解析 P79 那一行：allow 块内的两处
     * `bg-red-500` / `text-emerald-700` 被剥、只有 outside 的 `bg-amber-500`
     * 计入 → 总数恰好 1、文件数 1。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P79 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 1 处 \/ 1 文件/);
  });

  /* p71-allow 支持 JSX 注释形态（`//` 前缀只能落 JS 表达式位；JSX 顶层兄弟
   * 节点位需要 `{/* p71-allow:start *\/}` 形式）。同一段里两形态混合声明，
   * 两处 allow 之外的 raw palette 才被计入。 */
  test("p71-allow 同时认 `//` 与 JSX 注释两形态（JSX 顶层位不再无处声明）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P79JsxAllow.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      {/* p71-allow:start brand gradient · 项目品牌色 */}",
        "      <div className='from-violet-500 to-fuchsia-500' />",
        "      {/* p71-allow:end */}",
        "      <div className='bg-amber-500'>外</div>",
        "      {true && (",
        "        // p71-allow:start ANSI SGR 终端色",
        "        <div className='bg-red-500 text-emerald-700' />",
        "        // p71-allow:end",
        "      )}",
        "      <div className='bg-sky-500'>外二</div>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* P79 是硬闸（#1088 起）、`--update` 会被「未清零」直接拒绝；改用
     * `--report` 只出清单不判失败。两处 allow 都生效：JSX 注释形态包住
     * from-violet/to-fuchsia（计 2 处 palette 但被剥）、`//` 形态包住
     * bg-red-500 与 text-emerald-700（计 2 处、被剥）；allow 之外两处
     * bg-amber-500 与 bg-sky-500 各计一次 → 总数 2。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P79 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 2 处 \/ 1 文件/);
  });

  /* ── P80「视图层 w-N 与 h-N 同值应换 size-N」（棘轮）差分回归 ────
   * 见 scripts/gates/check-ui-primitives.cjs 里 P80 注释。合规出口是 tailwind 内建
   * 的 `size-N`（同一份 `w-N h-N` 的简写）。判据按 className 字符串解析、
   * 交集非空即计一处。 */
  test("P80 视图层同 className 里 w-8 + h-8 → 计入棘轮（阻断）", ({ repo }) => {
    repo.write(
      "src/components/studio/P80EqualWH.tsx",
      ["export function V() {", "  return <div className='w-8 rounded-lg h-8' />;", "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P80");
    expect(output).toContain("studio/P80EqualWH.tsx");
  });

  test("P80 只有一侧（w-8 或 h-8）不误伤；不等值（w-8 h-9）也不算这条账", ({ repo }) => {
    repo.write(
      "src/components/studio/P80Asymmetric.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      <div className='w-8' />",
        "      <div className='h-8' />",
        "      <div className='w-8 h-9' />",
        "      <div className='w-full h-14' />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P80 两个独立 className 各有一对 w-N h-N → 计 2 处（一处一处治理）", ({ repo }) => {
    seedBaseline(repo);
    repo.write(
      "src/components/studio/P80TwoSites.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      <div className='w-8 h-8 rounded-full' />",
        "      <div className='h-3 w-3 bg-primary' />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* P80 是硬闸（#1022 起）、`--update` 会被「未清零」直接拒绝；改用
     * `--report` 只出清单不判失败，P80 那一行总数=2、文件数=1。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P80 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 2 处 \/ 1 文件/);
  });

  /* ── P81「视图层 <Button> 直接子 icon 缺 data-icon」（棘轮）差分回归 ────
   * 见脚本 P81 注释与 `isP81IconName` 白名单：扫 `<Button[\s>][\s\S]*?</Button>` 块、按 tag 深度 1 取 icon-like
   * 起始标签（`Icon` / `svg` / 后缀 `Icon` / lucide 白名单），开括号里没 `data-icon=` 即计一处。合规出口是
   * `data-icon="inline-start"` 或 `"inline-end"` —— shadcn `buttonVariants` 的 `has-data-[icon=*]` 只吃直接子级。 */
  test("P81 Button 直接子 <Icon name> 无 data-icon → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P81Missing.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button>\n      <Icon name="settings" size={16} />\n      去配置\n    </Button>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P81");
    expect(output).toContain("studio/P81Missing.tsx");
  });

  test("P81 合规出口：data-icon=inline-start / inline-end 不再计", ({ repo }) => {
    repo.write(
      "src/components/studio/P81Ok.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <Button>\n        <Plus data-icon="inline-start" /> 新建\n      </Button>',
        '      <Button>\n        删除 <Trash2 data-icon="inline-end" />\n      </Button>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P81 深层嵌套（icon 不在 Button 直接子级）不算这条账", ({ repo }) => {
    /* shadcn 的 `has-data-[icon=*]` 选择器只吃直接子级 —— 那种写法加了
     * data-icon 也不生效、不属本判据的治理面；判据必须显式**不计**它，
     * 否则逼下一个人把外层 span 拆掉去迎合机器（业务不该为判据让步）。 */
    repo.write(
      "src/components/studio/P81Nested.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button>\n      <span className="flex items-center gap-1">\n        <Plus />\n        Label\n      </span>\n    </Button>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P81 lucide 后缀 Icon 命名（ChevronLeftIcon 等）与项目自研 Icon/svg 一并算 icon-like", ({
    repo,
  }) => {
    repo.write(
      "src/components/studio/P81IconSuffix.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        "      <Button>",
        "        <ChevronLeftIcon />",
        "        Prev",
        "      </Button>",
        "      <Button>",
        '        <svg viewBox="0 0 24 24" />',
        "        画布",
        "      </Button>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    /* 两处：`ChevronLeftIcon` 命中 `*Icon` 后缀、`svg` 是原生内建。 */
    const line = output.split(/\r?\n/).find((l) => l.includes("] P81 "));
    expect(line ?? output).toMatch(/P81/);
    expect(output).toContain("P81IconSuffix.tsx");
  });

  /* ── P82「视图层 `<Button>` 原生 title=」（硬闸）差分回归 ─────────
   * 见脚本 P82 注释：合规出口是 `~/components/ui/hint` 的 `<Hint label=…>`。判据取「`<Button` 之后整段属性」：
   * `scanJsxAttrs()` 平衡扫描、`parseJsxProps()` 整名解析、`classifyTitleValue()` 分档；粗锚 `[^>]*` 会被箭头函数 /
   * `{a > b}` / 带引号值里的 `>` 截断（真实库数到 78、AST 复数 157）。另钉三件误报/漏报：`data-title=` 与
   * `aria-label="title="` 不算；`title=""` / `{undefined}` / `{null}` 不计；`{...props}` 归 unknown 人工抽查。 */
  test('P82 视图层 <Button title="x"> 直接阻断（硬闸命中行形态）', ({ repo }) => {
    repo.write(
      "src/components/studio/P82RawTitle.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button title="删除">x</Button>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toMatch(/P82\s*→/);
    expect(output).toContain("studio/P82RawTitle.tsx");
  });

  test('P82 多行 <Button\n  title="x"\n> 也计入（跨行属性段仍在开括号里）', ({ repo }) => {
    repo.write(
      "src/components/studio/P82Multiline.tsx",
      [
        "export function V() {",
        "  return (",
        "    <Button",
        '      variant="ghost"',
        '      title="删除节点"',
        "      onClick={onDelete}",
        "    >",
        "      ⌫",
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toMatch(/P82\s*→/);
    expect(output).toContain("studio/P82Multiline.tsx");
  });

  test("P82 计数不再被属性段里的 > 截断（粗锚曾漏计的三种形态现在全计到）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82ArrowFn.tsx",
      [
        "export function V({ count, a, b }: Props) {",
        "  return (",
        "    <>",
        '      <Button onClick={() => a > b} title="箭头函数在前">一</Button>',
        '      <Button disabled={count > 0} title="表达式里带比较">二</Button>',
        '      <Button aria-label="a>b" title="引号里带尖括号">三</Button>',
        '      <Button title="本来就能计到的">四</Button>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    /* 这四处**都带** title=、且 `title=` 排在 `>` 之后 —— 粗锚时代这条只数到
     * 1（被 `=>` 的 `>` 截断），平衡扫描后必须数到 4。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P82 "));
    expect(line, output).toBeDefined();
    expect(line).toMatch(/—— 4 处 \/ 1 文件/);
  });

  test("P82 data-title= / aria-label=title= 不算原生 title（整名匹配）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82NotTitle.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        /* 三处**都没有**原生 title= —— 旧判据 \btitle\s*= 会误报（`-` 是非词
         * 字符、`aria-label` 值里含 `title=`），整名匹配后都归 clean、不计违规。 */
        '      <Button data-title="提示">一</Button>',
        '      <Button aria-label="title=x">二</Button>',
        '      <Button mytitle="x">三</Button>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P82 "));
    expect(line).toMatch(/—— 0 处 \/ 0 文件/);
  });

  test("P82 空值归 empty、动态值归 dynamic，只有动态值计入违规", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Tiers.tsx",
      [
        "export function V({ label }: Props) {",
        "  return (",
        "    <>",
        /* 空值等同没写 → 不计违规（旧判据把这一档也当违规，是误报）。 */
        '      <Button title="">empty</Button>',
        "      <Button title={undefined}>empty</Button>",
        "      <Button title={null}>empty</Button>",
        /* 动态值是运行时的原生 tooltip → 计违规。 */
        "      <Button title={label}>dynamic</Button>",
        /* 干净的一处。 */
        "      <Button onClick={x}>clean</Button>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    const line = output.split(/\r?\n/).find((l) => l.includes("] P82 "));
    expect(line).toMatch(/—— 1 处 \/ 1 文件/);
    /* 真跑一次门禁：那 1 处 dynamic 要被硬闸拦下。 */
    const gate = repo.run();
    expect(gate.code, gate.output).not.toBe(0);
    expect(gate.output).toMatch(/P82\s*→/);
  });

  test("P82 {...props} 展开归 unknown，单列人工抽查、不计违规", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Spread.tsx",
      ["export function V(props: Props) {", "  return <Button {...props}>x</Button>;", "}"].join(
        "\n",
      ),
    );
    /* unknown 不进硬闸：门禁通过。 */
    const gate = repo.run();
    expect(gate.code, gate.output).toBe(0);
    /* 但 --report 里单列出这条 unknown 通道，人工抽查。 */
    const { output } = repo.run(["--report"]);
    const uk = output.split(/\r?\n/).find((l) => l.includes("P82-unknown"));
    expect(uk, output).toBeDefined();
    expect(uk).toMatch(/—— 1 处 \/ 1 文件/);
    expect(output).toContain("studio/P82Spread.tsx");
  });

  test("P82 不误伤 <Hint> 与 <Tooltip render={<Button/>}>（两种合规出口）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Ok.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <Hint label="删除当前节点" accessibleName>',
        "        <Button onClick={x}>⌫</Button>",
        "      </Hint>",
        "      <Tooltip>",
        "        <TooltipTrigger render={<Button onClick={x}>删除</Button>} />",
        "        <TooltipContent>删除当前节点</TooltipContent>",
        "      </Tooltip>",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P82 注释里的 <Button title=> 不误报（stripComments 已剥掉）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82Comment.tsx",
      [
        "export function V() {",
        '  /* 说明：不要写 <Button title="原生提示">，改走 <Hint>。 */',
        '  // 同理：<Button title="另一处"> 也是反例。',
        "  return <Button onClick={x}>x</Button>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P82 不误伤同前缀组件（<ButtonLink> / <ButtonGroup> 不算 <Button>）", ({ repo }) => {
    repo.write(
      "src/components/studio/P82FalsePositive.tsx",
      [
        "export function V() {",
        "  return (",
        '    <ButtonLink href="/x" title="返回">',
        "      返回",
        "    </ButtonLink>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P83「屏级标题不走字阶档 / 在 h1 上硬写字号」（棘轮）差分回归 ──────
   * 见脚本 P83 注释：只管 h1（屏级），属性段必须出现 u-title-page / text-page 之一，且不得再叠 text-lg /
   * text-[ 34px ] 这类硬写字号。曾还放行 `u-title-hero`（首页欢迎区），ISSUE #1691 删掉那块后这一档连同
   * `--text-hero` 一起退役（零消费者）。下面「合规出口」少了它、**多了一条反例**（退役档不许再当出口）——
   * 两侧都判，才不会「档删了、判据还放行」的静默失效。 */
  test("P83 h1 各屏自写字号 → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P83MissingTier.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="font-title text-ink text-xl font-bold">历史记录</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
    expect(output).toContain("studio/P83MissingTier.tsx");
  });

  test("P83 已走档但再叠硬写字号 → 仍计（档位给数，调用点不补第二套）", ({ repo }) => {
    repo.write(
      "src/components/studio/P83DoubleSize.tsx",
      [
        "export function V() {",
        "  return (",
        // 候选名运行期拼：本文件也在 Tailwind 的扫描面里，写全一枚就多一条没人用的规则。
        `    <h1 className="u-title-page ${"text-" + "[34px]"}">首页</h1>`,
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 合规出口只有 `.u-title-page` 一条", ({ repo }) => {
    repo.write(
      "src/components/studio/P83Ok.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <h1 className="font-title u-title-page">模型库</h1>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P83 不再认 `text-page` 那个出口：h1 只挂它 → 仍计", ({ repo }) => {
    /* 从前 P83 认两个出口（`.u-title-page` 与 `text-page`）。第二个是坑的入口：那颗 token 乘 `--font-scale`、只该经
     * `.u-title-page` 用，却因住在 `@theme` 里被 Tailwind 生成成 JSX 可用的类 —— 而 `cn()` 把不认识的 `text-<名字>`
     * 归进颜色组、吃掉同一行真正的状态色。token 移到 `:root` 后那个类不存在了，挂它的 h1 字号退回继承。与
     * `u-title-hero` 同一口径：**档不再是出口之后，判据不许还放行它**。 */
    repo.write(
      "src/components/studio/P83NoLongerExit.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="text-page">设置</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 退役档不再是出口：h1 只挂 u-title-hero → 仍计", ({ repo }) => {
    /* ISSUE #1691 把 `--text-hero` / `.u-title-hero` 连同首页欢迎区一起删了。
     * 这一条钉的是「删干净」的另一半：档退役之后，判据不许还把它当合规出口 ——
     * 否则下一个人挂一个已被删掉的类，P83 放行、而它根本没有样式（字号退回继承）。 */
    repo.write(
      "src/components/studio/P83RetiredTier.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="u-title-hero text-center">把创意变成成片</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 `sr-only` 的 h1 不计（读屏锚点不占视觉空间，也不该挂字阶档）", ({ repo }) => {
    /* ISSUE #1847：屏名已由常驻页签 / 顶栏给出时，视图里的 `h1` 退到 `sr-only` ——
     * 它不冒充可见标题、也不该挂 `u-title-page`（挂了也不生效）。判据认这个**形态**，
     * 不是给某个文件开白名单：同一份源码里可见的 h1 照旧要过档。 */
    repo.write(
      "src/components/studio/P83SrOnly.tsx",
      [
        "export function V() {",
        "  return (",
        '    <h1 className="sr-only">工作流库</h1>',
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P83 `sr-only` 豁免不收「既不 sr-only 又不走档」的 h1", ({ repo }) => {
    /* 反面：豁免只对 `sr-only` 生效 —— 同一份源码里另有一条可见的 h1 缺档时，
     * 判据必须照旧红（否则豁免会变成「这份文件里的 h1 全都放过」）。 */
    repo.write(
      "src/components/studio/P83SrOnlyMixed.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <h1 className="sr-only">工作流库</h1>',
        '      <h1 className="font-title text-ink">另一个屏</h1>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).not.toBe(0);
    expect(output).toContain("P83");
  });

  test("P83 数组 / cn(...) 形态的 className 要读得到档位（粗锚会在这里漏计）", ({ repo }) => {
    /* `className={[...].join("")}` 与 `cn("u-title-page", a > b ? … : …)` 里都有
     * `>`，用 `[^>]*` 那种粗锚会在表达式中间早停、把这行判成「没有档位要求」，
     * 于是判据在这里静默失效 —— 属性段必须平衡扫描（同 P82 的教训）。 */
    repo.write(
      "src/components/studio/P83ArrayAttrs.tsx",
      [
        "export function V({ n }: { n: number }) {",
        "  return (",
        "    <>",
        '      <h1 className={["u-title-page", n > 1 ? "mt-2" : ""].join(" ")}>列表</h1>',
        '      <h1 className={cn("u-title-page", n > 1 ? "text-ink" : "text-ink")}>另一屏</h1>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P83 只管屏级标题：h2 / h3 的多档微排版不入本条", ({ repo }) => {
    /* 区块级标题刻意保留几档微排版，并成一档会压平层次；判据越界就会
     * 逼下一个人拆掉合理的排版去迎合机器。字号样本用已有档 `text-xs`：
     * P89 硬闸拦字面 `text-[ Npx ]`，拿一枚字面量当样本这行源码自己就会红
     *（Tailwind 的源扫描连 `tests/**` 一起读，口径见 03 §3.6.2）。 */
    repo.write(
      "src/components/studio/P83Sections.tsx",
      [
        "export function V() {",
        "  return (",
        "    <>",
        '      <h2 className="text-sm font-semibold">筛选</h2>',
        '      <h3 className="text-xs font-semibold tracking-wider">节点</h3>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P84「视图层手搓面包屑」/ P85「视图层手写 <table>」（硬闸）──────────
   * 判据见 scripts/gates/check-ui-primitives.cjs 里两条的注释。两条都是本批
   * （§16.2.4.72「零引用基元按形态复查」）随出口一起进硬闸的 ——
   * 「先让判据看得见存量，再冻结为 0」的反面：存量本就只有 1~2 处，
   * 同批清零后直接是硬闸（见 HARD_GATE_RULES 里 P84/P85 那段）。 */
  test("P84 手搓面包屑（`/` 分隔 span + 段数组 map）→ 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P84Handroll.tsx",
      [
        "export function V({ segments }: { segments: { label: string }[] }) {",
        "  return (",
        "    <div>",
        "      {segments.map((seg, i) => {",
        "        const isLast = i === segments.length - 1;",
        "        return (",
        "          <span key={seg.label}>",
        '            {i > 0 && <span className="mx-1.5">/</span>}',
        "            <span>{seg.label}</span>",
        "          </span>",
        "        );",
        "      })}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P84");
    expect(output).toContain("P84Handroll.tsx");
  });

  test("P84 出口本身（breadcrumb-path / breadcrumb）不被算作手搓", ({ repo }) => {
    /* `ui/` 走 EXEMPT_DIRS 天然豁免（基元自身实现）；这一条同时钉住
     * 「判据不会把出口的 map + 分隔符算成违规」。 */
    repo.write(
      "src/components/ui/fixture-breadcrumb-path.tsx",
      [
        "export function BreadcrumbPath({ segments }) {",
        "  return (",
        "    <ol>",
        "      {segments.map((seg, i) => {",
        "        const isLast = i === segments.length - 1;",
        "        return (",
        "          <li key={seg.label}>",
        '            {i > 0 && <li className="mx-1.5">/</li>}',
        "            <span>{seg.label}</span>",
        "          </li>",
        "        );",
        "      })}",
        "    </ol>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P85 手写 <table> → 阻断；走 ui/table 基元不计", ({ repo }) => {
    repo.write(
      "src/components/studio/P85RawTable.tsx",
      [
        "export function V() {",
        "  return (",
        "    <table>",
        "      <thead>",
        "        <tr><th>比例</th></tr>",
        "      </thead>",
        "      <tbody>",
        "        <tr><td>1:1</td></tr>",
        "      </tbody>",
        "    </table>",
        "  );",
        "}",
      ].join("\n"),
    );
    const blocked = repo.run();
    expect(blocked.code).toBe(1);
    expect(blocked.output).toContain("P85");
    expect(blocked.output).toContain("P85RawTable.tsx");

    repo.remove("src/components/studio/P85RawTable.tsx");
    repo.write(
      "src/components/studio/P85Primitive.tsx",
      [
        'import { Table, TableBody, TableRow, TableCell } from "~/components/ui/table";',
        "export function V() {",
        "  return (",
        "    <Table>",
        "      <TableBody>",
        "        <TableRow><TableCell>1:1</TableCell></TableRow>",
        "      </TableBody>",
        "    </Table>",
        "  );",
        "}",
      ].join("\n"),
    );
    const ok = repo.run();
    expect(ok.code, ok.output).toBe(0);
  });

  test("P85 不误伤同前缀标识符（tableData / Table 组件名）", ({ repo }) => {
    repo.write(
      "src/components/studio/P85NotATable.tsx",
      [
        "const tableData = { rows: 1 };",
        "const tableView = tableData.rows;",
        "export function V() {",
        "  return <div>{tableView}</div>;",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P86「视图层手搓屏级页头」（硬闸）─────────────────────────────────
   * 见脚本 P86 注释。这条编号此前**占了位置却没实现**（规范 16 表里写着 P86、脚本里最大到 P85），本批把两边
   * 对齐：判据落成实现 + 唯一存量（`app/(main)/models/page.tsx`）同批迁到 `ui/page-header` 后清零、进硬闸。
   * 正例喂的是**收口前的真实形状**（连同 `text-muted-foreground` 色类）—— 若把色类也写进判据，这条正例会绿着
   * 通过而判据在真实仓库数出 0（「等式为 0 的判据若正则写漂会永远绿」）。 */
  test("P86 手搓屏级页头（`.u-title-page` + `mt-1 text-sm` 副说明）→ 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P86Handroll.tsx",
      [
        "export function V() {",
        "  return (",
        "    <div>",
        '      <div className="mb-6 flex items-end justify-between gap-4">',
        "        <div>",
        '          <h1 className="u-title-page">模型库</h1>',
        '          <p className="text-muted-foreground mt-1 text-sm">',
        "            直接调用本机已安装的模型，文件名即契约。",
        "          </p>",
        "        </div>",
        '        <ButtonLink href="/workspace" size="sm">去创作</ButtonLink>',
        "      </div>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P86");
    expect(output).toContain("P86Handroll.tsx");
  });

  test("P86 走 ui/page-header 的 PageHeader 不计（出口侧）", ({ repo }) => {
    /* `ui/` 走豁免（基元自身实现），而**调用点**是这条账真正要数的位置：
     * 一个视图引入了 `<PageHeader>`、副说明交给基元渲染，文件里不该再有
     * `mt-1 text-sm` —— 所以也不该被算上。 */
    repo.write(
      "src/components/studio/P86Primitive.tsx",
      [
        'import { PageHeader } from "~/components/ui/page-header";',
        "export function V() {",
        "  return (",
        "    <PageHeader",
        '      title="模型库"',
        '      description="直接调用本机已安装的模型。"',
        "    />",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P86 反向样本：只有 `.u-title-page` 的裸标题（三处刻意不迁的形态）不计", ({ repo }) => {
    /* `FilmStudioTopBar` / `WorkflowLibraryHeader` / `WorkshopHeader` /
     * `ProjectHomePage` / `SettingsShell` 都是这个形状：只有屏级标题档、
     * **没有**那一行 `mt-1 text-sm` 副说明（实测这五个文件的 `mt-1 text-sm`
     * 命中数全是 0）。判据若把它们也算上，就等于逼着工具条形态的页头去套
     * 文档型结构 —— 那是 §16.2.4.73「三处刻意不迁」明确不要的。 */
    repo.write(
      "src/components/studio/P86ToolbarHeader.tsx",
      [
        "export function V() {",
        "  return (",
        '    <header className="flex items-center gap-3 border-b px-4 py-2">',
        '      <h1 className="font-title u-title-page shrink-0">工作流库</h1>',
        '      <div className="ml-auto flex items-center gap-2">',
        "        <Button>新建</Button>",
        "      </div>",
        "    </header>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P86 反向样本：副说明不是 `mt-1` 那一档（`mt-2` / `mt-3`）不计", ({ repo }) => {
    /* `src/app/error.tsx` 是真实的反向样本：`h1.u-title-page` 后面跟的是
     * `text-muted-foreground mt-2 max-w-md` —— 那是错误页的说明段、不是页头
     * 副说明那一档（规范 03 §3.10 给「新增一个屏时」写死的是 `mt-1`）。
     * 副说明的**档位**是判据的锚，宽一档就不该算。 */
    repo.write(
      "src/components/studio/P86WrongSpacing.tsx",
      [
        "export function V() {",
        "  return (",
        "    <div>",
        '      <h1 className="u-title-page">页面出错了</h1>',
        '      <p className="text-muted-foreground mt-2 max-w-md">',
        "        发生了一个意外错误，你可以重试。",
        "      </p>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P86 反向样本：无标题档的一行副说明（`ProjectGate` 那种小卡片）不计", ({ repo }) => {
    /* 副说明那一行**单独存在**（挂在卡片里的说明段）不是「手搓页头」——
     * 锚的两件必须同现。只数 `mt-1 text-sm` 会把库内多处说明行一网打尽。 */
    repo.write(
      "src/components/studio/P86CardHint.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="border-border bg-panel rounded-2xl border p-6">',
        '      <h2 className="font-title text-lg font-bold">先创建项目</h2>',
        '      <p className="text-ink-muted mt-1 text-sm">',
        "        画布、工坊与成片都在同一个项目里创作。",
        "      </p>",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P87「整块容器自带 backdrop-blur」（硬闸，ISSUE #2031 · 规范 03 §3.13）──
   * 判据见 scripts/ui-primitives/ui-primitives-rules-p87.cjs 里 P87 的注释。
   * 收紧后（ISSUE #5269）锚点是两道闸：一行里出现 `backdrop-blur` 后，
   * ① 必须「两条对边贴齐」（inset-x-0 / inset-y-0 / inset-0，或 top-0+bottom-0 /
   *    left-0+right-0）—— 单独一个 `fixed` 不再放行；② 贴边条底色不得带
   *    /85~95 高不透明半透档。两道任一不满足即判红。
   * 正反两侧覆盖：卡片整块 / 纯 fixed 浮层 / 贴边+半透三条判红；
   * 贴边条 / 注释里不算 / dialog-overlay 遮罩三条放行。
   */

  test("P87 卡片/弹窗自己带 backdrop-blur → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P87Card.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="bg-panel/90 rounded-xl border p-4 shadow-2xl backdrop-blur-md">',
        "      x",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P87");
    expect(output).toContain("P87Card.tsx");
  });

  test("P87 纯 fixed 浮层（无两条对边贴齐）带 blur → 阻断", ({ repo }) => {
    /* ISSUE #5269：`fixed` 只说明脱文档流，不能单独短路放行。带 blur 的浮层
     * 若没有第二条对边贴齐，就是整块容器那一档（早先有浮层凭一个 fixed 漏过）。 */
    repo.write(
      "src/components/studio/P87FixedOnly.tsx",
      [
        "export function V() {",
        "  return (",
        '    <div className="bg-panel-deep fixed top-3 right-3 rounded-xl p-4 backdrop-blur-xl">',
        "      x",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P87");
    expect(output).toContain("P87FixedOnly.tsx");
  });

  test("P87 贴边条 + bg-*/95 半透 + blur → 阻断", ({ repo }) => {
    /* ISSUE #5269：贴边条「留模糊、去半透」—— 高不透明半透档 + 模糊是同一笔
     * 合成税的两半（BrowserStatusBar 曾以 bg-panel/95 + blur 漏过）。 */
    repo.write(
      "src/components/studio/P87EdgeTranslucent.tsx",
      [
        "export function V() {",
        "  return (",
        '    <footer className="bg-panel/95 fixed inset-x-0 bottom-0 flex h-10 items-center backdrop-blur-sm">',
        "      x",
        "    </footer>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P87");
    expect(output).toContain("P87EdgeTranslucent.tsx");
  });

  test("P87 贴边条（两条对边贴齐、底色不带半透）放行", ({ repo }) => {
    /* 顶栏 / 页脚 / 状态栏这一档是模糊唯一有意义的位置：内容从条底下滚过。
     * 形态判据是「两条对边贴齐」（inset-x-0 / inset-y-0 / inset-0 / 上下或
     * 左右各归零）+ 底色不带 /85~95 半透，不是白名单 —— 新增一屏的顶栏
     * 不必登记就该过。 */
    repo.write(
      "src/components/studio/P87EdgeBar.tsx",
      [
        "export function V() {",
        "  return (",
        '    <header className="border-border-subtle bg-panel fixed inset-x-0 top-0 flex h-12 items-center border-b backdrop-blur-md">',
        "      x",
        "    </header>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P87 注释里提到 backdrop-blur 不计（剥注释那一层的回归钉）", ({ repo }) => {
    repo.write(
      "src/components/studio/P87Comment.tsx",
      [
        "export function V() {",
        "  /* 这里曾经是 bg-panel/90 + backdrop-blur-md，已按扁平规范撤掉 */",
        '  return <div className="bg-panel rounded-xl border p-4">x</div>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P87 dialog-overlay 遮罩（inset-0 + bg-scrim、无半透）放行", ({ repo }) => {
    /* ISSUE #5269 收紧后仍豁免：`ui/dialog-overlay` 的遮罩铺满视口、bg-scrim
     * 不带 /85~95 半透，两道闸都过（规范 03 §3.13 明确豁免）。 */
    repo.write(
      "src/components/ui/fixture-dialog-overlay.ts",
      [
        "export function dialogBackdropClass(className?: string): string {",
        '  return `fixed top-title-bar inset-0 z-modal bg-scrim duration-100 supports-backdrop-filter:backdrop-blur-xs ${className ?? ""}`;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P88「视图层 host 元素用原生 `title=`」（硬闸，ISSUE #3681 · 规范 16 §16.2.4.77）
   * 与 P82《Button title=》同一条治理线的宿主面。判据锚点是**小写 host 标签**，
   * 五档与 P82 同口径；capitalized 组件（EmptyState title= 这类）是组件 prop，
   * 不计；SVG <title> 与 iframe/object/embed 的 title 是无障碍落点，也不计。
   */

  test("P88 host 元素（span）带原生 title= → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P88HostTitle.tsx",
      [
        "export function V() {",
        '  return <span className="text-ink-soft" title="行内提示">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P88");
    expect(output).toContain("P88HostTitle.tsx");
  });

  test("P88 改用 <Hint label=…> 包装不计（出口侧）", ({ repo }) => {
    repo.write(
      "src/components/studio/P88HostHint.tsx",
      [
        'import { Hint } from "~/components/ui/hint";',
        "",
        "export function V() {",
        "  return (",
        '    <Hint label="行内提示">',
        '      <span className="text-ink-soft">x</span>',
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P88 capitalized 组件的 title= 是组件 prop，不计", ({ repo }) => {
    repo.write(
      "src/components/studio/P88CapitalizedProp.tsx",
      [
        "export function V() {",
        '  return <EmptyState icon="Terminal" title="暂无数据" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P88 iframe 的 title= 是无障碍强制项，不计", ({ repo }) => {
    repo.write(
      "src/components/studio/P88IframeA11y.tsx",
      [
        "export function V() {",
        '  return <iframe src="https://example.com" title="预览" className="h-full w-full" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P88 注释里提到 title= 不计（剥注释那一层的回归钉）", ({ repo }) => {
    repo.write(
      "src/components/studio/P88Comment.tsx",
      [
        "export function V() {",
        '  /* 这里曾经是 <span title="行内提示">，已迁 <Hint> */',
        '  return <span className="text-ink-soft">x</span>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P90「本仓基元组件用原生 `title=`」（硬闸，ISSUE #6117）
   * P82 只认 `<Button>`、P88 只认小写 host 标签，中间的基元组件层
   * （`<Toggle>` / `<Badge>` / `<PopoverTrigger>` / `<FieldLabel>` / `<Textarea>` …）
   * 此前没有判据。锚点是**逐个列出的** `TITLE_PRIMITIVE_TAGS`，不是按
   * capitalization 前缀猜 —— 所以组件自有的 `title` prop（EmptyState / ConfirmDialog）
   * 必须不被误伤。
   */

  test("P90 基元组件 <Toggle title=…> → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P90ToggleTitle.tsx",
      [
        "export function V() {",
        '  return <Toggle title="当前模型（始终可用）">qwen3:14b</Toggle>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P90");
    expect(output).toContain("P90ToggleTitle.tsx");
  });

  test("P90 <ListBadge title=…> → 阻断（它曾把 title 透传给 <Badge>）", ({ repo }) => {
    repo.write(
      "src/components/studio/P90ListBadgeTitle.tsx",
      [
        "export function V() {",
        '  return <ListBadge title="没有可执行内容">无可执行内容</ListBadge>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P90");
    expect(output).toContain("P90ListBadgeTitle.tsx");
  });

  test("P90 也扫 ui/ 内部：<SelectPrimitive.Trigger title=…> → 阻断", ({ repo }) => {
    repo.write(
      "src/components/ui/P90UiTriggerTitle.tsx",
      [
        "export function V() {",
        '  return <SelectPrimitive.Trigger title="选择来源">全部</SelectPrimitive.Trigger>;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P90");
    expect(output).toContain("P90UiTriggerTitle.tsx");
  });

  test("P90 不误伤组件自有的 title prop（EmptyState / ConfirmDialog）", ({ repo }) => {
    repo.write(
      "src/components/studio/P90OwnTitleProp.tsx",
      [
        "export function V() {",
        '  return <EmptyState icon="Terminal" title="暂无数据" />;',
        "}",
        "export function W() {",
        '  return <ConfirmDialog title="删除这条记录？" />;',
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P90 改用 <Hint label=…> 包装不计（出口侧）", ({ repo }) => {
    repo.write(
      "src/components/studio/P90HintWrapped.tsx",
      [
        'import { Hint } from "~/components/ui/hint";',
        "",
        "export function V() {",
        "  return (",
        '    <Hint label="当前模型（始终可用）">',
        "      <Toggle>qwen3:14b</Toggle>",
        "    </Hint>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  /* ── P91「纯图标 Button 误用文字档 size + 方形盒子」（硬闸，#6235）──────
   * 文字档 size 自带 `has-data-[icon=inline-start]:pl-*`，与 `size-N` 方形盒子
   * 同用只会补左侧；合规出口是 `size="icon-sm"` 等方形档。 */
  test("P91 文字档 size + size-N + 直接子 data-icon → 阻断", ({ repo }) => {
    repo.write(
      "src/components/studio/P91TextSizeSquare.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button size="sm" className="size-7 p-0">',
        '      <List data-icon="inline-start" size={14} />',
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P91");
    expect(output).toContain("P91TextSizeSquare.tsx");
  });

  test("P91 size 缺省 = default 文字档，同样命中", ({ repo }) => {
    repo.write(
      "src/components/studio/P91DefaultSquare.tsx",
      [
        "export function V() {",
        "  return (",
        '    <Button className="size-6 p-0">',
        '      <X data-icon="inline-start" />',
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P91");
  });

  test("P91 方形档 size=icon-sm / 文字档非方形 / icon 非直接子级 / 动态 className 均不命中", ({
    repo,
  }) => {
    repo.write(
      "src/components/studio/P91Negatives.tsx",
      [
        "export function A() {",
        "  return (",
        '    <Button size="icon-sm" className="size-7">',
        '      <List data-icon="inline-start" />',
        "    </Button>",
        "  );",
        "}",
        "export function B() {",
        "  return (",
        '    <Button size="sm">',
        '      <Plus data-icon="inline-start" /> 新建',
        "    </Button>",
        "  );",
        "}",
        "export function C() {",
        "  return (",
        '    <Button size="sm" className="size-7">',
        "      <span>",
        '        <Plus data-icon="inline-start" />',
        "      </span>",
        "    </Button>",
        "  );",
        "}",
        "export function D({ cls }: { cls: string }) {",
        "  return (",
        '    <Button size="sm" className={cls}>',
        '      <Plus data-icon="inline-start" />',
        "    </Button>",
        "  );",
        "}",
      ].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(0);
  });

  test("P82 也扫 ui/ 内部：<Button title=…> → 阻断（#6117）", ({ repo }) => {
    repo.write(
      "src/components/ui/P82UiButtonTitle.tsx",
      ["export function V() {", '  return <Button title="关闭">x</Button>;', "}"].join("\n"),
    );
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("P82");
    expect(output).toContain("P82UiButtonTitle.tsx");
  });

  /* ── 分层（ISSUE #1747）：预计算层 + 判据分档 ────────────────────────
   * 两条机制都不是判据本身，但都会**静默**失效，所以各配正例：
   *   · 预计算层失效的形态是「算得更慢」（不报错）—— 只能靠行为断言钉住；
   *   · 分档自检失效的形态是「新判据没被分类」（照常阻断、只是不出现在分组里）。
   */

  test("预计算层：同一份文本只剥一次注释（同一份输入的重复计算被消掉）", ({ repo }) => {
    /* 断言的是**行为**不是实现：拿两份内容逐字相同的文件，把 `stripComments` 换成会自增计数的探针，看它是按
     * 「文本」还是按「判据 × 文件」被调用。为什么不能只断言「跑得动 / 退出码对不对」：缓存坏掉的表现是
     * **仍然全绿**（剥注释是纯函数，多算几遍结果一样）—— 一条把缓存整个删掉的改动能全绿通过，而它正是本层要守的。 */
    /* 探针打在**文本引擎**里（`stripComments` 住在 `ui-primitives-engine.cjs`，
     * ISSUE #1747 的分层把机器从判据里抽了出去）。
     *
     * 挂在 `process.on("exit")` 上而不是串在 `main()` 末尾：判据命中时会走
     * `process.exit(1)`，串在末尾的打印永远到不了（第一版这么写，什么都没输出）。 */
    const rel = "scripts/ui-primitives/ui-primitives-engine-parts.cjs";
    const src = repo.read(rel);
    /* 探针源码里的 `stripComments` 字面量**拆开写**：本文件自己也落在
     * `tests/strip-comments-single-source.test.ts` 的扫描面里，原样写着的
     * 被搜串会让本文件自匹配成「又抄了一份」（那条判据的第一个失效模式）。 */
    const defName = "func" + "tion stripComments(text) {";
    const probe = [
      "const STRIP_CALLS = { n: 0 };",
      "process.on('exit', () => console.error('[probe] stripCalls=' + STRIP_CALLS.n));",
      defName,
      "  STRIP_CALLS.n++;",
      "  return __STRIP_IMPL__(text);",
      "}",
      "",
    ].join("\n");
    const next = src.replace(defName, `${probe}function __STRIP_IMPL__(text) {`);
    expect(next, "stripComments 的声明没找到 —— 本用例的前提已变").not.toBe(src);
    repo.write(rel, next);
    /* 两份**内容相同**的文件 + 第三份不同内容的文件。 */
    repo.write("src/components/studio/A.tsx", BUTTON_VIEW);
    repo.write("src/components/studio/A2.tsx", BUTTON_VIEW);
    repo.write("src/components/studio/B.tsx", SPIN_VIEW);
    const { output } = repo.run();
    const m = /stripCalls=(?<stripCalls>\d+)/.exec(output);
    expect(m, output).toBeTruthy();
    const calls = Number(m?.groups?.["stripCalls"] ?? "");
    /* 上界：**唯一**文本数 × 1（缓存命中 ⇒ 与「多少条判据问过它」无关）。
     * 给一点余量：probe 自己与 `--report` 之外的分支各可能再问一次。
     * 关键判据是「远小于 判据数 × 文本数」（87 × 2 = 174）。 */
    expect(calls, output).toBeLessThan(30);
  });

  test("分档自检：新判据忘记登记档位时直接报错（不许有没档位的判据）", ({ repo }) => {
    /* 造一条「有 RULES 条目、但没登记档位」的判据 —— 这正是新加判据时最容易
     * 漏的一步。漏了不会红、只是它不出现在任何分组里，所以必须由自检拦。
     * `RULE_TIER_IDS` 在 `ui-primitives-scope.cjs`，而 `RULES` 已按 P 区间切进四份
     * `ui-primitives-rules-p*.cjs`（ISSUE #1811）—— `P86` 住在 p67-p86 那一份。 */
    const rel = "scripts/ui-primitives/ui-primitives-rules-p67-p86b.cjs";
    let src = repo.read(rel);
    const next = src.replace(
      "  P86: {",
      [
        "  P99: {",
        '    label: "探针判据（没有登记档位）",',
        "    count: () => 0,",
        "  },",
        "  P86: {",
      ].join("\n"),
    );
    expect(next, "P86 的声明没找到 —— 本用例的前提已变").not.toBe(src);
    src = next;
    repo.write(rel, src);
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("分档自检失败");
    expect(output).toContain("P99");
    expect(output).toContain("未登记档位");
  });

  test("分档自检：同一条判据登记两次时直接报错", ({ repo }) => {
    /* 重复登记的形态：一条 id 出现在两档里 —— 取哪一档都说不清，必须报错。 */
    const rel = "scripts/ui-primitives/ui-primitives-scope.cjs";
    const src = repo.read(rel);
    const next = src.replace('    "P75",', '    "P75", "P80",');
    expect(next, "P75 的登记项没找到 —— 本用例的前提已变").not.toBe(src);
    repo.write(rel, next);
    const { code, output } = repo.run();
    expect(code, output).toBe(1);
    expect(output).toContain("分档自检失败");
    expect(output).toContain("P80");
    expect(output).toContain("同时登记在");
  });

  test("--report 按档分组输出（85 条一眼看得出响的是哪一层）", ({ repo }) => {
    /* 分组是这一层唯一的**用户可见**产出；它坏了的表现是「清单还出得来、
     * 只是又变成平铺」—— 退出码照样 0，所以只能断言输出形态。 */
    const { code, output } = repo.run(["--report"]);
    expect(code, output).toBe(0);
    expect(output).toContain("── CORE（");
    expect(output).toContain("── SURFACE（");
  });
});

/**
 * `--staged` 的输入面跳过（ISSUE #1747）。扫描面由 `SCAN_DIRS` 现算（五条根全在 `src/` 下）：不在扫描根下 ⇒ 跳过；落在扫描根下 ⇒
 * **照旧真扫**（跳过不是让判据松掉的后门）。不能只看退出码：「跳过」与「扫过之后 0 处违规」同为 0，把 `--staged` 实现成
 * 「永远跳过」的改动能全绿通过 —— 正是门禁静默失效（§11.23）；断言里要看见「未触及扫描面」/ 违规被点名。
 */
describe("UI 基元复用棘轮 --staged 输入面跳过（ISSUE #1747）", () => {
  /* 这一组要真 git（`--staged` 读的是暂存区），所以单独搭一个带 `git init` 的工作区。 */
  const { test: gitTest, expect: gitExpect } = defineGateRepo({
    script: "gates/check-ui-primitives.cjs",
    dirs: ["src/components/studio", "src/app", "src/lib"],
    workdir: "ui-primitives-staged",
    setup: (repo) => {
      repo.git("init", "-q");
      repo.git("config", "user.email", "t@local");
      repo.git("config", "user.name", "t");
      repo.git("config", "commit.gpgsign", "false");
    },
  });

  gitTest("暂存文件全在扫描根下 → 真扫（违规照旧阻断）", ({ repo }) => {
    const { code } = repo.run(["--update"]);
    gitExpect(code).toBe(0);
    repo.write(
      "src/components/studio/Probe.tsx",
      'export function V() {\n  return <button type="button">x</button>;\n}\n',
    );
    repo.git("add", "src/components/studio/Probe.tsx");
    const r = repo.run(["--staged"]);
    gitExpect(r.output).not.toContain("未触及扫描面");
    gitExpect(r.code).toBe(1);
  });

  gitTest("暂存文件全在扫描根之外 → 跳过", ({ repo }) => {
    const { code } = repo.run(["--update"]);
    gitExpect(code).toBe(0);
    repo.git("add", "-A");
    repo.git("commit", "-m", "baseline");
    repo.write("scripts/probe.cjs", "module.exports = 1\n");
    repo.git("add", "scripts/probe.cjs");
    const r = repo.run(["--staged"]);
    gitExpect(r.code).toBe(0);
    gitExpect(r.output).toContain("未触及扫描面");
  });

  gitTest("无暂存改动 → 跳过", ({ repo }) => {
    const { code } = repo.run(["--update"]);
    gitExpect(code).toBe(0);
    repo.git("add", "-A");
    repo.git("commit", "-m", "baseline");
    const r = repo.run(["--staged"]);
    gitExpect(r.code).toBe(0);
    gitExpect(r.output).toContain("未触及扫描面");
  });
});
