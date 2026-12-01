"use strict";

window.createAtlasLibrary = function createAtlasLibrary(db) {
  const firstId = "default";
  const catalogKey = "library";
  const currentKey = id => id === firstId ? "current" : "map:" + id;
  const previousKey = id => id === firstId ? "previous" : "previous:" + id;

  function conflict(message) {
    const error = new Error(message);
    error.code = "conflict";
    return error;
  }
  function read(store, key) {
    return new Promise((resolve, reject) => {
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function transaction(mode, work) {
    // The worker only awaits IndexedDB requests. Complete the caller's promise
    // on transaction commit, including writes that fail after put() returns.
    return new Promise((resolve, reject) => {
      const tx = db.transaction("maps", mode);
      let result, cause;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(cause || tx.error || new Error("本机星图库读写已取消。"));
      work(tx.objectStore("maps")).then(value => { result = value; }, error => {
        cause = error;
        try { tx.abort(); } catch { /* An IndexedDB request already aborted it. */ }
      });
    }).catch(error => {
      if (error.name === "QuotaExceededError") throw new Error("本机存储空间不足，星图未能写入。");
      if (error.name === "DataCloneError") throw new Error("星图内容无法保存，请检查刚添加的数据。");
      if (error instanceof DOMException) throw new Error("本机星图库读写失败，请重新打开应用后再试。");
      throw error;
    });
  }
  function canonical(name) { return name.trim().normalize("NFKC").toLowerCase(); }
  function entryFor(catalog, id) {
    const entry = catalog.items.find(item => item.id === id);
    if (!entry) throw new Error("找不到这张星图，请重新打开星图库。");
    return entry;
  }
  async function catalogFor(store) {
    const stored = await read(store, catalogKey);
    if (stored === undefined) {
      const first = { id: firstId, name: "我的星图", updated: Date.now() };
      const fresh = { activeId: firstId, items: [first] };
      // Keep both original v1 records in place, including the previous revision.
      if (store.transaction.mode === "readwrite") store.add(fresh, catalogKey);
      return fresh;
    }
    if (!Array.isArray(stored?.items) || !stored.items.some(item => item?.id === firstId) ||
        !stored.items.some(item => item?.id === stored.activeId)) {
      throw new Error("本机星图库目录无法读取，已保留原有资料。");
    }
    return stored;
  }
  function nextName(catalog, proposed, exceptId) {
    if (typeof proposed !== "string" || !canonical(proposed)) throw new Error("请给星图填写一个名称。");
    const name = proposed.trim();
    if (catalog.items.some(item => item.id !== exceptId && canonical(item.name) === canonical(name))) {
      throw new Error("已有同名星图，请换一个名称。");
    }
    return name;
  }
  function checkActive(catalog, expectedId) {
    if (catalog.activeId !== expectedId) throw conflict("另一窗口已切换星图，请重新打开星图库后再试。");
  }
  function checkGraph(graph) {
    if (!Array.isArray(graph?.nodes) || !Array.isArray(graph.edges)) throw new Error("无法读取星图内容。");
  }
  async function current(store, id) {
    const record = await read(store, currentKey(id));
    // Only the original slot may be absent, before the first sample is saved.
    if (record === undefined && id === firstId) return { graph: null, revision: 0 };
    if (!Number.isSafeInteger(record?.revision) || record.revision < 0) throw new Error("无法读取星图的保存版本。");
    checkGraph(record.graph);
    return record;
  }

  function open() {
    return transaction("readwrite", async store => {
      const catalog = await catalogFor(store);
      return { ...catalog, ...await current(store, catalog.activeId) };
    });
  }
  function list() {
    return transaction("readonly", catalogFor);
  }
  function save(id, revision, graph, previous) {
    return transaction("readwrite", async store => {
      const catalog = await catalogFor(store);
      const entry = entryFor(catalog, id);
      const saved = await current(store, id);
      if (saved.revision !== revision) throw conflict("另一窗口已保存这张星图的新版本。请先备份当前内容，再重新打开。");
      checkGraph(graph);
      entry.updated = Date.now();
      if (previous != null) {
        checkGraph(previous);
        store.put({ created: entry.updated, graph: previous }, previousKey(id));
      }
      const next = revision + 1;
      store.put({ revision: next, graph }, currentKey(id));
      store.put(catalog, catalogKey);
      return next;
    });
  }
  function previous(id) {
    return transaction("readonly", async store => {
      entryFor(await catalogFor(store), id);
      const record = await read(store, previousKey(id));
      if (record !== undefined) checkGraph(record?.graph);
      return record;
    });
  }
  function switchTo(id, expectedActiveId) {
    return transaction("readwrite", async store => {
      const catalog = await catalogFor(store);
      checkActive(catalog, expectedActiveId);
      entryFor(catalog, id);
      const record = await current(store, id);
      catalog.activeId = id;
      store.put(catalog, catalogKey);
      return { ...catalog, ...record };
    });
  }
  function create(name, expectedActiveId) {
    return transaction("readwrite", async store => {
      const catalog = await catalogFor(store);
      checkActive(catalog, expectedActiveId);
      const displayName = nextName(catalog, name);
      const id = crypto.randomUUID();
      catalog.items.push({ id, name: displayName, updated: Date.now() });
      catalog.activeId = id;
      const record = { revision: 1, graph: { nodes: [], edges: [] } };
      store.add(record, currentKey(id));
      store.put(catalog, catalogKey);
      return { ...catalog, ...record };
    });
  }
  function rename(id, name) {
    return transaction("readwrite", async store => {
      const catalog = await catalogFor(store);
      const entry = entryFor(catalog, id);
      entry.name = nextName(catalog, name, id);
      entry.updated = Date.now();
      store.put(catalog, catalogKey);
      return catalog.items;
    });
  }
  return Object.freeze({ open, list, save, previous, switchTo, create, rename });
};
