"use strict";

const {testEditor}=require("./editor-browser.cjs");

async function verifyWeeklyReport() {
  const el=id=>document.getElementById(id);
  const click=id=>el(id).click();
  const check=(ok,why)=>{if (!ok) throw Error(why);};
  async function until(fn,why) {
    const stop=performance.now()+6000;
    while (!fn()) {
      if (performance.now()>stop) throw Error(why);
      await new Promise(done=>setTimeout(done,25));
    }
  }
  function set(id,value,event="input") {
    el(id).value=value;
    el(id).dispatchEvent(new Event(event,{bubbles:true}));
  }
  const out=()=>el("report-text").value;
  await until(()=>el("journal-open") && !el("journal-open").disabled,"日志启动失败");
  click("quick-log");
  check(el("journal-box").open && !el("journal-form").hidden,"画布快速记录未直达表单");
  check(el("journal-legacy").hidden,"新日志默认展示了附件说明");
  click("journal-back");click("journal-close");

  const iso=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
  const monday=new Date();
  monday.setHours(12,0,0,0);
  monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
  function offset(days) {
    const date=new Date(monday);date.setDate(date.getDate()+days);return iso(date);
  }
  const graph={
    nodes:[{id:"task",title:"整理本周访谈",x:15,y:15}],edges:[],
    journal:[
      {id:"wed",date:offset(2),progress:"写好访谈提纲",next:"约讨论时间",evidence:"旧版私有补充",nodeId:"task"},
      {id:"mon",date:offset(0),progress:"整理三份记录",next:"提取共性问题",evidence:"",nodeId:null},
      {id:"last",date:offset(-1),progress:"上周事项",next:"",evidence:"",nodeId:null}
    ]
  };
  click("file-open");
  const dt=new DataTransfer();
  dt.items.add(new File([JSON.stringify({format:"research-star-map",version:2,graph})],"历史记录.json",{type:"application/json"}));
  el("backup-file").files=dt.files;el("backup-file").dispatchEvent(new Event("change",{bubbles:true}));
  await until(()=>el("replace-box").open,"未确认导入旧图");click("confirm-replace");
  await until(()=>!el("files-box").open,"未完成导入");
  click("journal-open");
  const extra=el("journal-list").querySelector(".journal-legacy");
  check(!extra.open && extra.querySelector("p").textContent==="旧版私有补充","历史补充不完整");
  el("journal-list").querySelector("[data-edit-entry=wed]").click();
  check(!el("journal-legacy").hidden && !el("journal-legacy").open && el("journal-evidence").value==="旧版私有补充","无法查看旧数据");
  click("journal-back");click("journal-report");
  check(el("weekly-report").open && el("report-mode").value==="daily","周报默认版式应按日");
  check(out().includes(offset(0)) && out().includes(offset(2)) && out().indexOf("整理三份记录")<out().indexOf("写好访谈提纲"),"本周工作未按日期排序");
  check(out().includes("整理本周访谈") && out().includes("约讨论时间") && !out().includes("上周事项") && !out().includes("旧版私有补充"),"混入其他周、补充字段或遗失下一步");
  click("report-choose");
  el("report-records").querySelector('[value="wed"]').click();
  check(!out().includes("写好访谈提纲") && out().includes("整理三份记录"),"周报未更新所选记录");
  const edited="本周两件事\n已整理三份记录。";
  set("report-text",edited);
  set("report-mode","brief","change");
  check(out()===edited && !el("report-changes").hidden,"更换版式覆盖用户改稿");
  click("report-keep");check(el("report-mode").value==="daily" && out()===edited,"保留改稿无效");
  click("report-close");click("journal-prev");click("journal-report");
  check(out().includes("上周事项") && !out().includes("整理三份记录"),"所选周未生效或草稿串周");
  click("report-close");click("journal-this-week");click("journal-report");
  check(out()===edited,"重新打开未恢复编辑的正文");
  set("report-mode","brief","change");click("report-regenerate");
  check(out().includes("本周进展") && out().includes("提取共性问题") && !out().includes("写好访谈提纲"),"简明周报选择或下一步错误");
  click("report-close");click("journal-close");
  click("library-open");
  await until(()=>el("library-box").open && !el("library-create").disabled,"未打开星图库");
  click("library-create");set("library-name","另一个课题");click("library-submit");
  await until(()=>el("active-map-name").textContent==="另一个课题" && !el("library-box").open,"创建第二个课题失败");
  click("quick-log");set("journal-progress","其他课题的本周记录");click("journal-save");
  await until(()=>!el("journal-box").open,"保存新课题进展后未回到星图");
  click("journal-open");
  click("journal-report");
  check(out().includes("其他课题的本周记录") && !out().includes("整理三份记录"),"不同课题的同周周报串用");
}

testEditor("weekly report uses the chosen project week, defaults to daily progress and retains edited drafts",verifyWeeklyReport);
