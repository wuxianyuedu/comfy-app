/**
 * lock-diff.mjs — pnpm-lock.yaml 差异定位（「依赖哪里不一致」的可读答案）
 *
 * 解决 ISSUE #550：run-local.ps1 / quality-gate.ps1 只比对两个 lockfile 的
 * SHA256，只能回答「不一致」，回答不了「哪里不一致」。本模块解析两份 pnpm
 * lockfile（v9 YAML，只取顶层段落，不做通用 YAML 解析），按段落给出可读差异：
 *
 *   [1] 顶层配置   settings / overrides 等
 *   [2] 直接依赖   各 importer 的 dependencies（specifier 与解析版本）
 *   [3] 解析结果   packages / snapshots 的条目增删
 *
 * 只依赖 Node 内置能力（无 yaml 依赖，standalone 产物里也不带第三方解析器）。
 * 命令行入口（tools/start/run-local.ps1 与 scripts/gates/quality-gate.ps1 都经它输出）：
 *
 * 用法示例：node scripts/lockfile/lock-diff.mjs --installed <路径> --root <路径>
 */

/**
 * @typedef {Object} DepEntry 解析后的依赖项
 * @property {string} specifier package.json 里的声明（如 `^16.3.2`）
 * @property {string} version 实际解析到的版本（含 peer 依赖尾巴）
 */

/**
 * @typedef {Object} LockSection 一个顶层段落
 * @property {Map<string, string[]>} keys 一级键 → 该键下的原始行（扁平段为空表）
 * @property {string[]} raw 整段原始行（扁平段直接读这里）
 */

/**
 * @typedef {Object} ParsedLockfile 规范化后的 lockfile
 * @property {Map<string, LockSection>} sections 段落名 → 段落
 * @property {Map<string, Map<string, Map<string, DepEntry>>>} importer importer → 依赖组 → 依赖表
 * @property {string[]} duplicates 出现多次的段落名
 * @property {string} lockfileVersion
 */

/**
 * @typedef {Object} FieldChange 扁平表里的一项变更
 * @property {string} key
 * @property {string} [value] 新增/删除项的值
 * @property {string} [from] 变更前的值
 * @property {string} [to] 变更后的值
 */

/**
 * @typedef {Object} DepChange 依赖表里的一项变更
 * @property {string} name
 * @property {DepEntry|undefined} [value] 新增/删除项
 * @property {string} [specifier] 当前的 specifier
 * @property {string} [fromSpecifier] 变更前的 specifier
 * @property {string} [from] 变更前的解析版本
 * @property {string} [to] 变更后的解析版本
 */

/**
 * @typedef {Object} FlatDiff 扁平表差异
 * @property {FieldChange[]} added
 * @property {FieldChange[]} removed
 * @property {FieldChange[]} changed
 */

/**
 * @typedef {Object} GroupDiff 一组依赖表的差异
 * @property {DepChange[]} added
 * @property {DepChange[]} removed
 * @property {DepChange[]} changed
 */

/**
 * @typedef {Object} EntryDiff 条目级（packages/snapshots）差异：只有键的增删
 * @property {string[]} added
 * @property {string[]} removed
 */

/**
 * @typedef {Object} LockDiff diffLockfiles 的返回值
 * @property {string} lockfileVersion 版本串有变化时形如 `9.0 -> 9.1`，否则空串
 * @property {{old: string[], new: string[]}} duplicates 两份文件里各自的重复段落
 * @property {FlatDiff} settings
 * @property {FlatDiff} overrides
 * @property {Record<string, Record<string, GroupDiff>>} importers importer → 依赖组 → 差异
 * @property {EntryDiff} packages
 * @property {EntryDiff} snapshots
 */

