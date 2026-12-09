// 把本机攒下的 object_info 快照（data/object-info-cache.json）合并进**编译期
// 基线**（src/lib/comfyui/object-info-baseline.json，入库跟代码走）—— 让每个
// 新装的用户开箱即得 COMBO 候选，不必等 ComfyUI 在线重拉（与
// size-preset-defaults.json 同一分工口径）。
//
// 用法：node tools/scripts/object-info-baseline-sync.mjs [--dry]
// 合并规则：同一类两侧都有时 `at`（最近在线确认时间）大者胜。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const REPO_ROOT = process.cwd();
const LOCAL = path.join(REPO_ROOT, "data", "object-info-cache.json");
const BASELINE = path.join(REPO_ROOT, "src/lib/comfyui/object-info-baseline.json");
const dry = process.argv.includes("--dry");

/** @typedef {{at?: number, def?: unknown}} CachedEntry */
/** @typedef {{classes?: Record<string, CachedEntry>}} CacheFile */

/** @param {string} file @returns {Promise<CacheFile>} */
const read = async (file) => {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return { classes: {} };
  }
};

const local = await read(LOCAL);
const baseline = await read(BASELINE);
const merged = { ...baseline.classes };
let added = 0;
let updated = 0;
for (const [name, entry] of Object.entries(local.classes ?? {})) {
  const prev = merged[name];
  if (!prev || (entry.at ?? 0) >= (prev.at ?? 0)) {
    if (prev) {
      updated += 1;
    } else {
      added += 1;
    }
    merged[name] = entry;
  }
}

const kept = Object.keys(merged).length;
console.log(
  `本机 ${Object.keys(local.classes ?? {}).length} 类 · 基线 ${Object.keys(baseline.classes ?? {}).length} 类 → 合并 ${kept} 类（新增 ${added}、更新 ${updated}）`,
);
if (dry) {
  console.log("--dry：未写文件");
  process.exit(0);
}
await mkdir(path.dirname(BASELINE), { recursive: true });
await writeFile(BASELINE, `${JSON.stringify({ classes: merged }, null, 2)}\n`, "utf8");
console.log(`已写入 ${path.relative(REPO_ROOT, BASELINE)}（提交进仓库即可让全员开箱即得）`);
