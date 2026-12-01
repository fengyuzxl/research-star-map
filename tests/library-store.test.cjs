"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { existsSync, readFileSync } = require("node:fs");
const { mkdtemp, rm } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");

// This function runs on localhost in a fresh Chromium profile with real IDB.
async function exerciseLibrary() {
  function check(value, message) { if (!value) throw new Error(message); }
  function equal(a, b, message) { check(JSON.stringify(a) === JSON.stringify(b), message); }
  async function rejects(operation, pattern, code) {
    try { await operation; } catch (error) {
      check(pattern.test(error.message) && (!code || error.code === code), "意外错误：" + error.message);
      return;
    }
    throw new Error("操作应当失败");
  }
  function connect(name, seed) {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { const store = r.result.createObjectStore("maps"); if (seed) seed(store); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  function request(r) {
    return new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  const graph = title => ({ nodes: [{ id: "a", title, x: 2, y: 3, images: [{ name: "示例", data: "synthetic" }] }], edges: [] });
  const empty = { nodes: [], edges: [] };
  const record = { revision: 6, graph: graph("旧版研究") };
  const recovery = { created: 1234567, graph: graph("旧替换点") };
  const db = await connect("old", store => {
    store.put(record, "current");
    store.put(recovery, "previous");
  });
  const rawStore = () => db.transaction("maps").objectStore("maps");
  const lib = createAtlasLibrary(db);
  const first = await lib.open();
  check(first.activeId === "default" && first.revision === 6 && first.items[0].name === "我的星图", "旧版目录与版本");
  equal(first.graph, record.graph, "原图字段必须完整");
  equal(await request(rawStore().get("current")), record, "旧 current 仍为原图");
  equal(await lib.previous(first.activeId), recovery, "旧 previous 保留原时间和内容");

  const b = await lib.create("  Project  ", first.activeId);
  equal(b.graph, empty, "新图应为空");
  check(b.items.length === 2 && b.items[1].name === "Project" && b.activeId !== first.activeId, "新图目录");
  check((await lib.previous(b.activeId)) === undefined, "新图不能读到原图恢复点");
  check((await lib.open()).activeId === b.activeId, "新图激活应在重启后保留");
  await rejects(lib.create("ｐＲＯＪＥＣＴ", b.activeId), /同名/);
  await rejects(lib.rename(first.activeId, "project "), /同名/);
  await rejects(lib.create("  ", b.activeId), /名称/);
  const renamed = await lib.rename(b.activeId, "课题B");
  check(renamed.length === 2 && renamed[1].name === "课题B", "重命名持久化");
  const rev = await lib.save(b.activeId, b.revision, graph("第二张"), empty);
  equal((await lib.previous(b.activeId)).graph, empty, "独立恢复点");
  equal(await lib.previous(first.activeId), recovery, "修改第二张图不能改第一张图的恢复点");
  equal(await request(rawStore().get("current")), record, "修改第二张图不能写旧 current");

  // Make an uncloneable snapshot fail after the recovery write was queued.
  await rejects(lib.save(b.activeId, rev, { nodes: [{ bad() {} }], edges: [] }, graph("应回滚")), /无法保存/);
  equal((await lib.previous(b.activeId)).graph, empty, "失败应回滚已排队的恢复点写入");
  const afterAbort = await lib.open();
  check(afterAbort.revision === rev && afterAbort.graph.nodes[0].title === "第二张", "失败后内容与版本均不变");

  // Cause a real asynchronous ConstraintError on the catalog write, after
  // IDB has accepted the new map. The transaction must roll back both keys.
  const countBefore = await request(rawStore().count());
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(value, key) {
    return key === "library" ? this.add(value, key) : originalPut.call(this, value, key);
  };
  try { await rejects(lib.create("不应留下的图", b.activeId), /读写失败/); }
  finally { IDBObjectStore.prototype.put = originalPut; }
  check(await request(rawStore().count()) === countBefore, "失败不应遗留星图内容");
  const afterCreateError = await lib.list();
  check(afterCreateError.activeId === b.activeId && afterCreateError.items.length === 2, "新建失败不得切换或改动目录");

  const db2 = await connect("old");
  const other = createAtlasLibrary(db2);
  const writes = await Promise.allSettled([
    lib.save(b.activeId, rev, graph("窗口1")), other.save(b.activeId, rev, graph("窗口2"))
  ]);
  check(writes.filter(result => result.status === "fulfilled" && result.value === rev + 1).length === 1, "并发编辑只能提交一个版本");
  check(writes.some(result => result.reason?.code === "conflict"), "并发编辑必须报告冲突");
  const back = await other.switchTo(first.activeId, b.activeId);
  equal(back.graph, record.graph, "切回第一张图应看到原图");
  await rejects(lib.switchTo(b.activeId, b.activeId), /另一窗口/, "conflict");
  await rejects(lib.create("旧窗口新建", b.activeId), /另一窗口/, "conflict");
  await rejects(lib.switchTo("missing", first.activeId), /找不到/);
  check((await lib.list()).activeId === first.activeId, "冲突不改变当前图");
  await other.save(first.activeId, first.revision, graph("升级后修改"), record.graph);
  check((await request(rawStore().get("current"))).revision === 7, "旧版 current 仍接收第一张图的编辑");
  equal((await request(rawStore().get("previous"))).graph, record.graph, "旧版 previous 可恢复最新替换点");

  const readKeys = [];
  const originalGet = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function(key) { readKeys.push(key); return originalGet.call(this, key); };
  try {
    await lib.list();
    equal(readKeys.splice(0), ["library"], "列目录不得加载图或图片");
    await lib.open();
    equal(readKeys, ["library", "current"], "打开时只读当前图及目录");
  } finally { IDBObjectStore.prototype.get = originalGet; }
  const freshDB = await connect("fresh");
  const fresh = await createAtlasLibrary(freshDB).open();
  check(fresh.revision === 0 && fresh.graph === null && fresh.items.length === 1, "首次安装交给编辑器加载示例");
  db.close(); db2.close(); freshDB.close();
}

function findBrowser() {
  return [
    process.env.ATLAS_TEST_BROWSER,
    path.join(process.env["ProgramFiles(x86)"] || "", "Microsoft/Edge/Application/msedge.exe"),
    path.join(process.env.ProgramFiles || "", "Google/Chrome/Application/chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"
  ].find(file => file && existsSync(file));
}

const browser = findBrowser();
test("real IndexedDB preserves v1, isolates maps and recovery points, detects conflicts, and rolls back failed transactions",
  { skip: !browser && "Set ATLAS_TEST_BROWSER to a Chromium executable" }, async () => {
    const profile = await mkdtemp(path.join(tmpdir(), "atlas-idb-test-"));
    const library = readFileSync(path.join(__dirname, "../app/library-store.js"));
    const html = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' +
      '<script src="/library.js"></script><img src="/pending" alt="">' +
      '<script>(' + exerciseLibrary.toString() + ')().then(()=>report("ok"),e=>report(String(e.stack||e)));' +
      'function report(text){fetch("/result",{method:"POST",body:text})}</script>';
    let report, releaseLoad;
    // --dump-dom exits after window.load. Keep one subresource pending until
    // the asynchronous database checks report, then let Chromium exit by itself.
    const finished = new Promise(resolve => { releaseLoad = resolve; });
    const server = createServer(async (req, res) => {
      if (req.url === "/pending") { await finished; res.writeHead(204); res.end(); }
      else if (req.url === "/result" && req.method === "POST") {
        let text = "";
        for await (const chunk of req) text += chunk.toString();
        report = text;
        res.end(); releaseLoad();
      } else if (req.url === "/library.js") {
        res.setHeader("Content-Type", "application/javascript"); res.end(library);
      } else if (req.url === "/") {
        res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(html);
      } else { res.writeHead(404); res.end(); }
    });
    let child, timeout;
    try {
      await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
      const url = "http://127.0.0.1:" + server.address().port;
      child = spawn(browser, ["--headless=new", "--no-first-run", "--disable-extensions", "--disable-background-networking",
        "--disable-gpu", "--dump-dom", "--user-data-dir=" + profile, url], { windowsHide: true, stdio: "ignore" });
      timeout = setTimeout(() => { releaseLoad(); child.kill(); }, 40000);
      const status = await new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
      assert.equal(report, "ok", report || "Chromium exited without reporting database results (exit " + status + ")");
    } finally {
      clearTimeout(timeout);
      releaseLoad();
      server.closeAllConnections(); server.close();
      if (path.dirname(profile) === path.resolve(tmpdir()) && path.basename(profile).startsWith("atlas-idb-test-")) {
        await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    }
  });
