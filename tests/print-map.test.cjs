"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {testEditor} = require("./editor-browser.cjs");

const script = ["node-intro.js","print-map.js"]
  .map(file=>readFileSync(path.join(__dirname,"../app",file),"utf8")).join("\n");

// Trace canvas output in bitmap pixels, including both the export scale and
// each star's local transformation. Only a fill using the shared star outline
// counts as a node, so rings, borders and the background cannot inflate counts.
function renderer() {
  const stars = [], labels = [], lines = [], stack = [];
  const star = { outline: "test outline", shade: "test shade" };
  let transform = { x: 0, y: 0, sx: 1, sy: 1 };
  let pen = null;
  const pixel = (x, y) => ({ x: transform.x + x * transform.sx, y: transform.y + y * transform.sy });
  const ctx = {
    scale(x, y) { transform.sx *= x; transform.sy *= y; },
    translate(x, y) { Object.assign(transform, pixel(x, y)); },
    save() { stack.push({ ...transform }); },
    restore() { transform = stack.pop(); },
    beginPath() { pen = null; },
    moveTo(x, y) { pen = pixel(x, y); },
    lineTo(x, y) { const end = pixel(x, y); lines.push([pen, end]); pen = end; },
    arc() {},
    stroke() {},
    fill(shape) { if (shape?.value === star.outline) stars.push(pixel(0, 0)); },
    measureText(text) { return { width: Array.from(text).length * 18 }; },
    strokeText() {},
    fillText(text, x, y) { labels.push({ text, ...pixel(x, y), width: this.measureText(text).width * transform.sx }); }
  };
  const canvas = {
    width: 0, height: 0,
    getContext(type) { assert.equal(type, "2d"); return ctx; },
    toBlob(callback, type) { callback(new Blob(["fixture"], { type })); }
  };
  const window = { atlasStarMark: star, atlasBackdropReady: Promise.resolve(), drawAtlasBackdrop() {} };
  const document = { createElement(type) { assert.equal(type, "canvas"); return canvas; } };
  class TestPath { constructor(value) { this.value = value; } }
  vm.runInNewContext(script, { window, document, Path2D: TestPath });
  return { render: window.renderAtlasPNG, stars, labels, lines, canvas };
}

function assertLabelInFrame(label, canvas) {
  assert.ok(label.x - label.width / 2 >= 0 && label.x + label.width / 2 <= canvas.width, "label fits horizontally");
  assert.ok(label.y > 0 && label.y < canvas.height, "label is inside bitmap vertically");
}

test("full-map export fits a remote star, its title and its connecting line inside the bitmap", async () => {
  const { render, stars, labels, lines, canvas } = renderer();
  const graph = {
    nodes: [{ id: "a", title: "起点", x: -20, y: 40 }, { id: "b", title: "远端证据", x: 8000000, y: -4000000 }],
    edges: [{ from: "a", to: "b" }]
  };
  const original = structuredClone(graph);
  const png = await render(graph);
  assert.equal(png.type, "image/png");
  assert.equal(stars.length, 2);
  const [left, right] = [...stars].sort((a, b) => a.x - b.x);
  assert.ok(left.x > 0 && right.x < canvas.width && right.x - left.x > canvas.width / 3);
  assert.ok(right.y > 0 && right.y < left.y && left.y < canvas.height);
  assert.deepEqual(lines, [[left, right]]);
  for (const title of ["起点", "远端证据"]) {
    const matching = labels.filter(label => label.text === title);
    assert.equal(matching.length, 1);
    assertLabelInFrame(matching[0], canvas);
  }
  assert.ok(labels.some(label => label.text === "2 颗星  ·  1 条连线"));
  assert.deepEqual(graph, original);
});

test("coincident nodes both render, with distinct labels and a shortened long Chinese title", async () => {
  const { render, stars, labels, canvas } = renderer();
  const longTitle = "取值表适用范围与遥测字段的核对".repeat(40);
  const graph = {
    nodes: [{ id: "a", title: "记录", x: 5, y: 7 }, { id: "b", title: longTitle, x: 5, y: 7 }],
    edges: []
  };
  const original = structuredClone(graph);
  await render(graph);
  assert.equal(stars.length, 2);
  assert.deepEqual(stars[0], stars[1]);
  const short = labels.find(label => label.text === "记录");
  const long = labels.find(label => label.text.endsWith("…"));
  assert.ok(short && long);
  assert.ok(long.text.length > 1 && long.text.length < longTitle.length && longTitle.startsWith(long.text.slice(0, -1)));
  assert.ok(short.x !== long.x || short.y !== long.y, "coincident nodes get separate label positions");
  assertLabelInFrame(short, canvas);
  assertLabelInFrame(long, canvas);
  assert.deepEqual(graph, original);
});

