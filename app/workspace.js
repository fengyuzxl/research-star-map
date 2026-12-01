"use strict";

window.setupAtlasWorkspace = function setupAtlasWorkspace(editor) {
  const el = id => document.getElementById(id);
  const search = el("search-box"), files = el("files-box"), confirm = el("replace-box");
  let busy = false, activeIndex = -1, selectedFileGeneration = 0;
  let pendingGraph = null, checkpointAvailable = false;
  const setFileStatus = (message, error=false) => {
    el("file-status").textContent = message;
    el("file-status").classList.toggle("operation-error",error);
  };
  const nameOf = node => node.title.trim() || "未命名星点";
  const simplify = value => value.normalize("NFKC").toLocaleLowerCase().trim();
  const openSearch = () => {
    if (document.querySelector("dialog[open]")) return;
    el("search-query").value = "";
    listMatches();search.showModal();el("search-query").focus();
  };
  function listMatches() {
    const terms = simplify(el("search-query").value).split(/\s+/).filter(Boolean);
    const found = [];
    for (const node of editor.current().nodes) {
      const raw = [nameOf(node), node.intro || "", node.body, node.sourceLabel, node.source];
      const fields = raw.map(simplify);
      if (!terms.every(term=>fields.some(f=>f.includes(term)))) continue;
      const fieldIndex = terms.length ? fields.findIndex(f=>terms.some(term=>f.includes(term))) : 0;
      found.push({node,fieldIndex,raw});
    }
    if (terms.length) found.sort((a,b)=>a.fieldIndex-b.fieldIndex);
    const list=el("matches");list.replaceChildren();activeIndex=-1;
    const limit=60;
    el("search-count").textContent = !found.length ? "没有匹配的星点" :
      found.length>limit ? "共 "+found.length+" 颗，显示前 "+limit+" 颗，可继续输入缩小范围" : found.length+" 颗星点";
    for (const {node,fieldIndex,raw} of found.slice(0,limit)) {
      const result=document.createElement("button");
      const name=document.createElement("strong");
      name.textContent=nameOf(node);result.append(name);
      const details=fieldIndex>0 ? raw[fieldIndex] : window.atlasNodeIntro.text(node) || node.sourceLabel;
      if (details) {
        const line=details.replace(/\s+/g," ").trim();
        const matchAt = terms.length ? simplify(line).indexOf(terms.find(t=>simplify(line).includes(t)) || "") : 0;
        const start=Math.max(0,matchAt-18);
        const label=document.createElement("small");
        label.textContent=(start?"…":"")+line.slice(start,start+94)+(line.length>start+94?"…":"");
        result.append(label);
      }
      result.onclick=()=>{search.close();editor.locate(node.id);editor.hint("已定位到「"+nameOf(node)+"」");};
      list.append(result);
    }
  }
  el("search-query").oninput=listMatches;
  search.addEventListener("keydown",ev=>{
    if(ev.isComposing || ev.keyCode===229) return;
    const buttons=Array.from(el("matches").querySelectorAll("button"));
    if (!buttons.length) return;
    if (ev.key==="Enter" && ev.target===el("search-query")) {
      ev.preventDefault();buttons[0].click();
    } else if (["ArrowUp","ArrowDown"].includes(ev.key) && (ev.target===el("search-query")||buttons.includes(ev.target))) {
      ev.preventDefault();
      activeIndex=buttons.indexOf(document.activeElement);
      activeIndex=activeIndex<0 ? (ev.key==="ArrowDown"?0:buttons.length-1) :
        (activeIndex+(ev.key==="ArrowDown"?1:-1)+buttons.length)%buttons.length;
      buttons[activeIndex].focus();
    }
  });
  el("search-open").disabled=false;el("search-open").onclick=openSearch;
  document.addEventListener("keydown",ev=>{
    if ((ev.ctrlKey||ev.metaKey) && ev.key.toLowerCase()==="k") {
      ev.preventDefault();openSearch();
    }
  });
  function controls() {
    for (const id of ["import-backup","export-backup","export-png","new-map","previous-map"]) el(id).disabled=busy;
    el("export-png").disabled=busy || !editor.current().nodes.length;
    el("new-map").disabled=busy || !(editor.current().nodes.length || editor.current().journal?.length);
    el("previous-map").disabled=busy || !checkpointAvailable;
    files.querySelector("[data-close]").disabled=busy;
  }
  async function action(fn) {
    if (busy) return;
    busy=true;controls();setFileStatus("处理中…");
    try { await fn(); }
    catch (error) {setFileStatus(error?.message || "操作失败，当前星图已保留。",true);}
    finally {busy=false;controls();}
  }
  async function updateCheckpoint() {
    const record=await editor.previous();
    checkpointAvailable=!!record?.graph;
    el("previous-info").textContent=record?.graph
      ? new Date(record.created).toLocaleString()+" · "+describe(record.graph) : "暂无恢复点";
    controls();
  }
  el("file-open").disabled=false;
  el("file-open").onclick=()=>{
    if (document.querySelector("dialog[open]")) return;
    el("files-title").textContent="星图文件 · "+editor.name();
    checkpointAvailable=false;el("previous-info").textContent="正在读取本图的恢复点…";
    setFileStatus("");controls();files.showModal();
    updateCheckpoint().catch(()=>setFileStatus("读取恢复点失败，仍可导出当前星图。",true));
  };
  el("export-backup").onclick=()=>action(async()=>{
    const done=await window.atlasBackup.exportGraph(await editor.snapshot(),editor.name());
    setFileStatus(done?"已导出可编辑备份。":"已取消导出。");
  });
  el("export-png").onclick=()=>action(async()=>{
    const snapshot=await editor.snapshot();
    const blob=await window.renderAtlasPNG(snapshot,editor.name());
    const done=await window.atlasBackup.savePNG(blob,editor.name());
    setFileStatus(done?"已导出全图 PNG。":"已取消导出。");
  });
  function describe(graph) {
    return graph.nodes.length+" 颗星、"+graph.edges.length+" 条连线、"+(graph.journal?.length || 0)+" 条日志";
  }
  function propose(next, title, detail) {
    pendingGraph=next;
    el("replace-title").textContent=title;
    el("replace-info").textContent=detail;
    el("confirm-replace").textContent=title.startsWith("清空")?"确认清空":"确认替换";
    setFileStatus("");confirm.returnValue="cancel";confirm.showModal();
  }
  el("import-backup").onclick=()=>el("backup-file").click();
  el("backup-file").onchange=ev=>{
    const file=ev.target.files[0];
    ev.target.value="";
    if (!file) return;
    const generation=++selectedFileGeneration;
    action(async()=>{
      const next=await window.atlasBackup.importFile(file);
      if (generation!==selectedFileGeneration || !files.open) return;
      propose(next,"打开这个备份？","「"+file.name+"」中有 "+describe(next)+"。当前课题有 "+describe(editor.current())+"，将一起替换。");
    });
  };
  el("new-map").onclick=()=>propose({nodes:[],edges:[]},"清空当前星图？","将清空「"+editor.name()+"」的 "+describe(editor.current())+"。要另外建图，请打开「星图库」。");
  el("previous-map").onclick=()=>action(async()=>{
    const record=await editor.previous();
    if (!record?.graph) throw Error("没有可以找回的星图。");
    propose(record.graph,"恢复上次替换前的星图？","恢复点中有 "+describe(record.graph)+"，将替换当前的 "+describe(editor.current())+"。");
  });
  confirm.addEventListener("close",()=>{
    const next=pendingGraph;
    pendingGraph=null;
    if (confirm.returnValue!=="replace" || !next) return;
    action(async()=>{
      await editor.replace(next);
      await updateCheckpoint();
      files.close();
      editor.hint(next.nodes.length || next.journal?.length?"已打开，可以撤销或从文件菜单找回原图。":"现在是空白星图，双击画布添加第一颗星。");
    });
  });
  files.addEventListener("cancel",ev=>{if(busy)ev.preventDefault();});
  files.addEventListener("close",()=>{selectedFileGeneration++;});
  el("help-open").onclick=()=>el("help-box").showModal();
  document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>b.closest("dialog").close());
};

