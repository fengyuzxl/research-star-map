"use strict";

const byId = id => document.getElementById(id);
const appHost = window.chrome?.webview;
const reader = byId("node-reader");
const photoViewer = window.atlasPhotos.createViewer(byId("lightbox"));
const sample = {
  nodes: [
    {id:"req", title:"本周任务", x:-100, y:0, body:"写下这周想完成的一件事。\n\n点「编辑」，把这颗星改成你自己的任务。例如「周五前交出汇报初稿」。",
      sourceLabel:"", source:"", images:[]},
    {id:"p3", title:"记录今天的进展", x:125, y:-110, body:"做完一件事，就在工作日志里记一句。\n\n例如「汇总了三条反馈，明天确认第一条的负责人」。将记录关联到对应任务，之后点开星点就能回看。",
      sourceLabel:"", source:"", images:[]},
    {id:"p2", title:"整理本周汇报", x:125, y:110, body:"从本周日志里选出值得汇报的进展。\n\n写清已经交付了什么、还有什么要跟进，再列出下周准备做的第一件事。",
      sourceLabel:"", source:"", images:[]}
  ],
  edges:[{from:"req",to:"p3"},{from:"req",to:"p2"}]
};
let model, selected, editing = false, library, activeMapId, activeMapName, revision = 0;
let latestWrite = Promise.resolve(true), saveTicket = 0, dirty = false, loadFailed = false, conflicting = false;
const past = [], future = [], reads = new Set();
const chosen = () => model?.nodes.find(n => n.id === selected);
const titleOf = n => n.title.trim() || "未命名星点";
const hint = text => { byId("hint").textContent = text; };
const status = (text, warning = false) => {
  byId("saved").textContent = text;
  byId("saved").classList.toggle("warn", warning);
};

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("research-star-map", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("maps");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
async function writeMap(snapshot, previous) {
  try {
    revision = await library.save(activeMapId,revision,snapshot,previous);
  } catch (error) {
    if (error.code === "conflict") conflicting = true;
    throw error;
  }
}
function save() {
  dirty = true;
  const ticket = ++saveTicket;
  status("保存中…");
  latestWrite = latestWrite.then(async () => {
    if (ticket !== saveTicket) return true;
    try {
      if (conflicting) throw Error("星图已在另一窗口修改");
      await writeMap(model);
      if (ticket === saveTicket) { dirty = false; status("已保存在本机"); }
      return true;
    } catch (error) {
      status("尚未保存", true);
      hint(conflicting ? "另一窗口已保存新版本。请先从「文件」导出当前图，再重新打开。" : "本机保存失败。请检查磁盘空间，点击右上角重试。");
      return false;
    }
  });
  return latestWrite;
}
function noteHistory() {
  past.push(model);
  if (past.length > 36) past.shift();
  future.length = 0;
}
function historyButtons() {
  byId("undo").disabled = !past.length;
  byId("redo").disabled = !future.length;
}
function setModel(next, history = true) {
  if (history) noteHistory();
  model = next;
  historyButtons();
  save();
}
function changeNode(id, changes, history = true) {
  setModel({...model,nodes:model.nodes.map(n => n.id === id ? {...n,...changes} : n)}, history);
}
function stepHistory(back) {
  const src = back ? past : future;
  const dest = back ? future : past;
  if (!src.length) return;
  dest.push(model);
  setModel(src.pop(), false);
  if (!chosen()) selected = model.nodes[0]?.id ?? null;
  editing = false;
  graph.cancel();
  refresh();
}
function button(text, action, name) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  if (name) b.setAttribute("aria-label", name);
  b.onclick = action;
  return b;
}
function sourceURL(value) {
  let url = value.trim();
  if (!url) return null;
  if (/^[a-z]:[\\/]/i.test(url)) {
    const path = url.replaceAll("\\","/").split("/");
    url = "file:///" + path.shift() + "/" + path.map(encodeURIComponent).join("/");
  }
  try {
    const u = new URL(url);
    if (u.protocol === "file:" && !u.hostname) return u;
    if (["https:","http:"].includes(u.protocol) && !u.username && !u.password) return u;
  } catch {}
  return null;
}
function drawSource(n) {
  const target = byId("source-view");
  target.replaceChildren();
  const url = sourceURL(n.source);
  if (!url) {
    target.className = "muted";
    target.textContent = n.source ? "可在编辑中修改链接或本地文件路径" : n.sourceLabel || "";
    return;
  }
  target.className = "";
  const link = document.createElement("a");
  link.href = url.href; link.target = "_blank"; link.rel = "noopener noreferrer";
  link.className = "source-link";
  link.textContent = n.sourceLabel.trim() || n.source;
  link.title = n.source;
  if (appHost) link.onclick = ev => {
    ev.preventDefault();
    appHost.postMessage({type:"openSource",url:url.href});
  };
  target.append(link);
}
function savePhotoOrder(id, images) {
  changeNode(id,{images});
  graph.update(model,selected);
  if (reader.open && selected === id) drawGallery(chosen());
  return images;
}
function removePhoto(id, index, expected) {
  const owner = model.nodes.find(node => node.id === id);
  if (!owner || !expected || owner.images[index] !== expected) return null;
  return savePhotoOrder(id,owner.images.filter((_, i) => i !== index));
}
function openPhotos(node, index, onClose) {
  const mapId = activeMapId;
  let orderChanged = false;
  photoViewer.open(node,index,at => onClose(at,orderChanged),(at,photo) => {
    if (activeMapId !== mapId) return null;
    const before = model;
    const remaining = removePhoto(node.id,at,photo);
    if (!remaining) return null;
    const after = model;
    return {images:remaining, undo() {
      if (activeMapId !== mapId) return null;
      const owner = model.nodes.find(n => n.id === node.id);
      if (!owner) return null;
      if (model === after && past.at(-1) === before) {
        // Use the same history step as the toolbar, leaving the reader open.
        future.push(model);
        setModel(past.pop(), false);
      } else {
        // A pending upload may have finished while the undo button was visible.
        const images = owner.images.slice();
        const next = images.indexOf(remaining[at]);
        images.splice(next < 0 ? Math.min(at,images.length) : next,0,photo);
        changeNode(owner.id,{images});
      }
      graph.update(model,selected);
      if (reader.open && selected === node.id) drawGallery(chosen());
      const images = model.nodes.find(n => n.id === node.id).images;
      return {images, index:images.indexOf(photo)};
    }};
  },(from,to,photo) => {
    if (activeMapId !== mapId) return null;
    const images = model.nodes.find(n => n.id === node.id)?.images;
    if (!images || !photo || !Number.isInteger(from) || images[from] !== photo ||
        !Number.isInteger(to) || to < 0 || to >= images.length) return null;
    if (from === to) return images;
    const next = images.slice();
    next.splice(from,1);
    next.splice(to,0,photo);
    savePhotoOrder(node.id,next);
    orderChanged = true;
    graph.showPhotoPreview(node.id,0);
    return next;
  });
}
function drawGallery(n) {
  const gallery = byId("gallery");
  gallery.replaceChildren();
  n.images.forEach((image,index) => {
    const cell = document.createElement("div");
    const thumb = button("", () => openPhotos(n,index,(at = index) => {
      const thumbs = gallery.querySelectorAll(".thumb");
      const target = thumb.isConnected ? thumb : thumbs[Math.min(at,thumbs.length - 1)];
      (target || byId("pick-image")).focus({preventScroll:true});
    }), "查看图片 " + image.name);
    thumb.className = "thumb";
    const img = new Image();
    img.alt = image.name; img.src = image.data;
    thumb.append(img); cell.append(thumb);
    if (editing) {
      const remove = button("移除图片", () => removePhoto(n.id,index,image));
      remove.className = "image-remove"; cell.append(remove);
    }
    gallery.append(cell);
  });
  byId("image-tip").hidden = !!n.images.length;
}
function showDetails() {
  const n = chosen();
  byId("no-selection").hidden = !!n;
  byId("details").hidden = !n;
  if (!n) { if (reader.open) reader.close(); return; }
  byId("title-view").textContent = titleOf(n);
  byId("body-view").textContent = n.body || "尚未填写笔记";
  byId("body-view").classList.toggle("muted", !n.body);
  byId("node-title").value = n.title;
  const intro = window.atlasNodeIntro.text(n);
  byId("intro-view").textContent = intro;
  byId("intro-view").hidden = editing || !intro || (!n.intro?.trim() && n.body.trimStart().startsWith(intro));
  byId("node-intro").value = n.intro || "";
  byId("node-intro").placeholder = window.atlasNodeIntro.fromNote(n.body) || "留空时取笔记首句";
  byId("intro-edit").hidden = !editing;
  byId("node-body").value = n.body;
  byId("source-label").value = n.sourceLabel;
  byId("source-url").value = n.source;
  byId("legacy-source").hidden = !(n.source?.trim() || n.sourceLabel?.trim());
  for (const id of ["title-view","body-view","source-view"]) byId(id).hidden = editing;
  for (const id of ["node-title","node-body","source-edit","delete-node"]) byId(id).hidden = !editing;
  byId("edit").textContent = editing ? "完成" : "编辑";
  drawSource(n); drawGallery(n);
  const list = byId("neighbors");
  list.replaceChildren();
  for (const e of model.edges) {
    if (e.from !== n.id && e.to !== n.id) continue;
    const peer = model.nodes.find(p => p.id === (e.from === n.id ? e.to : e.from));
    if (!peer) continue;
    const row = document.createElement("div");
    row.className = "neighbor";
    row.append(button(titleOf(peer),() => { openNode(peer.id); graph.focus(peer.id); }));
    if (editing) row.append(button("断开",() => {
      setModel({...model,edges:model.edges.filter(item => item !== e)});
      refresh();
    },"断开与"+titleOf(peer)+"的连接"));
    list.append(row);
  }
  if (!list.childElementCount) {
    const text = document.createElement("span");
    text.className = "muted"; text.textContent = "尚无连线"; list.append(text);
  }
}
function refresh() {
  graph.update(model,selected);
  byId("counts").textContent = model.nodes.length+" 星点 · "+model.edges.length+" 连线";
  updateLastNext();
  showDetails();
}
function updateLastNext() {
  let last;
  for (const entry of model.journal || []) {
    if (entry.next.trim() && (!last || entry.date >= last.date)) last=entry;
  }
  byId("last-next").hidden=!last;
  byId("last-next-preview").textContent=last?.next || "";
  byId("last-next-text").textContent=last?.next || "";
  byId("last-next-date").textContent=last?.date || "";
  byId("last-next-date").dateTime=last?.date || "";
}
function openNode(id, edit = false) {
  byId("legacy-source").open = false;
  selected = id; editing = edit; refresh();
  if (!chosen()) return;
  if (!reader.open) reader.showModal();
  reader.scrollTop = 0;
  if (edit) {
    byId("node-title").focus();
    byId("node-title").select();
  } else {
    byId("reader-close").focus({preventScroll:true});
  }
}
byId("reader-close").onclick = () => reader.close();
reader.addEventListener("close", () => {
  if (reader.open) return;
  editing = false;
  if (document.querySelector("dialog[open]")) return;
  const star = selected && byId("graph").querySelector('[data-node-id="'+CSS.escape(selected)+'"]');
  (star || byId("graph")).focus({preventScroll:true});
});
function setToolDisplay(mode) {
  for (const id of ["select","add","link"]) byId(id).setAttribute("aria-pressed",String(id===mode));
  hint({select:"双击空白处添加星点",add:"点击画布空白处放置星点",link:"依次点击两颗星建立连线"}[mode]);
}
const graph = window.createStarGraph(byId("graph"),{
  select:openNode, hint, mode:setToolDisplay,
  photos(id,index) {
    selected = id;
    graph.update(model,selected);
    openPhotos(chosen(),index,(at,orderChanged) => {
      graph.showPhotoPreview(id,orderChanged ? 0 : at);
      const svg = byId("graph");
      const selector = '[data-photo-node-id="'+CSS.escape(id)+'"]';
      const zoom = svg.querySelector(".star-photo-zoom"+selector);
      const photo = svg.querySelector(".star-photos"+selector);
      const star = svg.querySelector('.star-point[data-node-id="'+CSS.escape(id)+'"]');
      (zoom?.getClientRects().length ? zoom : photo || star || svg).focus({preventScroll:true});
    });
  },
  move(id,x,y) { changeNode(id,{x,y}); graph.update(model,selected); },
  add(x,y) {
    const id = crypto.randomUUID();
    const n = {id,title:"新星点",x,y,body:"",source:"",sourceLabel:"",images:[]};
    setModel({...model,nodes:[...model.nodes,n]});
    openNode(id,true);
  },
  link(from,to) {
    setModel({...model,edges:[...model.edges,{from,to}]});
    refresh(); hint("已建立连线");
  }
});

