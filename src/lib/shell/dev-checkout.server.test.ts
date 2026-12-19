/**
 * 「这份检出是不是开发检出」的判据。
 *
 * 判据只有一条：检出里有没有启动编排器 `scripts/dev-launcher.mjs`。它在 = 源码在手，
 * 「保存为项目默认」才有可写的目标文件；正式包（standalone 分发载荷）里没有编排器，
 * 这一格必为 false。
 *
 * 这里真读临时目录（不 mock fs）：这一层的全部价值就是「文件在不在」，桩掉 fs
 * 之后判据就测不出任何东西。`root` 参数就是为它留的。
 */
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isDevCheckout } from "./dev-checkout.server";

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "dev-checkout-"));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe("isDevCheckout", () => {
  it("检出里有 scripts/dev-launcher.mjs ⇒ 开发检出（可写项目默认）", async () => {
    await fs.mkdir(path.join(root, "scripts"), { recursive: true });
    await fs.writeFile(path.join(root, "scripts", "dev-launcher.mjs"), "// launcher\n");

    expect(isDevCheckout(root)).toBe(true);
  });

  it("没有启动编排器 ⇒ 不是开发检出（正式包/缺源码的载荷）", () => {
    expect(isDevCheckout(root)).toBe(false);
  });

  it("只有 scripts 目录但没有 dev-launcher.mjs ⇒ 仍不是开发检出", async () => {
    await fs.mkdir(path.join(root, "scripts"), { recursive: true });
    await fs.writeFile(path.join(root, "scripts", "other.mjs"), "// not launcher\n");

    expect(isDevCheckout(root)).toBe(false);
  });
});
