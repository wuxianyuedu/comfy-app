import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** 铺一份最小可用的 playwright-core 包根元数据，供产物检查夹具使用。 */
export function writePlaywrightBrowsersJson(dir: string): void {
  const file = join(dir, "node_modules", "playwright-core", "browsers.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "[]");
}
