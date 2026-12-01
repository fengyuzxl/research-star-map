"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = ["journal-data.js","backup.js"]
  .map(name => readFileSync(path.join(__dirname,"../app",name),"utf8")).join("\n");
// A generated 1 x 1 blue RGB pixel.
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMwaP4AAAKKAaQWUvfQAAAAAElFTkSuQmCC";
const pngData = "data:image/png;base64," + pngBase64;

class FileReaderStub {
  async readAsDataURL(blob) {
    this.result = "data:;base64," + Buffer.from(await blob.arrayBuffer()).toString("base64");
    this.onload();
  }
}

class ImageStub {
  // Real decoding belongs to WebView2. Model its two outcomes explicitly.
  async decode() {
    if (this.src !== pngData) throw new Error("Image decode failed");
  }
  removeAttribute() {}
}

function application(chooseStatus = "ready") {
  const packets = [];
  const listeners = new Set();
  const webview = {
    addEventListener(type, callback) { listeners.add(callback); },
    removeEventListener(type, callback) { listeners.delete(callback); },
    postMessage(packet) {
      packets.push(packet);
      const status = { choose: chooseStatus, chunk: "ready", finish: "saved" }[packet.action];
      queueMicrotask(() => {
        for (const listener of [...listeners]) {
          listener({ data: { type: "exportReply", id: packet.id, status } });
        }
      });
    }
  };
  const window = { chrome: { webview } };
  vm.runInNewContext(script, { window, Blob, atob, Image: ImageStub, FileReader: FileReaderStub, crypto: webcrypto });
  return { backup: window.atlasBackup, packets, listeners };
}

function sampleGraph() {
  return {
    nodes: [
      { id: "a", title: "资料", x: 0.5, y: -2, body: "笔记", sourceLabel: "本地文档", source: "C:\\实验\\资料.docx", images: [{ name: "蓝点.png", data: pngData }] },
      { id: "b", title: "分析", x: -9, y: 10, body: "", sourceLabel: "", source: "custom:稍后补全", images: [] }
    ],
    edges: [{ from: "a", to: "b" }]
  };
}

function encode(graph,version=1) {
  return new Blob([JSON.stringify({ format: "research-star-map", version, graph })]);
}

test("large backup round-trips notes, locally stored images, sources, positions and edges", async () => {
  const { backup, packets, listeners } = application();
  const graph = sampleGraph();
  graph.nodes[0].body = "星".repeat(1100000);
  assert.equal(await backup.exportGraph(graph), true);

  const parts = packets.slice(1, -1);
  assert.equal(packets[0].kind, "backup");
  assert.equal(packets[0].action, "choose");
  assert.equal(packets.at(-1).action, "finish");
  assert.ok(parts.length > 1);
  assert.ok(parts.every(p => p.action === "chunk" && p.id === packets[0].id && p.bytes.length <= 262144));
  const restoredBytes = Buffer.concat(parts.map(p => Buffer.from(p.bytes, "base64")));
  assert.equal(restoredBytes.length, packets[0].size);
  assert.deepEqual(structuredClone(await backup.importFile(new Blob([restoredBytes]))), graph);
  assert.equal(listeners.size, 0);
});

test("older nodes can omit optional note, source and image fields", async () => {
  const { backup } = application();
  const node = { id: "a", title: "旧星点", x: 3, y: 4 };
  const restored = await backup.importFile(encode({ nodes: [node], edges: [] }));
  assert.deepEqual(structuredClone(restored.nodes[0]), { ...node, body: "", sourceLabel: "", source: "", images: [] });
});

test("canceling the desktop save dialog sends no file contents", async () => {
  const { backup, packets, listeners } = application("cancel");
  assert.equal(await backup.exportGraph(sampleGraph()), false);
  assert.deepEqual(packets.map(p => p.action), ["choose"]);
  assert.equal(listeners.size, 0);
});

test("native Markdown export preserves the edited report text", async () => {
  const {backup,packets}=application();
  const title="本周任务-2026-11-30";
  const text="# 按日明细\n\n1. 周一\n整理反馈。";
  assert.equal(await backup.saveReport(text,title),true);
  assert.equal(packets[0].kind,"report");
  assert.equal(packets[0].mapName,title);
  const bytes=Buffer.concat(packets.slice(1,-1).map(p=>Buffer.from(p.bytes,"base64")));
  assert.equal(bytes.toString("utf8"),"\uFEFF"+text);
  assert.equal(packets.at(-1).action,"finish");
});

test("PNG export preserves bytes and rejects other MIME types", async () => {
  const { backup, packets } = application();
  await assert.rejects(() => backup.savePNG(new Blob(["text"], { type: "text/plain" })));
  assert.equal(packets.length, 0);
  const bytes = Buffer.from(pngBase64, "base64");
  assert.equal(await backup.savePNG(new Blob([bytes], { type: "image/png" })), true);
  assert.equal(packets[0].kind, "png");
  assert.deepEqual(Buffer.from(packets[1].bytes, "base64"), bytes);
});

test("import rejects malformed envelopes", async () => {
  const { backup } = application();
  for (const input of [
    "broken",
    JSON.stringify({ format: "different", version: 1, graph: sampleGraph() }),
    JSON.stringify({ format: "research-star-map", version: 4, graph: sampleGraph() }),
    JSON.stringify({ format: "research-star-map", version: 2, graph: sampleGraph() })
  ]) {
    await assert.rejects(() => backup.importFile(new Blob([input])));
  }
});

