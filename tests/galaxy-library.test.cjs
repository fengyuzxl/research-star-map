"use strict";

const {testEditor} = require("./editor-browser.cjs");

async function verifyGalaxy() {
  const el = id => document.getElementById(id);
  const stars = () => [...el("library-galaxy").querySelectorAll("button[data-map-id]")];
  function check(ok,message) { if (!ok) throw Error(message); }
  async function until(predicate,message) {
    const deadline = performance.now()+6000;
    while (!predicate()) {
      if (performance.now()>deadline) throw Error(message);
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  }
  async function browse(count) {
    el("library-open").click();
    await until(()=>el("library-box").open && !el("library-create").disabled &&
      stars().length===count,"银河未显示所有 "+count+" 张图");
    check(el("library-view-galaxy").getAttribute("aria-pressed")==="true","打开星图库应首先显示银河");
    const ids = stars().map(star=>star.dataset.mapId);
    check(new Set(ids).size===count,"出现重复的星图节点");
    check(stars().every(star=>star.getBoundingClientRect().width>0),"银河藏起了真实星图节点");
  }
  async function submitName(action,name) {
    el(action).click();
    el("library-name").value=name;
    el("library-submit").click();
    await until(()=>!el("library-box").open && el("active-map-name").textContent===name,"未打开命名的星图："+name);
  }
  function nodeFor(name) {
    const matches=stars().filter(star=>star.textContent.includes(name) ||
      star.getAttribute("aria-label")?.includes(name));
    check(matches.length===1,"星图名称应唯一定位到一个节点："+name);
    return matches[0];
  }
  async function switchByStar(name) {
    const star = nodeFor(name);
    star.focus();
    check(document.activeElement===star && !star.disabled,"星图节点无法聚焦或操作");
    star.click();
    await until(()=>!el("library-box").open && el("active-map-name").textContent===name,"节点未打开对应星图："+name);
  }
  await until(()=>el("active-map-name").textContent && !el("library-open").disabled,"应用尚未就绪");
  const first="起飞需求研究", second="文献阅读", oldName="第三周", renamed="第三周 · 停扩对照验收";
  await browse(1);
  const plate = el("library-galaxy").querySelector("img.galaxy-plate");
  await plate.decode();
  check(plate.naturalWidth>0,"本地银河底图未解码");
  const firstId=stars()[0].dataset.mapId;
  await submitName("library-rename",first);
  await browse(1);
  check(nodeFor(first).dataset.mapId===firstId,"重命名原图改变了节点身份");
  await submitName("library-create",second);

  el("journal-open").click();
  el("journal-new").click();
  const marker="对照文献中的召回规则";
  el("journal-progress").value=marker;
  el("journal-progress").dispatchEvent(new Event("input",{bubbles:true}));
  el("journal-save").click();
  await until(()=>el("journal-list").textContent.includes(marker),"第二张图未保存独有日志");
  el("journal-close").click();

  check(!el("undo").disabled,"保存日志后应可撤销");
  await browse(2);
  await switchByStar(second);
  check(!el("undo").disabled,"点当前图意外清空了撤销记录");
  await browse(2);
  await submitName("library-create",oldName);
  await browse(3);
  const thirdId=nodeFor(oldName).dataset.mapId;
  await submitName("library-rename",renamed);
  await browse(3);
  check(nodeFor(renamed).dataset.mapId===thirdId,"第三张图改名后未按原节点展示");
  el("library-view-list").click();
  check(el("library-view-list").getAttribute("aria-pressed")==="true","列表切换失败");
  check(!el("library-list").hidden && el("library-galaxy").hidden,"列表和银河同时显示或同时隐藏");
  const rows=[...el("library-list").querySelectorAll("li[data-map-id]")].map(row=>row.dataset.mapId).sort();
  el("library-view-galaxy").click();
  check(JSON.stringify(rows)===JSON.stringify(stars().map(star=>star.dataset.mapId).sort()),"银河与列表显示不同的星图集合");
  const galaxy = el("library-galaxy");
  const scale = galaxy.querySelector(".galaxy-scale");
  galaxy.querySelector(".galaxy-zoom-in").click();
  await until(()=>parseInt(scale.value,10)>100,"银河缩放未生效");
  galaxy.querySelector(".galaxy-stage").dispatchEvent(new KeyboardEvent("keydown",{key:"Home",bubbles:true}));
  await until(()=>scale.value==="100%","键盘 Home 没有恢复全览");
  await switchByStar(first);
  check(el("counts").textContent.includes("3 星点"),"原图的示例星点未随节点切换恢复");
  el("journal-open").click();
  check(!el("journal-list").textContent.includes(marker),"其他课题的工作日志串入原图");
  el("journal-close").click();

  await browse(3);
  await switchByStar(second);
  check(el("counts").textContent.includes("0 星点"),"空图错误显示其他星图的星点");
  el("journal-open").click();
  check(el("journal-list").textContent.includes(marker),"切回去后未读到这张图的独有日志");
  el("journal-close").click();
}

testEditor("galaxy lists each real map once and opens the correct notes after creation and rename",verifyGalaxy);