/**
 * 去掉 lockfile 头部的「pnpm 自举（bundled CLI）」段。
 *
 * 仓库里的 `pnpm-lock.yaml` 头部可能带一段描述 pnpm 自身的 `importers/packages/snapshots`
 * 内容，末尾用一行 `---` 与真正的依赖内容分隔（本仓库实测有）。它**不是依赖差异**，
 * 但形态与正文完全一样：不过滤的话，任何一个只有正文的 lockfile（例如
 * `node_modules\.pnpm\lock.yaml`）与它比对都会得出「packages 新增 15 项、snapshots
 * 删除 1248 项」——哈希明明相等（门禁判定「一致」），差异报告却说天翻地覆。
 *
 * 判据是**最后一行** `---`：只认文档末尾之前的那一条分隔线，正文里出现同名行
 * 不受影响。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripBundledSection(text) {
  const marker = "\n---\n";
  const i = text.lastIndexOf(marker);
  return i === -1 ? text : text.slice(i + marker.length);
}

/** 顶层段落标记：只有行首、无缩进的 `key:` 才算段落起点。 */
const SECTION_RE = /^(?<section>[A-Za-z][A-Za-z0-9_-]*):\s*$/;

/**
 * 把 lockfile 文本切成顶层段落 → 行数组。
 * 重复段落（同一文件里出现两次）会追加合并，调用方据 duplicates 自行提示。
 *
 * @param {string} text
 * @returns {{ sections: Map<string, string[]>, duplicates: string[] }}
 */
export function splitTopSections(text) {
  const sections = new Map();
  /** @type {string[]} */
  const duplicates = [];
  /** @type {string[] | null} */
  let current = null;
  for (const line of stripBundledSection(text).split(/\r?\n/)) {
    const m = SECTION_RE.exec(line);
    if (m) {
      const name = m.groups?.["section"] ?? "";
      if (sections.has(name)) {
        if (!duplicates.includes(name)) {
          duplicates.push(name);
        }
        current = sections.get(name); // 合并到既有段落，避免后写的覆盖先写的
        continue;
      }
      current = [];
      sections.set(name, current);
      continue;
    }
    if (current) {
      current.push(line);
    }
  }
  return { sections, duplicates };
}

/**
 * 同一个包在两份 lockfile 里的版本 / specifier 差异：有变化给一行 `DepChange`，
 * 一字未变给 null（不把「没变」算进 changed）。
 *
 * @param {string} pkg
 * @param {any} old 基线那份条目（`{ version, specifier, ... }`）
 * @param {any} next 当前那份条目
 * @returns {{ name: string, specifier: string, from: string, to: string, fromSpecifier: string } | null}
 */
function changedRow(pkg, old, next) {
  if (old.version === next.version && old.specifier === next.specifier) {
    return null;
  }
  return {
    name: pkg,
    specifier: next.specifier,
    from: old.version,
    to: next.version,
    fromSpecifier: old.specifier,
  };
}

/** 缩进（空格数）；制表符按 2 空格折算，避免脏文件把层级算错。
 *
 * @param {string} line
 * @returns {number}
 */
function indentOf(line) {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") {
      n += 1;
    } else if (ch === "\t") {
      n += 2;
    } else {
      break;
    }
  }
  return n;
}

/** 去掉成对引号。
 *
 * @param {string} s
 * @returns {string}
 */
function unquote(s) {
  const t = s.trim();
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) {
    return t.slice(1, -1);
  }
  return t;
}

/** 段落体的一级键（YAML 键，可被引号包裹，如 `'@pnpm/exe.win32-x64@12.4.1'`）。 */
const KEY_RE = /^(?<quote>["']?)(?<key>[^:'"]*\S)\k<quote>:\s*(?:.*)$/;

/**
 * 段落缓冲区 → 一级键 → 行数组。
 * 段落体形如：
 *   settings:
 *
 *     autoInstallPeers: true
 *   或
 *   packages:
 *
 * 形如：'@adobe/css-tools@4.5.0':
 *       resolution: ...
 *   一级键 = 段落内缩进最小的键行。不依赖固定缩进宽度（pnpm 的缩进随层级变化）。
 *
 * @param {string[]} lines
 * @returns {Map<string, string[]>}
 */
