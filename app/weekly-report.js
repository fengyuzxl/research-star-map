"use strict";

window.setupAtlasWeeklyReport = function setupAtlasWeeklyReport() {
  const dialog=document.createElement("dialog");
  dialog.id="weekly-report";
  dialog.className="work-dialog";
  dialog.setAttribute("aria-labelledby","report-title");
  dialog.innerHTML=`
    <header class="dialog-head journal-head">
      <div><small id="report-period"></small><h2 id="report-title">周任务汇报</h2></div>
      <button type="button" id="report-close" aria-label="关闭周报">×</button>
    </header>
    <div class="report-toolbar">
      <label>版式 <select id="report-mode"><option value="daily">按日明细</option><option value="brief">简明版</option></select></label>
      <button id="report-choose" aria-expanded="false" aria-controls="report-options">记录与配图</button>
    </div>
    <fieldset id="report-options" hidden><legend>纳入周报的记录和照片</legend><div id="report-records"></div></fieldset>
    <div id="report-changes" hidden>
      <p id="report-change-help">已保留你编辑的正文。要用所选记录重新生成吗？</p>
      <button id="report-insert" hidden>在光标所在行下方配图</button>
      <button id="report-regenerate">重新生成并替换正文</button><button id="report-keep">保留改稿</button>
    </div>
    <label for="report-text" class="report-text-label">周报正文</label>
    <textarea id="report-text" rows="12" spellcheck="false"></textarea>
    <div class="report-actions">
      <button id="report-copy" class="journal-primary">复制正文</button>
      <button id="report-export">导出 Markdown</button>
    </div>
    <p id="report-status" role="status" aria-live="polite"></p>`;
  document.body.append(dialog);
  const el=id=>dialog.querySelector("#"+id);
  const output=el("report-text"), mode=el("report-mode"), records=el("report-records"), status=el("report-status");
  const choose=el("report-choose"), options=el("report-options"), changes=el("report-changes");
  const memory=new Map();
  const photos=window.atlasReportPhotos;
  let week, applied, catalog=new Map(), loading=false, busy=false;
  const key=(id,monday)=>"atlas.weekly-report."+JSON.stringify([id,monday]);
  function read(id,monday) {
    const slot=key(id,monday);
    if (memory.has(slot)) return memory.get(slot);
    try {
      const draft=JSON.parse(localStorage.getItem(slot));
      if (draft && Array.isArray(draft.ids) && ["daily","brief"].includes(draft.mode) &&
          typeof draft.text==="string" && typeof draft.base==="string") return draft;
    } catch {}
    return null;
  }
  function remember() {
    const slot=key(week.mapId,week.monday);
    const custom=output.value!==applied.base || applied.photos.length || applied.mode!=="daily" ||
      applied.ids.length!==week.records.length;
    const draft=custom ? {...applied,text:output.value} : null;
    memory.set(slot,draft);
    try {
      if (draft) localStorage.setItem(slot,JSON.stringify(draft));
      else localStorage.removeItem(slot);
      return true;
    } catch {
      status.textContent="本机暂时无法保存周报草稿。请复制或导出正文。";
      return false;
    }
  }
  function entryBlock(r,layout,index,pictures) {
    const brief=layout==="brief", indent=brief?"   ":"  ";
    const node=week.nodes.find(n=>n.id===r.nodeId);
    const prefix=brief?(index+1)+". ":"- "+(node?"【"+(node.title.trim() || "未命名星点")+"】":"");
    const lines=[prefix+r.progress.trim().replace(/\n/g,"\n"+indent)];
    if (!brief && r.next.trim()) lines.push("  - 下一步："+r.next.trim().replace(/\n/g,"\n    "));
    for (const p of pictures) if (p.entryId===r.id) lines.push(indent+p.line);
    return lines.join("\n");
  }
  function body(selected, layout, pictures) {
    if (!selected.length) return "";
    const lines=["# "+week.name+" · 周任务汇报","",week.monday+" 至 "+week.sunday,""];
    if (layout==="brief") {
      lines.push("## 1. 本周进展","");
      selected.forEach((r,index)=>lines.push(entryBlock(r,layout,index,pictures)));
      const next=Array.from(new Set(selected.map(r=>r.next.trim()).filter(Boolean)));
      if (next.length) {
        lines.push("","## 2. 记录中的下一步","");
        next.forEach((text,index)=>lines.push((index+1)+". "+text.replace(/\n/g,"\n   ")));
      }
    } else {
      let day,dayIndex=0;
      for (const r of selected) {
        if (r.date!==day) {
          if (day) lines.push("");
          day=r.date;
          const weekday = "日一二三四五六"[new Date(day+"T12:00:00").getDay()];
          lines.push("## "+(++dayIndex)+". "+day+"（周"+weekday+"）","");
        }
        lines.push(entryBlock(r,layout,0,pictures));
      }
    }
    return lines.join("\n");
  }
  function selected() {
    const ids=new Set(Array.from(records.querySelectorAll(".report-record-check:checked"),box=>box.value));
    return week.records.filter(r=>ids.has(r.id));
  }
  function checkedPhotos() {
    return Array.from(records.querySelectorAll(".report-photo-check:checked:not(:disabled)"),box=>box.reportPhoto);
  }
  function attachments() {
    return applied.photos.flatMap(p=>{
      if (!week.records.some(row=>row.id===p.entryId && row.nodeId===p.nodeId)) return [];
      const photo=catalog.get(p.nodeId)?.find(candidate=>candidate.key===p.key);
      return photo ? [{...photo,entryId:p.entryId}] : [];
    });
  }
  function updateButtons() {
    el("report-copy").disabled=busy || !changes.hidden || !photos.plainText(output.value).trim();
    el("report-export").disabled=busy || loading || !changes.hidden || !output.value.trim();
    el("report-export").textContent=photos.hasPhotos(output.value,attachments())?"导出图文 HTML":"导出 Markdown";
  }
  function caption() {
    const count=checkedPhotos().length;
    choose.textContent="记录与配图（"+selected().length+"/"+week.records.length+" 条"+(count?" · "+count+" 张":"")+"）";
  }
  function pictureEdits(picked,pictures) {
    if (mode.value!==applied.mode || JSON.stringify(applied.ids)!==JSON.stringify(picked.map(r=>r.id)) ||
        body(picked,mode.value,applied.photos)!==applied.base) return null;
    const old=new Set(applied.photos.map(p=>p.line)), next=new Set(pictures.map(p=>p.line));
    return {added:pictures.filter(p=>!old.has(p.line)),removed:new Set([...old].filter(line=>!next.has(line)))};
  }
  const withoutLines=(text,drop)=>text.split("\n").filter(line=>!drop.has(line.trim())).join("\n");
  // Integrate pictures into recognisable paragraphs without replacing hand-edited prose.
  function withNewPictures(picked,pictures,edits) {
    if (!edits) return null;
    if (!edits.added.length) return withoutLines(output.value,edits.removed);
    let edited="\n"+output.value+"\n";
    for (const [index,row] of picked.entries()) {
      const before="\n"+entryBlock(row,mode.value,index,applied.photos)+"\n";
      const after="\n"+entryBlock(row,mode.value,index,pictures)+"\n";
      if (before===after) continue;
      const at=edited.indexOf(before);
      const original="\n"+applied.base+"\n";
      if (at<0 || edited.indexOf(before,at+1)>=0 || original.indexOf(before)!==original.lastIndexOf(before)) return null;
      edited=edited.slice(0,at)+after+edited.slice(at+before.length);
    }
    return edited.slice(1,-1);
  }
  function sync(force=false) {
    const picked=selected(), pictures=checkedPhotos(), base=body(picked,mode.value,pictures);
    caption();
    const edited=applied && output.value!==applied.base;
    if (edited && base!==applied.base && !force) {
      const edits=pictureEdits(picked,pictures);
      const updated=withNewPictures(picked,pictures,edits);
      if (updated!==null) output.value=updated;
      else {
        changes.hidden=false;
        const owners=new Set(edits?.added.map(p=>p.entryId));
        el("report-insert").hidden=owners.size!==1;
        el("report-change-help").textContent=owners.size===1 ?
          "这条记录已经改写。先点正文中想放图的行，再点下方的配图按钮。" :
          "已保留你编辑的正文。要用所选记录重新生成吗？";
        el("report-regenerate").disabled=!picked.length;
        status.textContent="";
        updateButtons();
        return;
      }
    }
    changes.hidden=true;
    applied={ids:picked.map(r=>r.id),mode:mode.value,base,photos:pictures};
    if (!edited || force) output.value=base;
    status.textContent=picked.length?"":"请至少勾选一条本周记录。";
    remember();
    updateButtons();
  }
  function selectSaved() {
    const ids=new Set(applied.ids);
    mode.value=applied.mode;
    for (const box of records.querySelectorAll(".report-record-check")) box.checked=ids.has(box.value);
    const lines=new Set(applied.photos.map(p=>p.line));
    for (const box of records.querySelectorAll(".report-photo-check")) {
      box.checked=lines.has(box.reportPhoto.line);
      box.disabled=!ids.has(box.dataset.entryId);
    }
    caption();
    changes.hidden=true;
  }
  function expandOptions(expanded) {
    options.hidden=!expanded;
    choose.setAttribute("aria-expanded",String(expanded));
  }
  function attachOptions(row,record) {
    const pictures=catalog.get(record.nodeId);
    if (!pictures?.length) return;
    const list=document.createElement("div");
    list.className="report-photo-list";
    list.setAttribute("role","group");
    list.setAttribute("aria-label","给「"+record.progress+"」配图");
    for (const p of pictures) {
      const label=document.createElement("label"), box=document.createElement("input"), name=document.createElement("span");
      const thumb=new Image();
      thumb.alt="";thumb.loading="lazy";thumb.decoding="async";thumb.src=p.data;
      box.className="report-photo-check";box.type="checkbox";
      box.dataset.entryId=record.id;box.dataset.photoKey=p.key;
      box.reportPhoto={entryId:record.id,nodeId:record.nodeId,key:p.key,line:photos.markdown(p,record.id)};
      name.textContent=p.name;label.title=p.name;
      label.append(box,thumb,name);list.append(label);
    }
    row.append(list);
  }
  function restoreChoices(draft) {
    for (const [i,record] of week.records.entries()) attachOptions(records.children[i],record);
    const available=new Set(Array.from(records.querySelectorAll(".report-photo-check"),box=>box.reportPhoto.line));
    const lost=new Set(applied.photos.filter(p=>!available.has(p.line) ||
      !week.records.some(r=>r.id===p.entryId && r.nodeId===p.nodeId)).map(p=>p.line));
    if (lost.size) {
      // Only remove managed image lines. Preserve surrounding user prose.
      applied={...applied,photos:applied.photos.filter(p=>!lost.has(p.line)),base:withoutLines(applied.base,lost)};
      output.value=withoutLines(output.value,lost);
    }
    loading=false;
    output.readOnly=mode.disabled=options.disabled=false;
    selectSaved();
    sync();
    if (lost.size && remember()) status.textContent="部分配图的照片或关联已变更，已移除对应图片引用。";
    else if (draft) status.textContent="已恢复本机周报草稿。";
  }
  function open(context) {
    if (dialog.open) return;
    week=context;
    const draft=read(week.mapId,week.monday);
    el("report-period").textContent=week.name+" · "+week.monday+" 至 "+week.sunday;
    catalog=new Map();
    const linked=new Set(week.records.map(r=>r.nodeId));
    const nodes=week.nodes.filter(n=>linked.has(n.id) && n.images?.length);
    loading=nodes.length>0;
    mode.value=draft?.mode || "daily";
    const fragment=document.createDocumentFragment();
    for (const r of week.records) {
      const row=document.createElement("div");
      row.className="report-record";
      const label=document.createElement("label"), box=document.createElement("input");
      const time=document.createElement("time"), text=document.createElement("span");
      box.type="checkbox";box.className="report-record-check";box.value=r.id;box.checked=true;
      time.dateTime=r.date;time.textContent=r.date;
      text.textContent=r.progress;
      label.append(box,time,text);row.append(label);fragment.append(row);
    }
    records.replaceChildren(fragment);
    applied=draft ? {...draft,photos:(Array.isArray(draft.photos)?draft.photos:[]).filter(p=>typeof p?.line==="string")} :
      {ids:week.records.map(r=>r.id),mode:mode.value,photos:[],base:body(week.records,mode.value,[])};
    output.value=draft?draft.text:applied.base;
    expandOptions(false);
    selectSaved();
    output.readOnly=mode.disabled=options.disabled=loading;
    status.textContent=loading?"正在读取关联星点的照片…":"";
    updateButtons();
    dialog.showModal();
    choose.focus();
    dialog.scrollTop=0;
    if (!loading) {restoreChoices(draft);return;}
    photos.catalog(nodes).then(result=>{
      if (!dialog.open || week!==context) return;
      catalog=result;
      restoreChoices(draft);
    }).catch(()=>{
      if (dialog.open && week===context) status.textContent="配图未能读取。请关闭周报后重试。";
    });
  }
  choose.onclick=()=>expandOptions(options.hidden);
  mode.onchange=()=>sync();
  records.onchange=event=>{
    if (event.target.matches(".report-record-check")) {
      for (const box of event.target.closest(".report-record").querySelectorAll(".report-photo-check")) {
        box.disabled=!event.target.checked;
      }
    }
    sync();
  };
  el("report-regenerate").onclick=()=>sync(true);
  el("report-insert").onclick=()=>{
    const picked=selected(), pictures=checkedPhotos(), edits=pictureEdits(picked,pictures);
    if (!edits || new Set(edits.added.map(p=>p.entryId)).size!==1) return;
    const lines=output.value.split("\n");
    const insertAfter=output.value.slice(0,output.selectionEnd).split("\n").length;
    const indent=mode.value==="brief"?"   ":"  ";
    const existing=new Set(lines.map(line=>line.trim()));
    lines.splice(insertAfter,0,...edits.added.filter(p=>!existing.has(p.line)).map(p=>indent+p.line));
    output.value=withoutLines(lines.join("\n"),edits.removed);
    applied={ids:picked.map(r=>r.id),mode:mode.value,base:body(picked,mode.value,pictures),photos:pictures};
    changes.hidden=true;
    if (remember()) status.textContent="已在指定行下方配图。";
    updateButtons();output.focus();
  };
  el("report-keep").onclick=()=>{selectSaved();updateButtons();status.textContent="已保留当前正文。";};
  output.oninput=()=>{
    status.textContent="";
    if (remember() && output.value!==applied.base) status.textContent="周报草稿已留在本机。";
    updateButtons();
  };
  el("report-copy").onclick=async()=>{
    const text=photos.plainText(output.value), current=week;
    try {
      if (!navigator.clipboard?.writeText) throw Error();
      await navigator.clipboard.writeText(text);
      if (dialog.open && current===week) status.textContent="已复制正文。";
    } catch {
      if (!dialog.open || current!==week) return;
      const copy=event=>{event.clipboardData.setData("text/plain",text);event.preventDefault();};
      dialog.addEventListener("copy",copy);
      try {
        output.focus();output.select();
        status.textContent=document.execCommand("copy")?"已复制正文。":"未能复制正文，可以导出周报。";
      } finally {dialog.removeEventListener("copy",copy);}
    }
  };
  el("report-export").onclick=async()=>{
    busy=true;dialog.inert=true;updateButtons();
    try {
      const name=week.name+"-"+week.monday+(applied.mode==="daily"?"-明细周报":"-简明周报");
      const done=await photos.exportReport(output.value,name,attachments());
      status.textContent=done?"周报已导出。":"已取消导出。";
    } catch (error) {
      status.textContent=error?.message || "导出失败，请重试。";
    } finally {
      busy=false;dialog.inert=false;updateButtons();el("report-export").focus();
    }
  };
  el("report-close").onclick=()=>{if (!busy) dialog.close();};
  dialog.addEventListener("cancel",event=>{if (busy) event.preventDefault();});
  dialog.addEventListener("close",()=>{
    if (dialog.open) return;
    records.replaceChildren();catalog=new Map();week=null;applied=null;
  });
  return {open,hasDraft:(id,monday)=>!!read(id,monday)};
};
