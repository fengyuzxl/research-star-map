"use strict";

const {testEditor} = require("./editor-browser.cjs");

async function verifyNodeReader() {
  const el = id => document.getElementById(id);
  const star = id => document.querySelector(`.star-point[data-node-id="${id}"]`);
  const reader = el("node-reader");
  function check(ok, message) { if (!ok) throw Error(message); }
  async function until(predicate, message) {
    const deadline = performance.now() + 6000;
    while (!predicate()) {
      if (performance.now() >= deadline) throw Error(message);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  function visible(element) {
    return !!element?.getClientRects().length;
  }
  function pressStar(id) {
    const node = star(id);
    node.focus({preventScroll:true});
    check(document.activeElement === node, "星图上的星点无法聚焦");
    node.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true, cancelable:true}));
  }
  function click(button) {
    check(visible(button) && !button.disabled, "要操作的控件不可见或已禁用");
    button.scrollIntoView({block:"nearest"});
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    check(button.contains(hit), "控件被其他层遮挡：" + (button.id || button.textContent));
    button.click();
  }
  function reading(id) {
    return visible(reader) && el("title-view").textContent === star(id).getAttribute("aria-label");
  }

  await until(() => star("req") && !el("search-open").disabled, "初始星图未打开");
  check(reader && !visible(reader), "首启时详情挡住了星图");
  pressStar("req");
  check(reading("req"), "回车未打开选中星点的详情");
  const card = reader.getBoundingClientRect();
  check(Math.abs(card.left - (document.documentElement.clientWidth - card.right)) < 4,
    "星点阅读卡应在窗口中央");
  check(el("body-view").textContent.includes("这周想完成的一件事"), "新用户未看到本周任务的写法");
  check(!reader.querySelector('a[href^="file:"]'), "首张星图包含仅在开发者电脑上可用的文件链接");
  click(el("reader-close"));
  await until(() => !visible(reader) && document.activeElement === star("req"), "关闭未回到原星点");

  pressStar("req");
  const p3Neighbor = [...el("neighbors").querySelectorAll("button")]
    .find(b => b.textContent === star("p3").getAttribute("aria-label"));
  click(p3Neighbor);
  check(reading("p3"), "直接关联未切换到另一颗星的笔记");
  click(el("node-journal"));
  check(el("journal-box").open && el("journal-period").textContent.includes(star("p3").getAttribute("aria-label")),
    "阅读卡未能打开该星关联的工作日志");
  click(el("journal-close"));
  await until(() => !el("journal-box").open && reading("p3"), "关闭星点日志后未返回该星的简介");
  click(el("reader-close"));
  await until(() => !visible(reader), "关闭星点详情失败");

  click(el("search-open"));
  const name = star("p2").getAttribute("aria-label");
  el("search-query").value = name;
  el("search-query").dispatchEvent(new Event("input", {bubbles:true}));
  click(el("matches").querySelector("button"));
  check(!el("search-box").open && reading("p2"), "查找结果未打开目标星点的简介");
  click(el("reader-close"));
  await until(() => !visible(reader), "查找后关闭星点详情失败");

  click(el("link"));
  pressStar("p2");
  check(!visible(reader), "连线工具选第一颗星时意外打开了详情");
  pressStar("p3");
  check(!visible(reader) && el("counts").textContent.includes("3 连线"), "选第二颗星未能直接完成连线");
}

testEditor("star details open from the canvas and search, keep related notes accessible and stay closed during linking", verifyNodeReader);