test("empty map is rejected before allocating a bitmap or drawing a star", async () => {
  const { render, canvas, stars, labels } = renderer();
  await assert.rejects(() => render({ nodes: [], edges: [] }), /请先添加一颗星/);
  assert.equal(canvas.width, 0);
  assert.equal(stars.length, 0);
  assert.equal(labels.length, 0);
});

test("PNG puts distinct manual and automatic introductions near the correct titles", async () => {
  const {render,labels,canvas}=renderer();
  const nodes=[
    {id:"a",title:"复核原文",intro:"核对目标星点",body:"完整的笔记只供阅读",x:0,y:0},
    {id:"b",title:"证据登记",body:"逐行核对",x:12,y:5}
  ];
  await render({nodes,edges:[]});
  for (const [title,intro] of [["复核原文","核对目标星点"],["证据登记","逐行核对"]]) {
    const t=labels.find(label=>label.text===title),i=labels.find(label=>label.text===intro);
    assert.ok(t && i);
    assertLabelInFrame(i,canvas);
    assert.ok(Math.abs(i.x-t.x)<2 && Math.abs(i.y-t.y)<90);
  }
  assert.ok(!labels.some(label=>label.text==="完整的笔记只供阅读"));
});

testEditor("PNG crops real photos and shows the album cover and the edges of the rear photos",async function verifyAlbumPixels() {
  function photo(w,h,center,ends) {
    const canvas=document.createElement("canvas");
    canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle=ends || center;ctx.fillRect(0,0,w,h);
    ctx.fillStyle=center;
    if (w>h) ctx.fillRect(w*.2,0,w*.6,h);
    else ctx.fillRect(0,h*.2,w,h*.6);
    return {name:"照片.png",data:canvas.toDataURL("image/png")};
  }
  const nodes=[
    {id:"a",title:"横图",x:-100,y:0,images:[photo(250,50,"#ff0000","#ffff00")]},
    {id:"b",title:"缺图",x:0,y:0,images:[{name:"损坏.png",data:"data:image/png;base64,AA=="}]},
    {id:"c",title:"多图",x:100,y:0,images:[
      photo(50,250,"#00ff00","#ffff00"),photo(50,50,"#ff00ff"),photo(50,50,"#00ffff")
    ]}
  ];
  const png=await window.renderAtlasPNG({nodes,edges:[]});
  const bitmap=await createImageBitmap(png);
  const canvas=document.createElement("canvas");canvas.width=bitmap.width;canvas.height=bitmap.height;
  const ctx=canvas.getContext("2d");
  ctx.drawImage(bitmap,0,0);bitmap.close();
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const red=0xff0000,green=0x00ff00,magenta=0xff00ff,cyan=0x00ffff,yellow=0xffff00;
  const seen=new Map([red,green,magenta,cyan,yellow].map(color=>[color,0]));
  let placeholderPixels=0;
  for (let i=0;i<pixels.length;i+=4) {
    const color=(pixels[i]<<16) | (pixels[i+1]<<8) | pixels[i+2];
    // The damaged photo belongs to the middle star. Count the placeholder inside its card.
    if (color===0xded7c8) {
      const x=(i/4)%canvas.width-canvas.width/2, y=Math.floor(i/4/canvas.width)-canvas.height/2;
      if (x>20 && x<120 && y>20 && y<100) placeholderPixels++;
    }
    if (!seen.has(color)) continue;
    const x=(i/4)%canvas.width, y=Math.floor(i/4/canvas.width);
    const starX=canvas.width*(color===red ? .175 : .825);
    if (color!==yellow && (x<=starX || y<=canvas.height*.5)) throw Error("缩略图没有显示在所属星点右下方");
    seen.set(color,seen.get(color)+1);
  }
  if (seen.get(yellow)>0) throw Error("长图两端没有被居中裁切");
  if (seen.get(red)<200 || seen.get(green)<200) throw Error("单张图片或相册封面未绘入 PNG");
  if (!seen.get(magenta) || !seen.get(cyan)) throw Error("相册后方照片没有露出可见边缘");
  if (placeholderPixels<200) throw Error("损坏附件的占位照片未绘入 PNG");
});
