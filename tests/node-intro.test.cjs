"use strict";

const {testEditor} = require("./editor-browser.cjs");

async function verifyIntroductions() {
  const el = id => document.getElementById(id);
  const point = id => document.querySelector(`.star-point[data-node-id="${id}"]`);
  const caption = id => point(id)?.querySelector(".star-intro");
  function check(ok, message) { if (!ok) throw Error(message); }
  async function until(read, message) {
    const deadline = performance.now() + 6000;
    while (!await read()) {
      if (performance.now() > deadline) throw Error(message);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  function setText(id, value) {
    const field = el(id);
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event("input", {bubbles:true}));
  }
  function open(id) {
    const target = point(id);
    target.focus();
    target.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true}));
    check(el("node-reader").open && el("title-view").textContent === target.getAttribute("aria-label"),
      "打开的阅读卡与所选星点不一致");
  }

  await until(() => !el("file-open").disabled, "编辑器未就绪");
  const oldGraph = {
    nodes:[
      {id:"requirement", title:"读需求原文", x:-110, y:-60, body:"圈出成立条件。记录原句出处。"},
      {id:"evidence", title:"核对证据", x:110, y:60, body:"核对遥测字段。保留原表行号。"}
    ],
    edges:[{from:"requirement", to:"evidence"}]
  };
  el("file-open").click();
  const data = new DataTransfer();
  data.items.add(new File([JSON.stringify({format:"research-star-map",version:1,name:"旧任务图",graph:oldGraph})],
    "旧任务图.starmap.json", {type:"application/json"}));
  el("backup-file").files = data.files;
  el("backup-file").dispatchEvent(new Event("change", {bubbles:true}));
  await until(() => el("replace-box").open, "导入旧备份未弹出确认");
  el("confirm-replace").click();
  await until(() => !el("files-box").open && caption("requirement"), "旧图未生成画布简介");
  check(caption("requirement").textContent.includes("圈出成立条件"), "首句未显示在第一颗星旁");
  check(caption("evidence").textContent.includes("核对遥测字段"), "第二颗星的简介错误");
  check(caption("requirement").getBoundingClientRect().height > 0, "星点简介在画布中不可见");

  open("requirement");
  el("edit").click();
  check(el("node-intro").value === "", "旧图的自动简介被写入了手动输入框");
  const custom = "核定触发条件";
  setText("node-intro", custom);
  setText("node-body", "确认广播到达。保留原文。");
  el("reader-close").click();
  await until(() => !el("node-reader").open && caption("requirement").textContent.includes(custom),
    "关闭后画布未显示手写简介");
  open("requirement");
  check(el("intro-view").textContent.includes(custom), "阅读卡未保留手写简介");
  el("edit").click();
  check(el("node-intro").value === custom, "修改笔记覆盖了手写简介");
  setText("node-intro", "");
  el("reader-close").click();
  await until(() => caption("requirement").textContent.includes("确认广播到达"), "清空手写简介未恢复笔记首句");
  check(caption("evidence").textContent.includes("核对遥测字段"), "编辑一颗星改变了其他星的简介");
}

testEditor("old notes yield map captions and a handwritten introduction takes precedence until cleared", verifyIntroductions);