const invalidGraphs = [
  ["duplicate IDs", g => g.nodes.push(g.nodes[0])],
  ["blank ID", g => { g.nodes[0].id = " "; }],
  ["missing coordinate", g => { delete g.nodes[0].x; }],
  ["out-of-range coordinates", g => { g.nodes[0].y = 1e22; }],
  ["non-text title", g => { g.nodes[0].title = {}; }],
  ["non-list images", g => { g.nodes[0].images = {}; }],
  ["a URL in place of an embedded image", g => { g.nodes[0].images[0].data = "https://example.invalid/test.png"; }],
  ["invalid base64", g => { g.nodes[0].images[0].data = pngData.replace("iVB", "%%!"); }],
  ["image MIME mismatch", g => { g.nodes[0].images[0].data = pngData.replace("image/png", "image/jpeg"); }],
  ["undecodable image with valid PNG signature", g => { g.nodes[0].images[0].data = "data:image/png;base64,iVBORw0KGgo="; }],
  ["self-link", g => g.edges.push({ from: "a", to: "a" })],
  ["dangling link", g => g.edges.push({ from: "a", to: "absent" })],
  ["duplicate reverse link", g => g.edges.push({ from: "b", to: "a" })]
];

for (const [description, change] of invalidGraphs) {
  test("import rejects " + description, async () => {
    const { backup } = application();
    const graph = sampleGraph();
    change(graph);
    await assert.rejects(() => backup.importFile(encode(graph)));
  });
}

function workEntry() {
  return {id:"r1",date:"2024-02-29",progress:"查到 P3 的两个入口\n仍需计时",evidence:" 运行记录 ",next:"核对前置条件",nodeId:"a"};
}

async function desktopBackup(graph) {
  const {backup,packets} = application();
  await backup.exportGraph(graph,"第一周");
  const bytes = Buffer.concat(packets.filter(p=>p.action==="chunk").map(p=>Buffer.from(p.bytes,"base64")));
  return {payload:JSON.parse(bytes),restored:structuredClone(await backup.importFile(new Blob([bytes])))};
}

test("old and empty journals keep the v1 desktop format", async () => {
  for (const model of [sampleGraph(),{...sampleGraph(),journal:[]}]) {
    const {payload,restored} = await desktopBackup(model);
    assert.equal(payload.version,1);
    assert.deepEqual(restored,model);
  }
});

test("journal-bearing backups use v2 and round-trip text, order and optional star references", async () => {
  const graph = sampleGraph();
  graph.journal = [workEntry(),{...workEntry(),id:"r2",date:"2026-11-30",nodeId:null,evidence:"",next:""}];
  const {payload,restored} = await desktopBackup(graph);
  assert.equal(payload.version,2);
  assert.equal(payload.name,"第一周");
  assert.deepEqual(restored,graph);
});

test("records with only progress and next steps do not need a legacy evidence field", async () => {
  const graph = sampleGraph();
  graph.journal = [workEntry()];
  delete graph.journal[0].evidence;
  const {restored}=await desktopBackup(graph);
  assert.deepEqual(restored.journal[0],{...graph.journal[0],evidence:""});
});

test("custom introductions use v3 and survive a round trip with or without a journal", async () => {
  for (const records of [undefined, [], [workEntry()]]) {
    const model = sampleGraph();
    if (records) model.journal=records;
    model.nodes[0].intro="首次核对旧表格";
    const {payload,restored}=await desktopBackup(model);
    assert.equal(payload.version,3);
    assert.deepEqual(restored,model);
  }
});

test("an empty intro keeps automatic excerpts compatible with older versions", async () => {
  const model=sampleGraph();
  model.nodes[0].intro="";
  const {payload,restored}=await desktopBackup(model);
  assert.equal(payload.version,1);
  assert.deepEqual(restored,model);
});

test("rejects invalid introduction types on import and before opening a save dialog", async () => {
  const {backup,packets}=application();
  const model=sampleGraph();
  model.nodes[0].intro="有效";
  model.nodes[1].intro={};
  await assert.rejects(backup.importFile(encode(model,3)),/星点简介/);
  await assert.rejects(backup.exportGraph(model),/星点简介/);
  assert.equal(packets.length,0);
});

test("a journal-only project can be restored before its first star is created", async () => {
  const model = {nodes:[],edges:[],journal:[{...workEntry(),nodeId:null}]};
  assert.deepEqual((await desktopBackup(model)).restored,model);
});

test("an incorrect backup version cannot silently drop journal entries", async () => {
  const {backup} = application();
  await assert.rejects(backup.importFile(encode({...sampleGraph(),journal:[workEntry()]})),/版本 2/);
  await assert.rejects(backup.importFile(encode(sampleGraph(),2)),/工作日志列表/);
});

const invalidJournals = [
  ["non-list journal",null],
  ["repeated record IDs",[workEntry(),workEntry()]],
  ["missing record ID",[{...workEntry(),id:" "}]],
  ["whitespace-only progress",[{...workEntry(),progress:" \n"}]],
  ["invalid leap date",[{...workEntry(),date:"2026-02-29"}]],
  ["unrecognised date format",[{...workEntry(),date:"2024-2-9"}]],
  ["invalid legacy details",[{...workEntry(),evidence:12}]],
  ["nontext next step",[{...workEntry(),next:6}]],
  ["absent linked star",[{...workEntry(),nodeId:"missing"}]],
  ["missing nodeId field",[{...workEntry(),nodeId:undefined}]]
];
for (const [label,journal] of invalidJournals) {
  test("rejects " + label + " on import and before opening the save dialog", async () => {
    const {backup,packets} = application();
    const graph={...sampleGraph(),journal};
    await assert.rejects(backup.importFile(encode(graph,2)));
    await assert.rejects(backup.exportGraph(graph));
    assert.equal(packets.length,0);
  });
}
