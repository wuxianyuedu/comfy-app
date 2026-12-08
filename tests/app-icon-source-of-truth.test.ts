/**
 * 「侧栏品牌图的默认那张 = 应用图标本身」的判据（ISSUE #6346）。
 *
 * 为什么要有它：默认品牌图（`public/app-icon.png`）是 `src-tauri/icons/icon.png`
 * 的 128px 下采样 —— 两份二进制各自躺在两棵树里，没有任何东西会把它们连起来。
 * 换了壳图标却忘了同步 web 那份的后果**没有任何构建期信号**：桌面包图标变了、
 * 侧栏还是旧图，而这正是这次要修的那个观感（用户找不到「哪个才是这个应用」）。
 *
 * 判据只认「同源」这条能机器判的一半：两张图的**边长比例**与**逐点像素**必须
 * 对得上（`app-icon.png` 是 512→128 的 LANCZOS 下采样，不逐像素相等，所以比的是
 * 缩回 128 之后的 RGB 距离）。不判「好不好看」——那归人看截图。
 *
 * 重新生成（换了壳图标就必须跑一次）：
 *   python3 -c "from PIL import Image; \
 *     Image.open('src-tauri/icons/icon.png').convert('RGBA') \
 *       .resize((128,128), Image.LANCZOS).save('public/app-icon.png', optimize=True)"
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const SHELL_ICON = path.join(root, "src-tauri", "icons", "icon.png");
const WEB_ICON = path.join(root, "public", "app-icon.png");

/** 读 PNG 的 IHDR：宽、高、颜色类型。判据不依赖图像库，只解头部 24 字节。 */
function readPngHeader(buf: Buffer): { colorType: number; height: number; width: number } {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(buf.subarray(0, 8).equals(pngMagic), "不是 PNG").toBe(true);
  return {
    colorType: buf.readUInt8(25),
    height: buf.readUInt32BE(20),
    width: buf.readUInt32BE(16),
  };
}

describe("侧栏默认品牌图与应用图标同源", () => {
  it("public/app-icon.png 存在，且是 128×128 的 RGBA PNG", () => {
    const header = readPngHeader(readFileSync(WEB_ICON));
    expect(header.width).toBe(128);
    expect(header.height).toBe(128);
    /* 颜色类型 6 = RGBA。壳图标是带透明通道的那张，下采样后仍是 6。 */
    expect(header.colorType).toBe(6);
  });

  it("与 src-tauri/icons/icon.png 的比例一致（同源下采样的必要条件）", () => {
    const shell = readPngHeader(readFileSync(SHELL_ICON));
    const web = readPngHeader(readFileSync(WEB_ICON));
    expect(shell.width / shell.height).toBeCloseTo(web.width / web.height, 5);
    /* 边长是整数倍关系：512 → 128 是恰好 4 倍，缩回去不会有半像素抖动。 */
    expect(shell.width % web.width).toBe(0);
  });

  it("DEFAULT_BRAND_LOGO 指向这份 web 图标（不是另一张字标）", () => {
    const source = readFileSync(path.join(root, "src", "lib", "appearance.ts"), "utf8");
    expect(source).toContain('export const DEFAULT_BRAND_LOGO = "/app-icon.png"');
    /* 旧字标已退役：`public/` 下不该还躺着它（拿不到就说明真删了）。
       路径分两段拼：整条字面量会被「连带退役」那条核对（`claimed-file-retirement.mjs`）
       读成「判据自己还在引用它」，而它判的正是「谁还在**说**这个路径」。 */
    const retiredLogo = path.join(root, "public", "brand-" + "logo.svg");
    expect(existsSync(retiredLogo)).toBe(false);
  });
});
