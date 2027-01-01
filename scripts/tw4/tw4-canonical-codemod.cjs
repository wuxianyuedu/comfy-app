/**
 * Tailwind v4 canonical class codemod(幂等,保留备用):
 *   1. 透明度括号写法 /-[0.06] → /6(v4 任意百分比直接写,小数如 /1.5 同理)
 *   2. bg-gradient-to-X → bg-linear-to-X(v4 改名)
 *   3. -[var(--x)] → -(--x)(v4 CSS 变量简写)
 *   4. 负值前缀 -top-[20%] → top-[-20%](负号移入括号)
 *   5. z-[99] → z-99(纯整数任意值,z 用裸数字形式)
 *   6. break-words → wrap-break-word(v4 更名)
 * 用法:node scripts/tw4/tw4-canonical-codemod.cjs <file...>
 * 只改字符串字面量里的类名模式,不解析 AST——模式足够特异,误伤风险低。
 */
const fs = require("node:fs");
const { scriptArgs } = require("../lib/cli.mjs");

for (const file of scriptArgs()) {
  const before = fs.readFileSync(file, "utf8");
  let count = 0;
  const after = before
    .replaceAll(/\/\[0\.(?<digits>\d+)\]/g, (_, digits) => {
      count++;
      return `/${String(Number.parseFloat(`0.${digits}`) * 100)}`;
    })
    .replaceAll(/bg-gradient-to-(?<dir>[a-z]+)/g, (_, dir) => {
      count++;
      return `bg-linear-to-${dir}`;
    })
    .replaceAll(/-\[var\(--(?<varName>[a-zA-Z0-9-]+)\)\]/g, (_, v) => {
      count++;
      return `-(--${v})`;
    })
    .replaceAll(
      /(?<pre>^|[\s"'`])(?<util>-[a-z][a-z0-9]*)-\[(?<value>[0-9][^\]]*)\]/g,
      (_m, pre, util, value) => {
        count++;
        return `${pre}${util.slice(1)}-[-${value}]`;
      },
    )
    .replaceAll(/\bz-\[(?<z>\d+)\]/g, (_, n) => {
      count++;
      return `z-${n}`;
    })
    .replaceAll(/\bbreak-words\b/g, () => {
      count++;
      return "wrap-break-word";
    });
  if (count) {
    fs.writeFileSync(file, after);
    console.log(count, file);
  }
}