export function splitTopKeys(lines) {
  /** @type {Map<string, string[]>} */
  const entries = new Map();
  let minIndent = Infinity;
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) {
      continue;
    }
    const m = KEY_RE.exec(line.trim());
    if (!m) {
      continue;
    }
    minIndent = Math.min(minIndent, indentOf(line));
  }
  if (minIndent === Infinity) {
    return entries;
  }
  /** @type {string | null} */
  let cur = null;
  for (const line of lines) {
    if (!line.trim()) {
      const bucket = cur ? entries.get(cur) : undefined;
      if (bucket) {
        bucket.push(line);
      }
      continue;
    }
    const ind = indentOf(line);
    if (ind === minIndent) {
      const m = KEY_RE.exec(line.trim());
      const name = unquote(m ? (m.groups?.["key"] ?? "") : line.trim());
      if (!entries.has(name)) {
        entries.set(name, []);
      }
      cur = name;
      continue;
    }
    const bucket = cur ? entries.get(cur) : undefined;
    if (bucket) {
      bucket.push(line);
    }
  }
  return entries;
}

/**
 * 段落原文行 → 键值表（去引号、trim）。用于 settings / overrides 这类扁平表：
 * 它们的「键: 值」与段落同缩进、没有子行，splitTopKeys 拿到的是空数组，
 * 必须直接读原文行。`val` 为空的行是块头（如 `importers:` 下的 `.:`），跳过。
 *
 * @param {string[]} lines
 * @returns {Map<string, string>}
 */
