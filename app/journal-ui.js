"use strict";

window.setupAtlasJournal = function setupAtlasJournal(api) {
  const el = id => document.getElementById(id);
  const dialog = document.createElement("dialog");
  dialog.id = "journal-box";
  dialog.className = "work-dialog";
  dialog.setAttribute("aria-labelledby","journal-title");
  dialog.innerHTML = `
    <header class="dialog-head journal-head">
      <div><small id="journal-map"></small><h2 id="journal-title">工作日志</h2></div>
      <button type="button" id="journal-close" aria-label="关闭工作日志">×</button>
    </header>
    <section id="journal-browse" aria-label="查阅工作记录">
      <div id="journal-resume" hidden><strong>最近留下的下一步</strong><time></time><p></p></div>
      <div class="journal-controls">
        <div id="journal-week-controls" role="group" aria-label="选择周次">
          <button id="journal-prev" aria-label="上一周" title="上一周">‹</button>
          <button id="journal-this-week">本周</button>
          <button id="journal-next-week" aria-label="下一周" title="下一周">›</button>
        </div>
        <button id="journal-all" hidden>查看课题周历</button>
        <button id="journal-report">生成周报</button>
        <button id="journal-new" class="journal-primary">＋ 记一条</button>
      </div>
      <div class="journal-list-head"><h3 id="journal-period"></h3><small id="journal-count"></small></div>
      <div id="journal-list" aria-live="polite"></div>
    </section>
    <form id="journal-form" hidden>
      <label for="journal-progress">今天做了什么</label>
      <textarea id="journal-progress" rows="3" required placeholder="写一句进展就可以保存"></textarea>
      <div class="journal-fields">
        <label>记录日期<input id="journal-date" type="date" min="0001-01-01" max="9999-12-31" required></label>
        <label>关联星点 <small>可选</small><select id="journal-node"></select></label>
      </div>
      <label for="journal-next">下一步 <small>可选</small></label>
      <textarea id="journal-next" rows="2" placeholder="下次打开课题，准备从哪里接着做？"></textarea>
      <details id="journal-legacy" hidden><summary>原记录的补充说明</summary>
        <textarea id="journal-evidence" rows="2" aria-label="补充说明"></textarea>
      </details>
      <div class="journal-controls journal-edit-actions">
        <button type="submit" id="journal-save" class="journal-primary" aria-keyshortcuts="Control+Enter" title="保存记录 (Ctrl+Enter)">保存记录 <kbd aria-hidden="true">Ctrl ↵</kbd></button>
        <button type="button" id="journal-back">返回记录</button>
        <button type="button" id="journal-discard" hidden>舍弃草稿</button>
        <button type="button" id="journal-delete" hidden>删除记录</button>
      </div>
      <button type="button" id="journal-load-stale" hidden>载入旧草稿核对</button>
    </form>
    <p id="journal-status" role="status" aria-live="polite"></p>`;
  document.body.append(dialog);

  const browse = el("journal-browse"), form = el("journal-form");
  const progress = el("journal-progress"), date = el("journal-date"), node = el("journal-node");
  const evidence = el("journal-evidence"), next = el("journal-next"), status = el("journal-status");
  const list = el("journal-list"), close = el("journal-close"), discard = el("journal-discard");
  const opener = el("journal-open"), starOpener = el("node-journal"), remove = el("journal-delete");
  const loadStale = el("journal-load-stale");
  const weeklyReport = window.setupAtlasWeeklyReport();
  const memoryDrafts = new Map();
  let mapId, starFilter, monday, returnTo, baseline, draftSlot, draftId, busy = false, discardPending = false;
  let deletePending = false, quickCapture = false;

  const entries = () => api.current().journal || [];
  const nodeName = n => n.title.trim() || "未命名星点";
  const fieldNames = ["date","progress","evidence","next","nodeId"];
  const today = () => {
    const now = new Date();
    return now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0")+"-"+String(now.getDate()).padStart(2,"0");
  };
  function shiftDay(day, days) {
    // Work in calendar days so daylight-saving changes cannot move a week boundary.
    const date = new Date(day+"T12:00:00Z");
    date.setUTCDate(date.getUTCDate()+days);
    if (date.getUTCFullYear()<1) return "0001-01-01";
    if (date.getUTCFullYear()>9999) return "9999-12-31";
    return date.toISOString().slice(0,10);
  }
  function weekOf(day) {
    return shiftDay(day,-((new Date(day+"T12:00:00Z").getUTCDay()+6)%7));
  }
  function message(text, warning=false) {
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle("journal-error",warning);
  }
  function key(slot) { return "atlas.journal.draft."+JSON.stringify([mapId,slot]); }
  function readDraft(slot) {
    const k=key(slot);
    if (memoryDrafts.has(k)) return memoryDrafts.get(k);
    try { return JSON.parse(localStorage.getItem(k)); } catch { return null; }
  }
  function forget(slot) {
    const k=key(slot);
    // A null cache entry also shadows a stale value if local storage is unavailable.
    memoryDrafts.set(k,null);
    try { localStorage.removeItem(k); } catch { /* still cleared for this session */ }
  }
  const sameFields = (a,b) => fieldNames.every(f=>a[f]===b[f]);
  function inputEntry() {
    return {id:draftId,date:date.value,progress:progress.value,evidence:evidence.value,next:next.value,nodeId:node.value || null};
  }
  function remember() {
    const value=inputEntry();
    deletePending=false;remove.textContent="删除记录";loadStale.hidden=true;
    discardPending=false;discard.textContent="舍弃草稿";
    if (sameFields(value,baseline)) {
      forget(draftSlot);
      discard.hidden=true;message("");return;
    }
    const packet={base:baseline,entry:value};
    memoryDrafts.set(key(draftSlot),packet);
    discard.hidden=false;
    try {
      localStorage.setItem(key(draftSlot),JSON.stringify(packet));
      message("草稿已留在本机。");
    } catch {
      message("本机暂时无法写入草稿。请在退出软件前点「保存记录」。",true);
    }
  }
  function element(tag,content,className) {
    const n=document.createElement(tag);
    if (content!==null) n.textContent=content;
    if (className) n.className=className;
    return n;
  }
  function showList(notice="") {
    form.hidden=true;browse.hidden=false;
    el("journal-title").textContent="工作日志";
    message(notice);
    const nodes=new Map(api.current().nodes.map(n=>[n.id,n]));
    const ordered=entries().slice().reverse().sort((a,b)=>b.date.localeCompare(a.date));
    const last=ordered.find(r=>r.next.trim());
    const resume=el("journal-resume");
    resume.hidden=!last || !!starFilter;
    if (last) {
      resume.querySelector("time").textContent=last.date;
      resume.querySelector("p").textContent=last.next;
    }
    const sunday=shiftDay(monday,6);
    const thisNode=nodes.get(starFilter);
    const filtered=starFilter ? ordered.filter(r=>r.nodeId===starFilter) :
      ordered.filter(r=>r.date>=monday && r.date<=sunday);
    el("journal-week-controls").hidden=!!starFilter;
    el("journal-prev").disabled=monday==="0001-01-01";
    el("journal-next-week").disabled=sunday==="9999-12-31";
    el("journal-all").hidden=!starFilter;
    el("journal-report").hidden=!!starFilter;
    el("journal-report").disabled=!filtered.length && !weeklyReport.hasDraft(mapId,monday);
    el("journal-period").textContent=starFilter ? (thisNode?nodeName(thisNode):"原星点")+" · 历次记录" :
      monday+" 至 "+sunday;
    el("journal-count").textContent=filtered.length+" 条";
    el("journal-new").textContent=readDraft(null)?"继续草稿":"＋ 记一条";
    const rows=document.createDocumentFragment();
    for (const record of filtered) {
      const article=element("article",null,"journal-entry");
      article.dataset.entryId=record.id;
      const head=element("div",null,"journal-entry-head");
      const timestamp=element("time",record.date);
      timestamp.dateTime=record.date;
      const edit=element("button",readDraft(record.id)?"继续编辑":"编辑");
      edit.dataset.editEntry=record.id;
      edit.setAttribute("aria-label","编辑 "+record.date+" 的记录");
      edit.onclick=()=>showForm(record);
      head.append(timestamp,edit);article.append(head,element("p",record.progress,"journal-progress"));
      if (record.next.trim()) {
        const line=element("div",null,"journal-detail");
        line.append(element("small","下一步"),element("p",record.next));
        article.append(line);
      }
      if (record.evidence.trim()) {
        const extra=element("details",null,"journal-legacy");
        extra.append(element("summary","原记录的补充说明"),element("p",record.evidence));
        article.append(extra);
      }
      if (nodes.has(record.nodeId)) {
        const linked=element("button","✦ "+nodeName(nodes.get(record.nodeId)),"journal-link");
        linked.dataset.locateNode=record.nodeId;
        linked.title="在星图上定位";linked.onclick=()=>{dialog.close();api.locate(record.nodeId);};
        article.append(linked);
      }
      rows.append(article);
    }
    if (!filtered.length) rows.append(element("p",starFilter?"这颗星还没有关联的工作记录。":"这一周还没有工作记录。","journal-empty"));
    list.replaceChildren(rows);
    dialog.scrollTop=0;
  }
  function showForm(record,quick=false) {
    quickCapture=quick;
    draftSlot=record ? record.id : null;
    const draft=readDraft(draftSlot);
    const fresh={id:crypto.randomUUID(),date:today(),progress:"",evidence:"",next:"",nodeId:starFilter || null};
    baseline=record || fresh;
    const validDraft=draft && draft.entry && draft.base &&
      fieldNames.slice(0,4).every(k=>typeof draft.entry[k]==="string") &&
      typeof draft.entry.id==="string";
    const reusable=validDraft && (!record || sameFields(draft.base,record));
    const value=reusable ? draft.entry : baseline;
    if (reusable && !record) baseline=draft.base;
    draftId=record?.id || value.id;
    progress.value=value.progress;date.value=value.date;evidence.value=value.evidence;next.value=value.next;
    el("journal-legacy").open=false;
    el("journal-legacy").hidden=!value.evidence.trim() && !baseline.evidence.trim();
    node.replaceChildren(new Option("不关联星点",""));
    for (const item of api.current().nodes) node.add(new Option(nodeName(item),item.id));
    node.value=value.nodeId || "";
    const stale=validDraft && !reusable;
    if (draft && !validDraft) forget(draftSlot);
    loadStale.hidden=!stale;
    loadStale.onclick=()=>{
      progress.value=draft.entry.progress;date.value=draft.entry.date;evidence.value=draft.entry.evidence;
      el("journal-legacy").hidden=!evidence.value.trim() && !baseline.evidence.trim();
      next.value=draft.entry.next;node.value=draft.entry.nodeId || "";
      remember();message("已载入旧草稿，核对后可保存。");progress.focus();
    };
    deletePending=false;remove.hidden=!record;remove.textContent="删除记录";
    discardPending=false;discard.hidden=!validDraft;
    discard.textContent="舍弃草稿";
    browse.hidden=true;form.hidden=false;
    el("journal-title").textContent=record?"编辑工作记录":"记一条工作记录";
    const warning=stale?"原记录已发生变化，正在显示已保存的版本。可载入旧草稿核对。":(value.nodeId && !node.value)?"原来关联的星点已移除，请重新选择。":"";
    message(warning || (reusable?"已恢复本机草稿。":""),!!warning);
    dialog.scrollTop=0;progress.setCustomValidity("");progress.focus();
  }

  function open(fromStar,quick=false,button=null) {
    const blocked = fromStar ? "dialog[open]:not(#node-reader)" : "dialog[open]";
    if (document.querySelector(blocked)) return;
    mapId=api.mapId();starFilter=fromStar ? api.selected() : null;
    monday=weekOf(today());returnTo=button || (fromStar ? starOpener : opener);
    el("journal-map").textContent=api.name();
    showList();dialog.showModal();
    if (quick) showForm(null,true);
  }
  opener.disabled=false;starOpener.disabled=false;
  opener.onclick=()=>open(false);starOpener.onclick=()=>open(true);
  for(const b of [opener,starOpener]) {b.setAttribute("aria-haspopup","dialog");b.setAttribute("aria-controls",dialog.id);}
  el("journal-prev").onclick=()=>{monday=shiftDay(monday,-7);showList();};
  el("journal-next-week").onclick=()=>{monday=shiftDay(monday,7);showList();};
  el("journal-this-week").onclick=()=>{monday=weekOf(today());showList();};
  el("journal-all").onclick=()=>{starFilter=null;showList();};
  el("journal-report").onclick=()=>{
    const sunday=shiftDay(monday,6);
    const records=entries().filter(r=>r.date>=monday && r.date<=sunday)
      .sort((a,b)=>a.date.localeCompare(b.date));
    weeklyReport.open({mapId,name:api.name(),monday,sunday,records,nodes:api.current().nodes});
  };
  el("journal-new").onclick=()=>showForm(null);
  el("journal-back").onclick=()=>{showList();el("journal-new").focus();};
  discard.onclick=()=>{
    deletePending=false;remove.textContent="删除记录";
    if (!discardPending) {
      discardPending=true;discard.textContent="确认舍弃";message("再次点击会舍弃本次草稿。");return;
    }
    forget(draftSlot);showList("已舍弃本次草稿。");el("journal-new").focus();
  };
  remove.onclick=async()=>{
    if (busy || !draftSlot) return;
    discardPending=false;discard.textContent="舍弃草稿";
    if (!deletePending) {
      deletePending=true;remove.textContent="确认删除这一条";
      message("将删除这条记录和它的草稿，可用画布上的「撤销」找回已保存的记录。",true);return;
    }
    busy=true;form.inert=true;close.disabled=true;
    message("正在删除记录…");
    try {
      await api.remove(draftSlot);
      forget(draftSlot);showList("已删除这条记录。");el("journal-new").focus();
    } catch (error) {
      deletePending=false;remove.textContent="删除记录";message(error?.message || "未能删除记录，请重试。",true);
    } finally {busy=false;form.inert=false;close.disabled=false;}
  };
  form.addEventListener("input",()=>{progress.setCustomValidity("");remember();});
  form.addEventListener("keydown",event=>{
    if (event.key!=="Enter" || !event.ctrlKey || event.altKey || event.shiftKey ||
        event.isComposing || event.keyCode===229 || event.repeat || busy) return;
    event.preventDefault();
    form.requestSubmit(el("journal-save"));
  });
  form.onsubmit=async event=>{
    event.preventDefault();
    if (busy) return;
    const entry=inputEntry();
    if (!entry.progress.trim()) {
      progress.setCustomValidity("写一句今天做了什么即可保存。");
      progress.reportValidity();return;
    }
    if (!form.reportValidity()) return;
    busy=true;form.inert=true;close.disabled=true;
    message("正在保存记录…");
    try {
      await api.save(entry);
      forget(draftSlot);monday=weekOf(entry.date);
      if (starFilter!==entry.nodeId) starFilter=null;
      if (quickCapture) {
        dialog.close();api.hint("工作记录已保存。");
      } else {
        showList("记录已保存。");el("journal-new").focus();
      }
    } catch(error) {
      message(error?.message || "保存失败，请重试。",true);
    } finally {busy=false;form.inert=false;close.disabled=false;}
  };
  close.onclick=()=>{if(!busy) dialog.close();};
  dialog.addEventListener("keydown",event=>{
    if (event.key==="Escape" && busy) {event.preventDefault();event.stopPropagation();}
  });
  dialog.addEventListener("cancel",event=>{if(busy) event.preventDefault();});
  dialog.addEventListener("close",()=>{
    if (!document.querySelector("dialog[open]") || returnTo?.closest("dialog")?.matches(":modal")) {
      returnTo?.focus({preventScroll:true});
    }
  });
  return {
    quickAdd:button=>open(false,true,button),
    openWeek:button=>open(false,false,button)
  };
};
