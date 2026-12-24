#!/usr/bin/env node
/**
 * ui-primitives-rules-p38-p58.cjs —— P38~P58 规则表入口（拆分后保留稳定导出）。
 */
const a = require("./ui-primitives-rules-p38-p47.cjs");
const b = require("./ui-primitives-rules-p48-p58.cjs");

module.exports = { ...a, ...b };
