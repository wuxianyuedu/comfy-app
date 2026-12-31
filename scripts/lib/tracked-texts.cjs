const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const repoContext = require("./repo-context.cjs");

const ALL_EXCLUDES = [/^pnpm-lock\.yaml$/];

/**
 * 全仓被跟踪文本。二进制按「前 8000 字节里有没有 NUL」判 —— 与 `git grep -I` 同一条口径，
 * 而源码里的 NUL 本身就被 R12 禁止（§12.11）。
 *
 * @param {string} root
 * @returns {{texts: Array<{file: string, text: string}>, unreadable: string[]}}
 */
function readTrackedTexts(root) {
  const list =
    repoContext.getTrackedFiles(root) ??
    execFileSync("git", ["ls-files", "-z"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\0")
      .filter((s) => s !== "");
  /** @type {Array<{file: string, text: string}>} */
  const texts = [];
  /** @type {string[]} */
  const unreadable = [];
  for (const f of list) {
    if (ALL_EXCLUDES.some((re) => re.test(f))) {
      continue;
    }
    try {
      const buf = fs.readFileSync(path.join(root, f));
      if (buf.subarray(0, 8000).includes(0)) {
        continue;
      }
      texts.push({ file: f, text: buf.toString("utf8") });
    } catch {
      // 读不到不等于「干净」：单独点名，让结论的分母是真的分母。
      unreadable.push(f);
    }
  }
  return { texts, unreadable };
}

module.exports = { readTrackedTexts };
