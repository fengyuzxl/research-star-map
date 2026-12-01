"use strict";

const {testEditor} = require("./editor-browser.cjs");

async function verifyReportPhotos() {
  const el = id => document.getElementById(id);
  const click = id => el(id).click();
  function check(ok, message) { if (!ok) throw Error(message); }
  async function until(read, message) {
    const limit = performance.now() + 6000;
    while (!read()) {
      if (performance.now() > limit) throw Error(message);
      await new Promise(resolve => setTimeout(resolve,20));
    }
  }
  function photo(color,name) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 3;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0,0,3,3);
    return {name,data:canvas.toDataURL("image/png")};
  }
  function weekDate(day) {
    const d = new Date();
    d.setDate(d.getDate() - (d.getDay()+6)%7 + day);
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  }
  const label = "记录[截图]&副本.png";
  const red = photo("#c33837",label), blue = photo("#2e519c",label);
  const green = photo("#5d9138","未选.png"), gold = photo("#cba12a","其他课题材料.png");
  const first = "核验表格原文", second = "完成字段复核", editedFirst = "已复核三处原始表格";
  function log(id,day,progress,nodeId) {
    return {id,date:weekDate(day),progress,nodeId,next:"",evidence:""};
  }
  const graph = {
    nodes:[
      {id:"task",title:"表格核验",x:0,y:0,images:[red,blue,green]},
      {id:"elsewhere",title:"未关联星点",x:120,y:15,images:[gold]}
    ],
    edges:[],
    journal:[log("r1",0,first,"task"),log("r2",1,second,"task"),
      log("r3",2,"准备下次会议",null),log("old",-1,"上周旧事项","elsewhere")]
  };
  async function importGraph() {
    click("file-open");
    const input = new DataTransfer();
    input.items.add(new File([JSON.stringify({format:"research-star-map",version:2,graph})],
      "工作记录.json",{type:"application/json"}));
    el("backup-file").files=input.files;
    el("backup-file").dispatchEvent(new Event("change",{bubbles:true}));
    await until(()=>el("replace-box").open,"未能读取图文测试数据");
    click("confirm-replace");
    await until(()=>!el("files-box").open,"未完成测试图库导入");
  }
  const photosFor = id => [...el("report-records").querySelectorAll('.report-photo-check[data-entry-id="'+id+'"]')];
  async function openReport(count) {
    click("journal-open");
    click("journal-report");
    await until(()=>el("weekly-report").open,"未从日志进入周报");
    click("report-choose");
    await until(()=>photosFor("r1").length===count && !photosFor("r1")[0].disabled,"关联记录的图片未就绪");
  }
  function closeReport() { click("report-close"); click("journal-close"); }
  function choose(id,index) {
    const box=photosFor(id)[index];
    const details=box.closest("details");
    if (details && !details.open) details.querySelector("summary").click();
    check(!box.disabled,"选图入口不可操作");
    box.click();
  }
  // Intercept the download only at its final browser boundary, after the actual serializer ran.
  async function exported() {
    let captured;
    const normalClick=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function() {
      if (this.download && this.href.startsWith("blob:")) {
        captured={name:this.download,data:fetch(this.href).then(r=>r.blob())};
      } else normalClick.call(this);
    };
    try {
      click("report-export");
      await until(()=>captured,"未收到真正的下载内容："+el("report-status").textContent);
      const blob=await captured.data;
      return {name:captured.name,text:await blob.text(),type:blob.type};
    } finally { HTMLAnchorElement.prototype.click=normalClick; }
  }
  function checkIllustrated(file, expected, firstProgress, secondProgress) {
    check(file.name.endsWith(".html") && file.type.includes("text/html"),"图文导出未生成 HTML 文件");
    const doc = new DOMParser().parseFromString(file.text,"text/html");
    const images=[...doc.body.querySelectorAll("img")];
    check(images.length===expected.length && images.every((img,i)=>img.getAttribute("src")===expected[i].data),
      "输出的原图、数量、顺序与勾选不一致");
    check(!file.text.includes(green.data) && !file.text.includes(gold.data),"一个未勾选的原图被写入导出");
    check(!doc.querySelector("script[data-injected]"),"手工编辑的标记被当作脚本导出");
    if (!secondProgress) return;
    const walker=doc.createTreeWalker(doc.body,NodeFilter.SHOW_TEXT);
    let a,b,line;
    while ((line=walker.nextNode())) {
      if (line.data.includes(firstProgress)) a=line;
      if (line.data.includes(secondProgress)) b=line;
    }
    const before=(left,right)=>!!(left.compareDocumentPosition(right)&Node.DOCUMENT_POSITION_FOLLOWING);
    check(a && b && before(a,images[0]) && before(images[0],b) && before(b,images[1]),
      "图片没有紧跟各自的工作记录");
  }

  await until(()=>!el("file-open").disabled,"未启动编辑器");
  await importGraph();
  await openReport(3);
  check(!photosFor("old").length && !photosFor("r3").length,"无关联星点或其他周的记录出现了选图项");
  check(photosFor("r2").length===3 && !el("report-records").querySelector(".report-photo-check:checked"),
    "图片没有按记录提供或默认已经勾选");
  const plain=await exported();
  check(plain.name.endsWith(".md") && plain.text.includes(first) && !plain.text.includes(red.data),"未配图的原 Markdown 导出失效");
  choose("r1",0); choose("r2",1);
  check(!photosFor("r2")[0].checked,"同一星点的两条记录串用了选择状态");
  checkIllustrated(await exported(),[red,blue],first,second);

  el("report-mode").value="brief";
  el("report-mode").dispatchEvent(new Event("change",{bubbles:true}));
  checkIllustrated(await exported(),[red,blue],first,second);
  const originalText=el("report-text").value;
  const firstMarker=originalText.split("\n").find(line=>line.includes("](配图/") && line.includes("#r1)"));
  check(firstMarker,"生成的正文未给第一条工作记录保留配图位置");
  const edited=originalText.replace(first,editedFirst)+'\n\n自述：<script data-injected>1<'+'/script>';
  el("report-text").value=edited;el("report-text").dispatchEvent(new Event("input",{bubbles:true}));
  const reportDrafts=Object.keys(localStorage).filter(k=>k.startsWith("atlas.weekly-report."))
    .map(k=>localStorage.getItem(k));
  check(reportDrafts.some(s=>s.includes(editedFirst)) && reportDrafts.every(s=>!s.includes("data:image/")),
    "配图草稿未保存正文，或把原图拷贝进了草稿");
  closeReport();
  await openReport(3);
  check(el("report-text").value===edited && photosFor("r1")[0].checked && photosFor("r2")[1].checked,
    "重新打开未恢复用户正文及逐记录图片");
  checkIllustrated(await exported(),[red,blue],editedFirst,second);
  // Removing a figure in the editable text must win over the original picker selection.
  el("report-text").value=edited.replace(firstMarker,"");
  el("report-text").dispatchEvent(new Event("input",{bubbles:true}));
  checkIllustrated(await exported(),[blue]);
  choose("r1",0);
  choose("r1",0);
  check(!el("report-insert").hidden && el("report-export").disabled,"改写过的记录未提供可核对的配图位置");
  const cursor=el("report-text").value.indexOf(editedFirst)+editedFirst.length;
  el("report-text").setSelectionRange(cursor,cursor);
  click("report-insert");
  check(el("report-text").value.includes("自述："),"指定行配图覆盖了正文中的手工小结");
  checkIllustrated(await exported(),[red,blue],editedFirst,second);
  el("report-text").value=edited;
  el("report-text").dispatchEvent(new Event("input",{bubbles:true}));
  el("report-records").querySelector('.report-record-check[value="r2"]').click();
  check(!el("report-changes").hidden && el("report-text").value===edited,"改变记录选择覆盖了手改正文");
  click("report-regenerate");
  const onlyFirst=await exported();
  checkIllustrated(onlyFirst,[red]);
  check(!onlyFirst.text.includes(second) && !onlyFirst.text.includes(blue.data),"取消记录后其文字或照片仍然被导出");
  closeReport();

  // Move the selected red photo through the album controls, keeping the identically named blue photo.
  const taskStar = document.querySelector('.star-point[data-node-id="task"]');
  taskStar.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
  el("gallery").querySelector(".thumb").click();
  click("organize-photos");
  click("move-photo-later");
  click("move-photo-later");
  check(el("large-image").src===red.data && el("image-position").textContent.trim()==="3 / 3",
    "移动同名图片后，相册未保留刚移动的原图");
  click("close-image");
  await until(()=>document.activeElement===el("gallery").querySelectorAll(".thumb")[2],"阅读卡未聚焦刚移动的原图");
  click("reader-close");
  await openReport(3);
  check(photosFor("r1")[2].checked && !photosFor("r1")[0].checked,"重排后同名照片互换或选择丢失");
  checkIllustrated(await exported(),[red]); closeReport();
  graph.nodes[0].images=[blue,green];
  await importGraph(); await openReport(2);
  check(photosFor("r1").every(box=>!box.checked),"删图后同名图片被自动选中");
  const removed=await exported();
  check(!removed.text.includes(red.data) && !removed.text.includes(blue.data),"删图后旧图仍被内嵌或换成同名图片");
  choose("r1",0);
  checkIllustrated(await exported(),[blue]);
  closeReport();
  click("library-open");
  await until(()=>el("library-box").open && !el("library-create").disabled,"未打开星图库");
  click("library-create");el("library-name").value="另一个工作课题";
  el("library-name").dispatchEvent(new Event("input",{bubbles:true}));click("library-submit");
  await until(()=>el("active-map-name").textContent==="另一个工作课题" && !el("library-box").open,"未创建新课题");
  await importGraph();await openReport(2);
  check(!el("report-records").querySelector(".report-photo-check:checked"),"不同课题中的同编号工作记录串用了原来的配图选择");
  choose("r1",0);
  el("report-text").value+="\n手工小结：需要下周确认。";
  el("report-text").dispatchEvent(new Event("input",{bubbles:true}));
  closeReport();
  graph.journal[0].nodeId="elsewhere";
  await importGraph();await openReport(1);
  if (!el("report-changes").hidden) click("report-keep");
  const relinked=await exported();
  check(relinked.text.includes("手工小结：需要下周确认。") && !relinked.text.includes(blue.data) && !relinked.text.includes(gold.data),
    "记录改关联后仍沿旧草稿带出了其他星点的照片");
}

testEditor("weekly report pictures stay with each selected entry across edits, draft restoration and download",verifyReportPhotos);
