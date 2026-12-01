// 历史记录再分享：从真实 js/app.js 抽取 juyingShareKey、从真实
// js/result-kit.js 抽取 shareKeyOf / shareLinkFor / copyText /
// copyTextFallback，用桩 localStorage / clipboard / document 验证。
// 只测再分享的逻辑，不测整页渲染。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { juyingOrderKey } from "./cloud-client.js";

const appSrc = await readFile(new URL("./app.js", import.meta.url), "utf8");
const rkSrc = await readFile(new URL("./result-kit.js", import.meta.url), "utf8");

// 按函数名抽取完整函数源码（含嵌套花括号）。
function extractFn(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing ${name}`);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

function memoryStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

const LINKS_KEY = "rk.cloud.links.v1";
const KEY = "juying:林深:0,5,3,1,2,0,4,5,1,3,2,0,5,4,1,2,3,0,1,5";
const ANSWERS = "0,5,3,1,2,0,4,5,1,3,2,0,5,4,1,2,3,0,1,5";
const URL_A = "https://xiangshu3721.github.io/mindtest-web/r/#AAA111.bbb222ccc333ddd444";

function seedLinks(items) {
  return { [LINKS_KEY]: JSON.stringify({ v: 1, items }) };
}

function loadHelpers(storage, navigatorStub, documentStub) {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    Promise,
    root: { localStorage: storage, navigator: navigatorStub },
    document: documentStub,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  // shareLinkFor 引用 result-kit.js 顶层的 LINKS_KEY：从真实文件抽取同一行声明。
  const keyDecl = rkSrc.match(/var LINKS_KEY\s*=\s*"[^"]+";/);
  assert.ok(keyDecl, "LINKS_KEY declaration missing in result-kit.js");
  vm.runInContext(keyDecl[0], sandbox);
  // app.js 的 juyingShareKey 是 result-kit 内部 shareKeyOf 的 cfg 钩子。
  vm.runInContext(extractFn(appSrc, "juyingShareKey"), sandbox, { filename: "app.js:juyingShareKey" });
  vm.runInContext("var cfg = { shareKeyOf: juyingShareKey };", sandbox);
  for (const name of ["readLinks", "shareKeyOf", "shareLinkFor", "copyTextFallback", "copyText", "esc"]) {
    vm.runInContext(extractFn(rkSrc, name), sandbox, { filename: `result-kit.js:${name}` });
  }
  return sandbox;
}

test("juyingShareKey 与 cloud-client 的 juyingOrderKey 完全一致", () => {
  const sb = loadHelpers(memoryStorage());
  const answers = ANSWERS.split(",").map(Number);
  assert.equal(vm.runInContext(`juyingShareKey({nick:"林深",k:${JSON.stringify(ANSWERS)}})`, sb), juyingOrderKey("林深", answers));
  assert.equal(vm.runInContext(`juyingShareKey({nick:"林深",k:${JSON.stringify(ANSWERS)}})`, sb), KEY);
  assert.equal(vm.runInContext(`juyingShareKey({nick:"林深",k:"0,5,3"})`, sb), juyingOrderKey("林深", [0, 5, 3]));
  // 缺 nick 或缺 k 时返回 null：没有精确 key 的记录不显示按钮。
  assert.equal(vm.runInContext(`juyingShareKey({nick:"林深"})`, sb), null);
  assert.equal(vm.runInContext(`juyingShareKey({k:"0,5,3"})`, sb), null);
  assert.equal(vm.runInContext(`juyingShareKey({nick:"",k:"0,5,3"})`, sb), null);
  assert.equal(vm.runInContext(`juyingShareKey({nick:"林深",k:""})`, sb), null);
  assert.equal(vm.runInContext(`juyingShareKey({})`, sb), null);
  assert.equal(vm.runInContext(`juyingShareKey(null)`, sb), null);
});

test("shareLinkFor 只在有效链接时返回 URL", () => {
  const rec = { nick: "林深", k: ANSWERS };
  const cases = [
    [{ [KEY]: { reportId: "rpt_AAA", reportUrl: URL_A, status: "active" } }, rec, URL_A],
    [{ [KEY]: { reportId: "rpt_AAA", reportUrl: URL_A, status: "revoked" } }, rec, null],
    [{ [KEY]: { reportId: "rpt_AAA", status: "active" } }, rec, null],
    [{ [KEY]: { reportId: "rpt_AAA", reportUrl: "", status: "active" } }, rec, null],
    [{ "juying:别人:0,5,3": { reportId: "rpt_BBB", reportUrl: URL_A, status: "active" } }, rec, null],
    [{}, rec, null],
    // 保存时存下的 shareKey 优先于推导：旧记录没存 key 时不显示，新记录存了就能用。
    [{ kD: { reportId: "rpt_DDD", reportUrl: URL_A, status: "active" } }, { shareKey: "kD" }, URL_A],
    [{ kD: { reportId: "rpt_DDD", reportUrl: URL_A, status: "revoked" } }, { shareKey: "kD" }, null],
    [{}, { nick: "林深" }, null],
  ];
  for (const [items, record, expected] of cases) {
    const sb = loadHelpers(memoryStorage(seedLinks(items)));
    assert.equal(vm.runInContext(`shareLinkFor(${JSON.stringify(record)})`, sb), expected);
  }
  const sbEmpty = loadHelpers(memoryStorage());
  assert.equal(vm.runInContext(`shareLinkFor(${JSON.stringify(rec)})`, sbEmpty), null);
  const sbCorrupt = loadHelpers(memoryStorage({ [LINKS_KEY]: "{not json" }));
  assert.equal(vm.runInContext(`shareLinkFor(${JSON.stringify(rec)})`, sbCorrupt), null);
});

test("copyText 优先用剪贴板，失败或缺失时走 textarea 兜底", async () => {
  let captured = null;
  const sbClip = loadHelpers(memoryStorage(), {
    clipboard: { writeText: async (t) => { captured = t; } },
  });
  const okClip = await vm.runInContext(`copyText(${JSON.stringify(URL_A)})`, sbClip);
  assert.equal(okClip, true);
  assert.equal(captured, URL_A);

  let execCalled = false;
  const area = { value: "", style: {}, setAttribute() {}, select() {}, remove() {} };
  const docStub = {
    createElement: () => area,
    body: { appendChild() {}, removeChild() {} },
    execCommand: () => { execCalled = true; return true; },
  };
  const sbFall = loadHelpers(memoryStorage(), {
    clipboard: { writeText: async () => { throw new Error("denied"); } },
  }, docStub);
  const okFall = await vm.runInContext(`copyText(${JSON.stringify(URL_A)})`, sbFall);
  assert.equal(okFall, true);
  assert.equal(execCalled, true);
  assert.equal(area.value, URL_A);

  const sbNoClip = loadHelpers(memoryStorage(), {}, docStub);
  execCalled = false;
  const okNoClip = await vm.runInContext(`copyText(${JSON.stringify(URL_A)})`, sbNoClip);
  assert.equal(okNoClip, true);
  assert.equal(execCalled, true);
});

test("列表按钮只在有链接的记录上出现，且 data-rk-copy 带记录 id", () => {
  // 抽取 showHistory 里真实的三元表达式，分别以有/无链接跑它。
  const start = rkSrc.indexOf("var copyBtn = shareLinkFor(r)");
  assert.notEqual(start, -1, "copyBtn gating missing in showHistory");
  const end = rkSrc.indexOf(";", start);
  assert.notEqual(end, -1, "copyBtn statement not closed as expected");
  const expr = rkSrc.slice(start + "var copyBtn = ".length, end);
  const sb = loadHelpers(memoryStorage(seedLinks({
    [KEY]: { reportId: "rpt_AAA", reportUrl: URL_A, status: "active" },
  })));
  sb.r = { id: "r9", nick: "林深", k: ANSWERS };
  const withLink = vm.runInContext(expr, sb);
  assert.match(withLink, /data-rk-copy="r9"/);
  assert.match(withLink, /分享结果/);
  const sbNoLink = loadHelpers(memoryStorage());
  sbNoLink.r = { id: "r9", nick: "林深", k: ANSWERS };
  assert.equal(vm.runInContext(expr, sbNoLink), "");
});

test("接线：app.js 把 juyingShareKey 挂进 configure，result-kit 的 save 存 shareKey", () => {
  assert.ok(appSrc.includes("shareKeyOf: juyingShareKey"), "app.js configure missing shareKeyOf hook");
  assert.ok(
    rkSrc.includes('if (opts && typeof opts.shareKey === "string" && opts.shareKey) rec.shareKey = opts.shareKey;'),
    "result-kit.js save does not store opts.shareKey",
  );
  assert.ok(rkSrc.includes('data-rk-copy'), "result-kit.js has no copy button wiring");
});
