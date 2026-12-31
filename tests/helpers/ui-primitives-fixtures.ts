/**
 * 提交门槛自检：把 scripts/gates/check-ui-primitives.cjs 当黑盒跑在临时工作区上，验证「视图层自实现 UI 基元」棘轮（规范 §16.2.3，
 * ISSUE ＃672）真会阻断提交。用子进程跑是因为门禁由 pre-commit 以 `node scripts/xxx.cjs` 调用、内部以 `__dirname/..` 定位扫描根。
 * 夹具**纯样例**路径一律写 `fixture-*`（ISSUE ＃2830）：写真路径会被「按路径引用」档算成那些业务文件的消费方；豁免表里的必须真实。
 */
import { defineGateRepo, type GateRepo } from "./gate-repo";

export { defineGateRepo, describe } from "./gate-repo";

export const { test, expect } = defineGateRepo({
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
export function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 基线里 `rules` 段的形状：`规则号 → 该规则的说明文字`。
 *
 * 逐值校验过才收窄 —— 断言外来 JSON 一次等于把「读到的形状」与「假定的形状」
 * 混成一句话，而这一段的判据恰恰是「某条规则还在不在基线里」：形状不对却照样
 * 读，读出来的「不在」是假的。
 */
export function isRuleLabelTable(v: unknown): v is Record<string, string> {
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
export function isUiPrimitivesBaseline(v: unknown): v is {
  rules: Record<string, string>;
  total: number;
} {
  if (!isPlainRecord(v)) {
    return false;
  }
  return isRuleLabelTable(v["rules"]) && typeof v["total"] === "number";
}

/** 解析一段基线文本并收窄成「规则说明表 + 计数」。 */
export function parseBaseline(text: string): { rules: Record<string, string>; total: number } {
  const parsed: unknown = JSON.parse(text);
  if (!isUiPrimitivesBaseline(parsed)) {
    throw new Error("ui-primitives 基线的形状不对");
  }
  return parsed;
}

/** 读基线文件并收窄成「规则说明表 + 计数」。 */
export function readBaseline(repo: GateRepo): { rules: Record<string, string>; total: number } {
  return parseBaseline(repo.read("scripts/gates/.ui-primitives-baseline.json"));
}

/** 基线是首次 `--update` 写出的（门禁自身的常规用法）。 */
export function seedBaseline(repo: GateRepo): void {
  const { code, output } = repo.run(["--update"]);
  expect(code, output).toBe(0);
}

/** 读脚本里 `HARD_GATE_RULES` 的声明段（下面那条用例用它算条数，不写字面量）。 */
export const DECL_RE = /const HARD_GATE_RULES = new Set\(\[(?<rules>[\s\S]*?)\]\);/;

/**
 * 把临时工作区里那份脚本改成「这几条仍走棘轮」的形态 —— 只把 rule id 从 `HARD_GATE_RULES` 摘掉，判据一字不动。
 * 为什么要造：现网各条**全部**是硬闸，而「冻结存量 → 只许降 → --strict 收紧 → --update 拒绝放宽」这套棘轮语义
 * 是给**新引入的判据**起步用的；不给它造执行者，这条路就没有任何测试覆盖，下次真加新判据时它是坏的也没人知道。
 */
export function demoteToRatchet(repo: GateRepo, ...ids: Array<string>): void {
  /* `HARD_GATE_RULES` 随声明层搬到了 `ui-primitives-rules.cjs`（ISSUE ＃1811 拆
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

export const BUTTON_VIEW =
  'export function V() {\n  return <button type="button">ok</button>;\n}\n';
export const PORTAL_VIEW =
  'import { createPortal } from "react-dom";\nexport const P = () => createPortal(null, document.body);\n';
export const SPIN_VIEW = 'export function S() {\n  return <span className="animate-spin" />;\n}\n';
export const SCROLLBAR_VIEW =
  'export function C() {\n  return <div className="[&::-webkit-scrollbar-thumb]:bg-red-500!" />;\n}\n';
export const CLIPBOARD_VIEW =
  'export function K() {\n  const onCopy = () => void navigator.clipboard.writeText("a");\n  return <span onClick={onCopy}>copy</span>;\n}\n';
export const DOWNLOAD_VIEW =
  'export function D() {\n  const save = () => URL.createObjectURL(new Blob(["x"]));\n  return <span onClick={save}>save</span>;\n}\n';
export const FILE_INPUT_VIEW =
  'export function F() {\n  const ref = useRef<HTMLInputElement>(null);\n  return <input ref={ref} type="file" className="hidden" />;\n}\n';
export const DASH_FALLBACK_VIEW =
  'export function E({ v }: { v?: string }) {\n  return <span>{v ?? "—"}</span>;\n}\n';
/* 自绘折叠开关：原生 `<details>`（P10 形态 ①）。 */
export const DETAILS_VIEW =
  "export function T() {\n  return (\n    <details>\n      <summary>展开</summary>\n      <pre>x</pre>\n    </details>\n  );\n}\n";
/* 自绘折叠开关：`role="button"` + `▸/▾`（P10 形态 ②）。 */
export const ROLE_BUTTON_TOGGLE_VIEW =
  'export function T() {\n  return (\n    <div role="button" tabIndex={0} onClick={onToggle}>\n      <span>{open ? "▾" : "▸"}</span>\n      <span>标题</span>\n    </div>\n  );\n}\n';
/* 只有装饰性的 `▾`、没有 `role="button"`（**不是**折叠，也不手搓浮层）。 */
export const CARET_ONLY_VIEW =
  'export function C() {\n  return (\n    <MenuTrigger>\n      <span>{label}</span>\n      <span className={open ? "rotate-180" : ""}>▾</span>\n    </MenuTrigger>\n  );\n}\n';
/* 自绘「可滚动的浮层选项列表」：既建 PopoverTrigger 又画 `▾`（P11）。 */
export const CHIP_POPOVER_VIEW =
  'export function C({ value }: { value: string }) {\n  return (\n    <Popover open={open} onOpenChange={setOpen}>\n      <PopoverTrigger>\n        <span>{label}</span>\n        <span>▾</span>\n      </PopoverTrigger>\n      <PopoverContent className="max-h-72 overflow-y-auto">\n        <Button role="option" aria-selected={value === "a"}>A</Button>\n      </PopoverContent>\n    </Popover>\n  );\n}\n';
/* 自写轮询：视图里直接 setInterval（P12）。 */
export const SET_INTERVAL_VIEW =
  "export function P() {\n  useEffect(() => {\n    const t = setInterval(() => void poll(), 4000);\n    return () => clearInterval(t);\n  }, []);\n  return null;\n}\n";
/* 自写搜索归一化：视图里自己写 trim + 折小写（P13 形态 ①）。 */
export const SEARCH_NEEDLE_VIEW =
  "export function S({ keyword }: { keyword: string }) {\n  const needle = keyword.trim().toLowerCase();\n  return <List rows={rows.filter((r) => matches(r, needle))} />;\n}\n";
/* 自写搜索归一化：只 `trim()` 不折小写 —— **P13 必须也能看见这一种**
 *（`AttributeMultiSelect` 的原始缺陷就是它，而它不含 `.trim().toLowerCase()`）。 */
export const SEARCH_TRIM_ONLY_VIEW =
  "export function S({ kw }: { kw: string }) {\n  const needle = kw.trim();\n  return <List rows={rows.filter((r) => r.name.includes(needle))} />;\n}\n";
/* 自己维护一份展开集合（P14）。 */
export const EXPANSION_MAP_VIEW =
  "export function T({ parent }: { parent: string }) {\n  const [open, setOpen] = useState<Record<string, boolean>>({});\n  return (\n    <Row\n      open={!!open[parent]}\n      onToggle={() => setOpen((prev) => ({ ...prev, [parent]: !prev[parent] }))}\n    />\n  );\n}\n";
/* 自己维护面板加宽档（P15）。 */
export const WIDE_PANEL_VIEW =
  'export function W() {\n  const [wide, setWide] = useState(false);\n  return (\n    <DialogContent popupClassName={wide ? PANEL_WIDTH.wide : PANEL_WIDTH.base}>\n      <Button onClick={() => setWide((w) => !w)}>{wide ? "收缩" : "加宽"}</Button>\n    </DialogContent>\n  );\n}\n';
/* 自绘进度条填充：track + 内层 `width: X%`（P16）。 */
export const PROGRESS_FILL_VIEW =
  'export function P({ pct }: { pct: number }) {\n  return (\n    <div className="bg-subtle h-1.5 w-full overflow-hidden rounded-full">\n      <div className="bg-primary h-full" style={{ width: `${pct}%` }} />\n    </div>\n  );\n}\n';
/* 自写键值行：muted 色标签叶子 + `displayValue(...)` 值（P17）。 */
export const KEY_VALUE_ROW_VIEW =
  'export function Kv({ row }: { row: { label: string; v: unknown } }) {\n  return (\n    <div className="flex items-center justify-between">\n      <span className="text-ink-muted">{row.label}</span>\n      <span className="text-ink-bright font-mono">{displayValue(row.v)}</span>\n    </div>\n  );\n}\n';
/* 自写键值行：muted 色标签叶子 + `JSON.stringify(...)` 值（P17 形态 ②）。 */
export const KEY_VALUE_JSON_VIEW =
  'export function Kv({ row }: { row: { label: string; v: unknown } }) {\n  return (\n    <div>\n      <span className="text-muted-foreground">{row.label}</span>\n      <span>{JSON.stringify(row.v)}</span>\n    </div>\n  );\n}\n';
/* 裸写 <img>：视图直接渲染媒体标签，而不是走 MediaThumbnail（P18）。 */
export const RAW_IMG_VIEW =
  'export function A({ src }: { src: string }) {\n  return <img src={src} alt="" className="h-10 w-10 object-cover" />;\n}\n';
/* 裸写 <video> 同样算「自己实现一份媒体渲染」（P18）。 */
export const RAW_VIDEO_VIEW =
  'export function V({ src }: { src: string }) {\n  return <video src={src} controls className="h-10 w-10" />;\n}\n';
/* 带自己的 onError 兜底也算自实现 —— 这正是这条账里「更完整」的那一半，
 * 但它仍然是第四份写法（P18）。 */
export const RAW_IMG_WITH_ON_ERROR_VIEW =
  'export function A({ src }: { src: string }) {\n  const [failed, setFailed] = useState(false);\n  if (failed) return <p>图片不可用</p>;\n  return <img src={src} alt="" onError={() => setFailed(true)} />;\n}\n';
/* 手写跨组件拖拽源：自定义 MIME 的字面量（P19）。 */
export const HAND_WRITTEN_DRAG_VIEW =
  'export function D({ item }: { item: MediaItem }) {\n  return (\n    <div\n      draggable\n      onDragStart={(event) => {\n        event.dataTransfer.setData(\n          "application/x-comfyapp-media",\n          JSON.stringify({ url: item.url, displayName: item.name, mediaType: item.kind }),\n        );\n        event.dataTransfer.effectAllowed = "copy";\n      }}\n    >\n      {item.name}\n    </div>\n  );\n}\n';
/* 组件内拖拽（React Flow 节点 / 表单行）不带这个 MIME —— P19 必须放行。 */
export const INNER_DRAG_VIEW =
  "export function D({ onMove }: { onMove: () => void }) {\n  return (\n    <div draggable onDragStart={() => onMove()} onDragEnd={onMove}>\n      handle\n    </div>\n  );\n}\n";
/* 自己往 window 上挂 keydown（P20）。 */
export const HAND_WRITTEN_HOTKEY_VIEW =
  'export function H({ onOpen }: { onOpen: () => void }) {\n  useEffect(() => {\n    const handler = (e: KeyboardEvent) => {\n      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "l") {\n        e.preventDefault();\n        onOpen();\n      }\n    };\n    window.addEventListener("keydown", handler);\n    return () => window.removeEventListener("keydown", handler);\n  }, [onOpen]);\n  return null;\n}\n';

/* 自绘模态浮层：**不含任何 `createPortal`** —— 这正是 P2 数不到的那一侧
 *（P2 问「有没有用某 API」，P9 问「有没有自己拼一份浮层外壳」）。 */
export const MODAL_OVERLAY_VIEW =
  'export function M({ onClose }: { onClose: () => void }) {\n  return (\n    <div\n      className={overlayClass("modal", `${zClass("modal")} bg-black/60`)\n      onClick={onClose}\n    >\n      <div className="rounded-2xl bg-panel" onClick={(e) => e.stopPropagation()} />\n    </div>\n  );\n}\n';
