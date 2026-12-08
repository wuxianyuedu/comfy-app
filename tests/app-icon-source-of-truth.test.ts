// 侧栏品牌图的默认值 = 应用图标本体（任务栏 / 托盘 / 安装包上那一枚）。
//
// 这张 web 侧副本不能直接指向 `src-tauri/icons/icon.png`：那棵树不进 web 产物
// （页面的静态资源只认 `public/`），桌包里会变成坏图。所以留一份下采样副本，
// 判据钉住「那份副本还是不是应用图标」—— 手改、换错、下采样成别的图都会红。
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { DEFAULT_BRAND_LOGO } from "~/lib/appearance";

const ROOT = process.cwd();

type PngMeta = { colorType: number; height: number; width: number };

/** 只读 PNG 头里的 IHDR：宽 / 高 / 颜色类型（足够判「是不是同一张图的缩放」）。 */
function readPngMeta(rel: string): PngMeta {
  const buf = fs.readFileSync(path.join(ROOT, rel));
  const isPng = buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect(isPng, `${rel} 不是 PNG`).toBe(true);
  expect(buf.subarray(12, 16).toString("latin1"), `${rel} 首块不是 IHDR`).toBe("IHDR");
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    colorType: buf[25] ?? -1,
  };
}

describe("侧栏品牌图的默认值与应用图标同源", () => {
  it("DEFAULT_BRAND_LOGO 指向 public/ 下的应用图标副本", () => {
    expect(DEFAULT_BRAND_LOGO).toBe("/app-icon.png");
    expect(fs.existsSync(path.join(ROOT, "public/app-icon.png"))).toBe(true);
  });

  it("副本是正方形 PNG、边长是壳图标的整数分之一（同一张图的等比缩放）", () => {
    const web = readPngMeta("public/app-icon.png");
    const shell = readPngMeta("src-tauri/icons/icon.png");
    expect(web.width).toBe(web.height);
    expect(web.width).toBeGreaterThanOrEqual(64);
    /* 非等比缩放会给出两个不同的长宽比，图在侧栏上被拉扁；整数倍则是纯粹的
       下采样（同一构图）。 */
    expect(web.width * shell.height).toBe(web.height * shell.width);
    expect(shell.width % web.width).toBe(0);
    /* 透明通道要在：应用图标四角是圆角，压平会变成白角 / 黑角。 */
    expect(web.colorType).toBe(6);
  });
});