export function flatEntries(lines) {
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const line of lines) {
    const m = /^\s*(?<key>[^\s:#][^:]*):\s*(?<value>.*?)\s*$/.exec(line);
    if (!m) {
      continue;
    }
    const rawKey = m.groups?.["key"] ?? "";
    const rawVal = m.groups?.["value"] ?? "";
    const key = unquote(rawKey.trim());
    if (!rawVal) {
      continue;
    } // 「键:」后面跟子块（如 importers 的 .:），不是扁平表
    out.set(key, unquote(rawVal));
  }
  return out;
}

/** importers 段的某个 importer（如 `.`）→ { dependencies, devDependencies, ... } → 行数组
 *
 * @param {string[]} lines
 * @returns {Map<string, string[]>}
 */
export function importerGroups(lines) {
  return splitTopKeys(lines);
}

/** 依赖表行数组 → Map<包名, { specifier, version }>
 *
 * @param {string[]} lines
 * @returns {Map<string, DepEntry>}
 */
export function parseDependencyTable(lines) {
  /** @type {Map<string, DepEntry>} */
  const out = new Map();
  // 包名行是表内缩进最小的一行（pnpm 的缩进宽度随层级变化，不能写死 4/6 空格）
  let nameIndent = Infinity;
  for (const line of lines) {
    const body = line.trim();
    if (!body || !body.endsWith(":")) {
      continue;
    }
    nameIndent = Math.min(nameIndent, indentOf(line));
  }
  /** @type {string | null} */
  let name = null;
  for (const line of lines) {
    const ind = indentOf(line);
    const body = line.trim();
    if (!body) {
      continue;
    }
    if (ind === nameIndent) {
      if (body.endsWith(":")) {
        name = unquote(body.slice(0, -1));
        out.set(name, { specifier: "", version: "" });
      } else {
        // `name: version`（pnpm 简写形态，snapshots 里常见；dependencies 段一般是块形式）
        const idx = body.indexOf(":");
        out.set(unquote(body.slice(0, idx)), {
          specifier: "",
          version: unquote(body.slice(idx + 1)),
        });
        name = null;
      }
      continue;
    }
    if (!name) {
      continue;
    }
    const m = /^(?<field>specifier|version):\s*(?<value>.*)$/.exec(body);
    const entry = out.get(name);
    if (!m || !entry) {
      continue;
    }
    const field = m.groups?.["field"] ?? "";
    const value = m.groups?.["value"] ?? "";
    /* 正则那两个分支就是键名的全部取值，这里显式收窄 —— 原来那句
     * `out.get(name)[m[1]] = …` 是拿一个 `string` 去索引 `{specifier, version}`，
     * 类型面收进来之后它报的正是「这一格本来就是错的」那一类（行为逐字不变）。 */
    if (field === "specifier") {
      entry.specifier = unquote(value);
    } else {
      entry.version = unquote(value);
    }
  }
  return out;
}

const LOCK_PREFIX = "lockfileVersion";

/**
 * 解析一份 lockfile → 规范化结构。
 * 返回 { importer: Map, sections: Map<段落名, Map<键, 原文行数组>>, raw }
 *
 * @param {string} text
 * @returns {ParsedLockfile}
 */
export function parseLockfile(text) {
  const { sections, duplicates } = splitTopSections(text);
  /** @type {Map<string, LockSection>} */
  const outSections = new Map();
  /** @type {Map<string, Map<string, Map<string, DepEntry>>>} */
  const outImporter = new Map();
  const out = {
    sections: outSections,
    importer: outImporter,
    duplicates,
    lockfileVersion: "",
  };
  for (const [name, lines] of sections) {
    if (name === LOCK_PREFIX) {
      out.lockfileVersion = unquote(lines.find((l) => l.trim()) ?? "");
      continue;
    }
    // keys 用于条目级比对（packages/snapshots/importers）；
    // raw 保留整段原文，供 settings/overrides 这类扁平表直接读值——
    // 「键: 值」同缩进的扁平段不产生子行，keys 会得到空数组。
    outSections.set(name, { keys: splitTopKeys(lines), raw: lines });
  }
  const importers = outSections.get("importers");
  if (importers) {
    for (const [importer, lines] of importers.keys) {
      const groups = new Map();
      for (const [group, body] of importerGroups(lines)) {
        groups.set(group, parseDependencyTable(body));
      }
      outImporter.set(importer, groups);
    }
  }
  return out;
}

/** 段落取一级键表（settings 这类扁平段为空表，改用 .raw）。
 *
 * @param {LockSection | undefined} section
 * @returns {Map<string, string[]>}
 */
function sectionKeys(section) {
  return section ? section.keys : new Map();
}

/** 条目指纹：忽略空行与注释，用于判断同一段落里的条目是否真的变了。
 *
 * @param {string[]} lines
 * @returns {string}
 */
function fingerprint(lines) {
  return lines
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim() && !/^\s*#/.test(l))
    .join("\n");
}

/**
 * 对比两份 lockfile。
 *
 * @param {string} oldText
 * @param {string} newText
 * @returns {LockDiff}
 */
export function diffLockfiles(oldText, newText) {
  const a = parseLockfile(oldText);
  const b = parseLockfile(newText);
  /** @type {LockDiff} */
  const result = {
    lockfileVersion: "",
    duplicates: { old: a.duplicates, new: b.duplicates },
    settings: mergeFlatDiff(a.sections.get("settings"), b.sections.get("settings")),
    overrides: mergeFlatDiff(a.sections.get("overrides"), b.sections.get("overrides")),
    importers: diffImporters(a, b),
    packages: { added: [], removed: [] },
    snapshots: { added: [], removed: [] },
  };
  const va = a.lockfileVersion;
  const vb = b.lockfileVersion;
  if (va !== vb) {
    result.lockfileVersion = `${va || "(无)"} → ${vb || "(无)"}`;
  }

  /* 条目级两段各写一次：原来是 `[["packages","packages"],["snapshots","snapshots"]]`
   * 那样一圈 `for (const [sectionName, key] of …)` 再用 `result[key]` 落回去 ——
   * 那两个名字**逐字相同**，绕这一圈什么也没参数化，而类型面上它是
   * 「拿 `string | undefined` 当索引」（`TS2538` ×2）。展开成两行显式赋值，
   * 读起来也直接对上 `LockDiff` 那两个字段。 */
  for (const name of ["packages", "snapshots"]) {
    const sa = sectionKeys(a.sections.get(name));
    const sb = sectionKeys(b.sections.get(name));
    const added = [];
    const removed = [];
    for (const k of sb.keys()) {
      if (!sa.has(k)) {
        added.push(k);
      }
    }
    for (const k of sa.keys()) {
      if (!sb.has(k)) {
        removed.push(k);
      }
    }
    const entry = { added: added.sort(), removed: removed.sort() };
    if (name === "packages") {
      result.packages = entry;
    } else {
      result.snapshots = entry;
    }
  }

  return result;
}

/** settings / overrides 这类扁平表：按值比对。
 *
 * @param {LockSection | undefined} oldSection
 * @param {LockSection | undefined} newSection
 * @returns {FlatDiff}
 */
function mergeFlatDiff(oldSection, newSection) {
  const a = oldSection ? flatEntries(oldSection.raw) : new Map();
  const b = newSection ? flatEntries(newSection.raw) : new Map();
  /** @type {FieldChange[]} */
  const added = [];
  /** @type {FieldChange[]} */
  const removed = [];
  /** @type {FieldChange[]} */
  const changed = [];
  for (const [k, v] of b) {
    if (!a.has(k)) {
      added.push({ key: k, value: v });
    } else if (a.get(k) !== v) {
      changed.push({ key: k, from: a.get(k), to: v });
    }
  }
  for (const [k, v] of a) {
    if (!b.has(k)) {
      removed.push({ key: k, value: v });
    }
  }
  return { added, removed, changed };
}

/** 各 importer 的依赖表逐项比对。
 *
 * @param {ParsedLockfile} a
 * @param {ParsedLockfile} b
 * @returns {Record<string, Record<string, GroupDiff>>}
 */
function diffImporters(a, b) {
  const names = [...new Set([...a.importer.keys(), ...b.importer.keys()])].sort();
  /** @type {Record<string, Record<string, GroupDiff>>} */
  const out = {};
  for (const name of names) {
    const ga = a.importer.get(name) ?? new Map();
    const gb = b.importer.get(name) ?? new Map();
    /** @type {Record<string, GroupDiff>} */
    const groups = {};
    for (const group of [...new Set([...ga.keys(), ...gb.keys()])].sort()) {
      const da = ga.get(group) ?? new Map();
      const db = gb.get(group) ?? new Map();
      /** @type {DepChange[]} */
      const added = [];
      /** @type {DepChange[]} */
      const removed = [];
      /** @type {DepChange[]} */
      const changed = [];
      for (const [pkg, val] of db) {
        const old = da.get(pkg);
        if (old === undefined) {
          added.push({ name: pkg, value: val });
          continue;
        }
        const row = changedRow(pkg, old, val);
        if (row !== null) {
          changed.push(row);
        }
      }
      for (const [pkg, val] of da) {
        if (!db.has(pkg)) {
          removed.push({ name: pkg, value: val });
        }
      }
      if (added.length || removed.length || changed.length) {
        groups[group] = { added, removed, changed };
      }
    }
    if (Object.keys(groups).length) {
      out[name] = groups;
    }
  }
  return out;
}

/** diff 是否为空（两份 lockfile 实质一致）。
 *
 * @param {LockDiff} d
 * @returns {boolean}
 */
export function isEmptyDiff(d) {
  return (
    !d.lockfileVersion &&
    !d.settings.added.length &&
    !d.settings.removed.length &&
    !d.settings.changed.length &&
    !d.overrides.added.length &&
    !d.overrides.removed.length &&
    !d.overrides.changed.length &&
    Object.keys(d.importers).length === 0 &&
    !d.packages.added.length &&
    !d.packages.removed.length &&
    !d.snapshots.added.length &&
    !d.snapshots.removed.length
  );
}

/** 段落行数组的一致指纹（导出供守卫用：判断 packages/snapshots 是否只有顺序差异）。
 *
 * @param {string[]} sectionLines
 * @returns {string}
 */
export function sectionFingerprint(sectionLines) {
  return fingerprint(sectionLines);
}
