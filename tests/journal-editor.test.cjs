"use strict";

const {testEditor} = require("./editor-browser.cjs");

// Runs inside the unmodified app UI. Only the assertions read IndexedDB directly.
async function verifyEditor() {
  const el = id => document.getElementById(id);
  const click = id => el(id).click();
  function check(ok,message) { if (!ok) throw Error(message); }
  async function until(read,message) {
    const deadline = performance.now()+6000;
    while (!await read()) {
      if (performance.now()>deadline) throw Error(message);
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  }
  function result(request) {
    return new Promise((resolve,reject)=>{
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }
  function typeProgress(text) {
    el("journal-progress").value=text;
    el("journal-progress").dispatchEvent(new Event("input",{bubbles:true}));
  }
  function saveShortcut(isComposing=false) {
    el("journal-progress").dispatchEvent(new KeyboardEvent("keydown",{
      key:"Enter",ctrlKey:true,isComposing,bubbles:true,cancelable:true
    }));
  }
  async function record(text,star=false) {
    click(star?"node-journal":"journal-open"); click("journal-new");
    typeProgress(text);
    click("journal-save");
    await until(()=>el("journal-list").textContent.includes(text) && !el("journal-browse").hidden,"进展未出现在日志列表");
    click("journal-close");
  }
  async function confirmFileAction(action) {
    click("file-open");
    await until(()=>!el(action).disabled,"文件操作未启用："+action);
    click(action);
    await until(()=>el("replace-box").open,"缺少替换确认");
    click("confirm-replace");
    await until(()=>!el("files-box").open,"替换没有完成");
  }
  await until(()=>el("node-journal") && !el("node-journal").disabled,"编辑器启动失败");
  const firstStar=document.querySelector(".star-point[data-node-id]");
  firstStar.focus();
  firstStar.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
  check(el("node-reader").open,"需先从星图打开星点详情才能查看该星的日志");
  const db=await result(indexedDB.open("research-star-map",1));
  const read=key=>result(db.transaction("maps").objectStore("maps").get(key));
  const text="核对同一表行的两个入口";
  await record(text,true);
  let current=(await read("current")).graph;
  const entry=current.journal[0], linked=entry.nodeId;
  check(linked && current.nodes.some(n=>n.id===linked),"从星点创建的记录没有关联");
  click("edit");click("delete-node");
  document.querySelector("#confirm-delete [value=delete]").click();
  await until(async()=>{
    const g=(await read("current")).graph;
    return !g.nodes.some(n=>n.id===linked) && g.journal?.[0]?.nodeId===null && g.journal[0].progress===text;
  },"删除星点丢失日志或留下悬空关联");
  if (el("node-reader").open) click("reader-close");
  click("undo");
  await until(async()=>{
    const g=(await read("current")).graph;
    return g.nodes.some(n=>n.id===linked) && g.journal?.[0]?.id===entry.id && g.journal[0].nodeId===linked;
  },"撤销未同时还原星点及其日志关联");

  const firstDraft="未写完的第一课题工作";
  const firstMap=(await read("library")).activeId;
  click("quick-log");typeProgress(firstDraft);click("journal-close");
  click("library-open");
  await until(()=>!el("library-create").disabled,"星图库未就绪");
  click("library-create");el("library-name").value="第二课题";click("library-submit");
  await until(()=>el("active-map-name").textContent==="第二课题" && !el("library-box").open,"新课题未打开");
  const secondKey="map:"+(await read("library")).activeId;
  click("quick-log");
  check(el("journal-progress").value==="","快速记录误用了另一课题的草稿");
  const secondText="只有日志也能追踪进展";
  typeProgress(secondText);click("journal-close");
  click("quick-log");
  check(el("journal-progress").value===secondText,"重新进入快速记录未恢复当前课题草稿");
  saveShortcut(true);
  check(!el("journal-form").inert && el("journal-box").open,"输入法组字期间误保存");
  saveShortcut();
  await until(()=>!el("journal-box").open && document.activeElement===el("quick-log"),"快速保存未返回星图的记进展入口");
  check(el("hint").textContent.includes("工作记录已保存"),"星图未提示快速保存成功");
  click("quick-log");
  check(el("journal-progress").value==="","成功保存的快记仍被恢复为草稿");
  click("journal-close");
  const expected=(await read(secondKey)).graph;
  check(expected.nodes.length===0 && expected.journal.length===1 && expected.journal[0].nodeId===null,"空图写日志串入其他课题数据");
  await confirmFileAction("new-map");
  check(!((await read(secondKey)).graph.journal||[]).length,"清空未移除日志");
  await confirmFileAction("previous-map");
  check(JSON.stringify((await read(secondKey)).graph)===JSON.stringify(expected),"恢复点未保留纯日志图");
  current=(await read("current")).graph;
  check(current.journal.length===1 && current.journal[0].id===entry.id && current.journal[0].nodeId===linked,"第二课题操作修改了第一课题");
  click("library-open");
  const firstMapButton=()=>[...document.querySelectorAll("#library-galaxy button[data-map-id]")].find(b=>b.dataset.mapId===firstMap);
  await until(()=>el("library-box").open && !el("library-create").disabled && firstMapButton(),"星图库没有恢复第一课题入口");
  firstMapButton().click();
  await until(()=>!el("library-box").open,"切回第一课题失败");
  click("quick-log");
  check(el("journal-progress").value===firstDraft,"切回原课题未恢复其未提交的草稿");
  db.close();
}

testEditor("work log survives deleting its linked star, undo, project switching, clearing and restoring a journal-only map",verifyEditor);