for (const tool of ["select","add","link"]) byId(tool).onclick = () => {
  if (tool === "link" && model.nodes.length < 2) {hint("请先添加两颗星");return;}
  graph.setMode(tool); setToolDisplay(tool);
};
byId("out").onclick = () => graph.zoomBy(.8);
byId("in").onclick = () => graph.zoomBy(1.25);
byId("fit").onclick = () => graph.fit();
byId("edit").onclick = () => {
  editing = !editing;
  showDetails();
  if (editing) byId("node-title").focus();
};
for (const [id,field] of [["node-title","title"],["node-intro","intro"],["node-body","body"],["source-url","source"],["source-label","sourceLabel"]]) {
  const input = byId(id);
  let first = true;
  input.onfocus = () => {first=true;};
  input.oninput = () => {
    if (!chosen()) return;
    changeNode(selected,{[field]:input.value},first);
    first=false;
    if (field==="body") byId("node-intro").placeholder = window.atlasNodeIntro.fromNote(input.value) || "留空时取笔记首句";
    if (field==="title" || field==="intro" || (field==="body" && !chosen().intro?.trim())) graph.update(model,selected);
  };
}
byId("undo").onclick = () => stepHistory(true);
byId("redo").onclick = () => stepHistory(false);
byId("saved").onclick = () => {
  if (loadFailed) location.reload();
  else if (dirty) save();
  else hint("星图已保存到当前 Windows 用户的本机数据目录");
};
byId("delete-node").onclick = () => { byId("confirm-delete").returnValue="cancel"; byId("confirm-delete").showModal(); };
byId("confirm-delete").onclose = () => {
  if (byId("confirm-delete").returnValue !== "delete" || !chosen()) return;
  const id = selected;
  const next={...model,nodes:model.nodes.filter(n=>n.id!==id),edges:model.edges.filter(e=>e.from!==id&&e.to!==id)};
  if (model.journal) next.journal=model.journal.map(entry=>entry.nodeId===id?{...entry,nodeId:null}:entry);
  setModel(next);
  reader.close();
  selected = model.nodes[0]?.id ?? null; editing=false; refresh(); graph.fit();
};
async function attachFiles(id,files) {
  const attachments=[];
  let rejected=0;
  for (const file of files) {
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/i.test(file.type)) {rejected++;continue;}
    try {
      const data = await new Promise((resolve,reject) => {
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(file);
      });
      const img = new Image();
      img.src = data; await img.decode();
      attachments.push({name:file.name || "粘贴的图片",data});
    } catch {rejected++;}
  }
  const owner=model.nodes.find(n=>n.id===id);
  if (owner && attachments.length) {
    changeNode(id,{images:[...owner.images,...attachments]});
    graph.update(model,selected);
    if (selected===id) drawGallery(chosen());
  }
  hint(rejected ? "有图片无法读取。可使用 PNG、JPEG、WebP、GIF 或 BMP。" : "图片已添加");
}
function addImages(files) {
  if (!chosen() || !files.length) return;
  const reading = attachFiles(selected,Array.from(files));
  reads.add(reading); reading.finally(()=>reads.delete(reading));
}
byId("pick-image").onclick=()=>byId("image-input").click();
byId("image-input").onchange=e=>{addImages(e.target.files);e.target.value="";};
document.addEventListener("paste",ev=>{
  if (document.querySelector("dialog[open]:not(#node-reader)")) return;
  const images=Array.from(ev.clipboardData?.files || []).filter(f=>f.type.startsWith("image/"));
  if (chosen() && images.length) {ev.preventDefault();addImages(images);}
});
document.addEventListener("keydown",ev=>{
  if (!model || ev.target.matches("input,textarea") || document.querySelector("dialog[open]:not(#node-reader)")) return;
  if (ev.key==="Escape" && reader.open) return;
  if (ev.key==="Escape") graph.cancel();
  if ((ev.ctrlKey||ev.metaKey) && ["z","y"].includes(ev.key.toLowerCase())) {
    ev.preventDefault(); stepHistory(ev.key.toLowerCase()==="z"&&!ev.shiftKey);
  }
});
appHost?.addEventListener("message",async ({data})=>{
  if (data?.type==="requestClose") {
    await Promise.allSettled([...reads]);
    await latestWrite;
    if (activeOperation) await activeOperation.catch(()=>{});
    if (dirty && !conflicting) await save();
    appHost.postMessage({type:"closeReady",ok:!dirty});
  }
});
let activeOperation;
async function afterEdits(action, requireSaved) {
  if (activeOperation) throw Error("星图正在保存或切换，请稍候。");
  activeOperation = (async () => {
    await Promise.allSettled([...reads]);
    await latestWrite;
    if (conflicting) throw Error("另一窗口已修改星图，请先备份当前内容并重新打开。");
    if (requireSaved && dirty && !(await save())) throw Error("当前图还有未保存的改动。请先导出备份或重试保存。");
    return action();
  })();
  try { return await activeOperation; }
  finally { activeOperation=null; }
}
function replaceMap(next) {
  return afterEdits(async () => {
    await writeMap(next,model);
    noteHistory();
    graph.resetPhotoPreviews();
    model=next;dirty=false;status("已保存在本机");
    selected=model.nodes[0]?.id ?? null;editing=false;
    graph.cancel();historyButtons();refresh();graph.fit();
  },false);
}
function editJournal(update) {
  return afterEdits(async () => {
    const next={...model,journal:update(model.journal || [])};
    await writeMap(next);
    noteHistory();model=next;
    dirty=false;historyButtons();updateLastNext();status("已保存在本机");
  },true);
}
function saveJournalEntry(input) {
  return editJournal(entries => {
    const entry=window.atlasJournalData.validateEntry(input,model.nodes);
    return entries.some(item=>item.id===entry.id)
      ? entries.map(item=>item.id===entry.id?entry:item)
      : [...entries,entry];
  });
}
function removeJournalEntry(id) {
  return editJournal(entries => {
    if (!entries.some(entry=>entry.id===id)) throw Error("这条日志已移除，请重新打开工作日志。");
    return entries.filter(entry=>entry.id!==id);
  });
}
function showLibraryMap(entry) {
  if (reader.open) reader.close();
  byId("last-next").open = false;
  graph.resetPhotoPreviews();
  activeMapId = entry.activeId;
  activeMapName = entry.items.find(item => item.id === activeMapId).name;
  revision = entry.revision;
  model = entry.graph ?? sample;
  selected = model.nodes[0]?.id ?? null;
  dirty=false; editing=false; conflicting=false;
  past.length=0; future.length=0;
  graph.cancel();historyButtons();refresh();graph.fit(false);
  status("已保存在本机");
}
function openLibraryMap(operation) {
  return afterEdits(async () => {
    const entry = await operation();
    showLibraryMap(entry);
    return entry;
  },true);
}
async function start() {
  document.querySelector("main").inert = true;
  document.querySelector(".dock").inert = true;
  try {
    library = window.createAtlasLibrary(await openDB());
    const entry = await library.open();
    showLibraryMap(entry);
    if (!entry.graph) await save();
    const locate=id=>{graph.cancel();openNode(id);graph.focus(id);};
    window.setupAtlasWorkspace({
      current:()=>model,
      snapshot:async()=>{await Promise.allSettled([...reads]);return model;},
      locate,
      name:()=>activeMapName,previous:()=>library.previous(activeMapId),replace:replaceMap,hint
    });
    const journal = window.setupAtlasJournal({
      current:()=>model,name:()=>activeMapName,mapId:()=>activeMapId,
      selected:()=>selected,save:saveJournalEntry,remove:removeJournalEntry,locate,hint
    });
    const quickLog = byId("quick-log");
    quickLog.disabled = false;
    quickLog.onclick = () => journal.quickAdd(quickLog);
    window.setupAtlasLibraryUI({
      list:()=>library.list(),
      create:name=>openLibraryMap(()=>library.create(name,activeMapId)),
      switchTo:id=>openLibraryMap(()=>library.switchTo(id,activeMapId)),
      rename:name=>afterEdits(async()=>{
        const items=await library.rename(activeMapId,name);
        activeMapName=items.find(item=>item.id===activeMapId).name;
      },true),
      hint
    });
    document.querySelector("main").inert = false;
    document.querySelector(".dock").inert = false;
    appHost?.postMessage({type:"editorReady"});
  } catch {
    loadFailed=true;status("读取失败 · 重试",true);
    hint("无法读取星图。请点击右上角重试。");
  }
}
start();

