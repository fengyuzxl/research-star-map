"use strict";

window.setupAtlasLibraryUI = function setupAtlasLibraryUI(api) {
  const el = id => document.getElementById(id);
  const opener = el("library-open");
  const dialog = document.createElement("dialog");
  dialog.id = "library-box";
  dialog.className = "work-dialog";
  dialog.setAttribute("aria-labelledby","library-title");
  dialog.innerHTML = `
    <div class="dialog-head">
      <h2 id="library-title">星图库</h2>
      <div id="library-views" role="group" aria-label="浏览星图库的方式">
        <button id="library-view-galaxy" type="button" aria-controls="library-galaxy" aria-pressed="true">银河总览</button>
        <button id="library-view-list" type="button" aria-controls="library-list" aria-pressed="false">列表</button>
      </div>
      <button type="button" id="library-close" aria-label="关闭星图库">×</button>
    </div>
    <section id="library-browse" aria-label="本机星图">
      <div id="library-galaxy"></div>
      <ul id="library-list" aria-label="星图列表"></ul>
      <div class="library-actions">
        <button id="library-create" type="button" class="library-primary">新建星图</button>
        <button id="library-rename" type="button">重命名当前图</button>
      </div>
    </section>
    <form id="library-form" hidden novalidate>
      <label for="library-name">星图名称</label>
      <input id="library-name" type="text" autocomplete="off" aria-describedby="library-name-help library-status">
      <p class="library-note" id="library-name-help"></p>
      <div class="library-actions">
        <button id="library-submit" type="submit" class="library-primary"></button>
        <button id="library-cancel" type="button">取消</button>
      </div>
    </form>
    <p id="library-status" role="status" aria-live="polite" aria-atomic="true"></p>
    <button id="library-retry" type="button" hidden>重新读取</button>`;
  document.body.append(dialog);

  const list = el("library-list");
  const input = el("library-name");
  const form = el("library-form");
  const dateFormat = new Intl.DateTimeFormat("zh-CN",{dateStyle:"short",timeStyle:"short"});
  let items = [];
  let activeId;
  let readTicket = 0;
  let mode = "list";
  let ready = false;
  let saving = false;
  let presentation = "galaxy", galaxy;

  function openMap(id) {
    if (!ready || saving) return;
    const item = items.find(map => map.id===id);
    if (!item) return;
    if (id===activeId) {
      dialog.close();
      return;
    }
    commit(()=>api.switchTo(id),item.name,"已打开星图");
  }
  function showPresentation(view) {
    presentation = view;
    const graphical = view==="galaxy";
    dialog.classList.toggle("library-overview",graphical && mode==="list");
    el("library-galaxy").hidden = !graphical;
    list.hidden = graphical;
    el("library-view-galaxy").setAttribute("aria-pressed",String(graphical));
    el("library-view-list").setAttribute("aria-pressed",String(!graphical));
    if (graphical && ready && dialog.open && mode==="list") {
      if (!galaxy) galaxy=window.createAtlasGalaxy(el("library-galaxy"),openMap);
      galaxy.update(items,activeId);
    }
  }

  function setStatus(message, error=false) {
    const status = el("library-status");
    status.textContent = message;
    status.classList.toggle("library-error",error);
  }
  function setHeader(name) {
    el("active-map-name").textContent = name;
    opener.title = "打开星图库，当前星图为「"+name+"」";
    opener.setAttribute("aria-label",opener.title);
  }
  function updateControls() {
    dialog.setAttribute("aria-busy",String(saving));
    galaxy?.setBusy(saving || !ready);
    el("library-view-galaxy").disabled = saving;
    el("library-view-list").disabled = saving;
    for (const button of list.querySelectorAll("button")) button.disabled = saving || !ready;
    el("library-create").disabled = saving || !ready;
    el("library-rename").disabled = saving || !ready;
    el("library-close").disabled = saving;
    el("library-cancel").disabled = saving;
    el("library-submit").disabled = saving;
    input.readOnly = saving;
  }
  function renderList() {
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const row = document.createElement("li");
      row.dataset.mapId = item.id;
      const details = document.createElement("span");
      details.className = "library-map-details";
      const name = document.createElement("strong");
      name.textContent = item.name;
      name.title = item.name;
      details.append(name);
      if (Number.isFinite(item.updated) && Number.isFinite(new Date(item.updated).getTime())) {
        const date = document.createElement("small");
        date.textContent = "最近编辑 "+dateFormat.format(item.updated);
        details.append(date);
      }
      if (item.id === activeId) {
        row.setAttribute("aria-current","true");
        const current = document.createElement("span");
        current.className = "library-current";
        current.textContent = "当前图";
        row.append(details,current);
      } else {
        const open = document.createElement("button");
        open.type = "button";
        open.dataset.mapId = item.id;
        open.className = "library-row-open";
        const action = document.createElement("span");
        action.className = "library-open-label";
        action.textContent = "打开";
        open.append(details,action);
        open.setAttribute("aria-label","打开星图「"+item.name+"」");
        open.onclick = () => openMap(item.id);
        row.append(open);
      }
      fragment.append(row);
    }
    list.replaceChildren(fragment);
  }
  async function load() {
    const ticket = ++readTicket;
    ready = false;
    el("library-retry").hidden = true;
    setStatus("正在读取星图库…");
    updateControls();
    try {
      const state = await api.list();
      if (ticket !== readTicket) return;
      const active = state.items.find(item=>item.id===state.activeId);
      if (!active) throw Error("未能识别当前星图，请重新读取星图库。");
      items = state.items;
      activeId = state.activeId;
      ready = true;
      setHeader(active.name);
      renderList();
      showPresentation(presentation);
      setStatus("");
    } catch (error) {
      if (ticket !== readTicket) return;
      setStatus(error?.message || "暂时无法读取星图库，请重试。",true);
      el("library-retry").hidden = false;
    } finally {
      if (ticket === readTicket) updateControls();
    }
  }
  function showView(next) {
    mode = next;
    const edit = next!=="list";
    el("library-views").hidden = edit;
    el("library-browse").hidden = edit;
    form.hidden = !edit;
    input.removeAttribute("aria-invalid");
    setStatus("");
    if (!edit) {
      el("library-title").textContent = "星图库";
      showPresentation(presentation);
      return;
    }
    dialog.classList.remove("library-overview");
    const create = next==="create";
    const currentName = el("active-map-name").textContent;
    el("library-title").textContent = create ? "新建星图" : "重命名当前图";
    el("library-submit").textContent = create ? "创建并打开" : "保存名称";
    el("library-name-help").textContent = create ? "创建后会打开一张空图，原图仍保存在星图库。" : "将更改「"+currentName+"」在星图库中的名称。";
    input.value = create ? "" : currentName;
    input.focus();
    input.select();
  }
  function cancelEdit() {
    const target = mode==="rename" ? el("library-rename") : el("library-create");
    showView("list");
    target.focus();
  }
  async function commit(operation, name, message) {
    if (saving || !ready) return;
    const trigger = document.activeElement;
    saving = true;
    updateControls();
    setStatus("正在保存…");
    try {
      await operation();
      setHeader(name);
      dialog.close();
      api.hint(message+"「"+name+"」。");
    } catch (error) {
      setStatus(error?.message || "操作未完成，请重试。",true);
    } finally {
      saving = false;
      updateControls();
      if (dialog.open && trigger instanceof HTMLElement) trigger.focus({preventScroll:true});
    }
  }
  const nameKey = name => name.trim().normalize("NFKC").toLowerCase();
  form.onsubmit = event => {
    event.preventDefault();
    if (saving || !ready || mode==="list") return;
    const name = input.value.trim();
    const duplicate = items.some(item=>(mode==="create" || item.id!==activeId) && nameKey(item.name)===nameKey(name));
    if (!name || duplicate) {
      setStatus(!name ? "请输入星图名称。" : "星图库中已有这个名称，请换一个。",true);
      input.setAttribute("aria-invalid","true");
      input.focus();
      return;
    }
    const create = mode==="create";
    commit(()=>create ? api.create(name) : api.rename(name),name,create?"已创建并打开星图":"当前星图已改名为");
  };
  input.oninput = () => {
    input.removeAttribute("aria-invalid");
    setStatus("");
  };
  el("library-close").onclick = () => dialog.close();
  el("library-view-galaxy").onclick = () => showPresentation("galaxy");
  el("library-view-list").onclick = () => showPresentation("list");
  el("library-create").onclick = () => showView("create");
  el("library-rename").onclick = () => showView("rename");
  el("library-cancel").onclick = cancelEdit;
  el("library-retry").onclick = load;
  document.addEventListener("keydown",event=>{
    if (!dialog.open || event.key!=="Escape" || event.isComposing || (!saving && mode==="list")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!saving) cancelEdit();
  },true);
  dialog.addEventListener("cancel",event=>{
    if (saving) event.preventDefault();
    else if (mode!=="list") {
      event.preventDefault();
      cancelEdit();
    }
  });
  dialog.addEventListener("close",()=>opener.focus({preventScroll:true}));
  opener.setAttribute("aria-haspopup","dialog");
  opener.setAttribute("aria-controls",dialog.id);
  opener.disabled = false;
  opener.onclick = () => {
    if (document.querySelector("dialog[open]")) return;
    presentation = "galaxy";
    showView("list");
    dialog.showModal();
    load();
  };
  load();
};
