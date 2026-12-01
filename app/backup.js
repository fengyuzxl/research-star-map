"use strict";

window.atlasBackup = (() => {
  const format = "research-star-map";
  const native = window.chrome?.webview;
  const base64Header = /^data:image\/(png|jpeg|gif|webp|bmp);base64,/i;
  const chunkSize = 192 * 1024;
  let exporting = false;

  function problem(message) { throw new Error(message); }
  function object(value) { return value && typeof value === "object" && !Array.isArray(value); }
  function textValue(value, label, fallback) {
    if (value === undefined && fallback !== undefined) return fallback;
    if (typeof value !== "string") problem(label + "必须是文字。");
    return value;
  }
  function coord(value) { return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER; }

  async function checkImage(image) {
    if (!object(image)) problem("图片条目格式有误。");
    const name = textValue(image.name,"图片名称");
    const data = textValue(image.data,"图片内容");
    const header = base64Header.exec(data);
    if (!header) problem("图片必须是在备份内保存的 PNG、JPEG、GIF、WebP 或 BMP。");
    const payload = data.slice(header[0].length);
    const plain = payload.replace(/={1,2}$/, "");
    if (!plain || payload.length % 4 || /[^A-Za-z0-9+/]/.test(plain)) problem("图片编码有误。");
    const bytes = atob(payload.slice(0, 24));
    const signatures = {
      png: bytes.startsWith("\x89PNG\r\n\x1a\n"),
      jpeg: bytes.startsWith("\xff\xd8\xff"),
      gif: bytes.startsWith("GIF87a") || bytes.startsWith("GIF89a"),
      webp: bytes.startsWith("RIFF") && bytes.slice(8,12) === "WEBP",
      bmp: bytes.startsWith("BM")
    };
    if (!signatures[header[1].toLowerCase()]) problem("图片内容与声明的格式不符。");
    const preview = new Image();
    try {
      preview.src = data;
      await preview.decode();
    } catch { problem("备份中有损坏的图片。"); }
    finally { preview.removeAttribute("src"); }
    return {name, data};
  }

  async function importFile(file) {
    let data;
    try { data = JSON.parse(await file.text()); }
    catch { problem("无法读取备份，请选择科研星图导出的 JSON 文件。"); }
    if (!object(data) || data.format !== format) problem("这个文件不是科研星图备份。");
    if (![1,2,3].includes(data.version)) problem("当前版本无法读取此备份版本。");
    const graph = data.graph;
    if (!object(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) problem("备份缺少星点或连线列表。");
    const nodes = [], ids = new Set();
    for (const n of graph.nodes) {
      if (!object(n) || typeof n.id !== "string" || !n.id.trim() || ids.has(n.id)) problem("星点编号缺失或重复。");
      if (!coord(n.x) || !coord(n.y)) problem("星点缺少有效的画布坐标。");
      ids.add(n.id);
      const title = textValue(n.title,"星点名称");
      const body = textValue(n.body,"笔记","");
      const sourceLabel = textValue(n.sourceLabel,"来源名称","");
      // Sources are user-editable text, including unfinished paths. The
      // editor applies its protocol allowlist when it constructs a link.
      const source = textValue(n.source,"来源","");
      const images = [];
      if (n.images !== undefined && !Array.isArray(n.images)) problem("图片列表格式有误。");
      for (const img of n.images || []) images.push(await checkImage(img));
      const node = {id:n.id,title,body,sourceLabel,source,x:n.x,y:n.y,images};
      if (n.intro !== undefined) node.intro = textValue(n.intro,"星点简介");
      nodes.push(node);
    }
    const edges = [], seen = new Set();
    for (const e of graph.edges) {
      if (!object(e) || !ids.has(e.from) || !ids.has(e.to) || e.from === e.to) problem("连线端点无效或指向同一颗星。");
      const token = JSON.stringify([e.from,e.to].sort());
      if (seen.has(token)) problem("备份包含重复连线。");
      seen.add(token);
      edges.push({from:e.from,to:e.to});
    }
    if (graph.journal === undefined && data.version !== 2) return {nodes,edges};
    const journal = window.atlasJournalData.validateList(graph.journal,nodes);
    if (data.version === 1 && journal.length) problem("含工作日志的备份需要使用版本 2。");
    return {nodes,edges,journal};
  }

  // Only one small message is in flight. Large screenshots never enter the
  // native JSON serializer as a single object. The host chooses the path.
  function send(id, action, fields = {}) {
    return new Promise((resolve, reject) => {
      const receive = ({data}) => {
        if (data?.type !== "exportReply" || data.id !== id) return;
        native.removeEventListener("message",receive);
        if (data.status === "error") reject(new Error(data.message || "文件写入失败。"));
        else resolve(data.status);
      };
      native.addEventListener("message",receive);
      try { native.postMessage({type:"exportFile",id,action,...fields}); }
      catch (error) { native.removeEventListener("message",receive); reject(error); }
    });
  }
  function encodeChunk(blob) {
    return new Promise((resolve,reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result.slice(r.result.indexOf(",")+1));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  function filename(kind, mapName) {
    const time = new Date();
    const pad = n => String(n).padStart(2,"0");
    const safe = Array.from(mapName || "").slice(0,50).join("").replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_");
    if (kind === "report" || kind === "illustrated") return "科研星图-" + (safe || "工作周报") +
      (kind === "illustrated" ? ".html" : ".md");
    return "科研星图-" + (safe ? safe+"-" : "") + time.getFullYear() + pad(time.getMonth()+1) + pad(time.getDate()) + "-" +
      pad(time.getHours()) + pad(time.getMinutes()) + pad(time.getSeconds()) +
      (kind === "png" ? ".png" : ".starmap.json");
  }
  async function saveBlob(kind,blob,mapName) {
    if (exporting) problem("请先完成正在进行的导出。");
    exporting = true;
    try {
      if (native) {
        const id = crypto.randomUUID();
        const response = await send(id,"choose",{kind,size:blob.size,mapName});
        if (response === "cancel") return false;
        if (response !== "ready") problem("未能创建导出文件。");
        try {
          for (let start = 0; start < blob.size; start += chunkSize) {
            const bytes = await encodeChunk(blob.slice(start, start + chunkSize));
            await send(id,"chunk",{bytes});
          }
          return await send(id,"finish") === "saved";
        } catch (error) {
          native.postMessage({type:"exportFile",id,action:"discard"});
          throw error;
        }
      }
      const fileTypes = {
        png: {suffix:".png", label:"PNG 图片"},
        backup: {suffix:".json", label:"科研星图备份"},
        report: {suffix:".md", label:"Markdown 周报"},
        illustrated: {suffix:".html", label:"图文周报"}
      };
      const type = fileTypes[kind];
      if (window.showSaveFilePicker && navigator.userActivation?.isActive) {
        let handle;
        try {
          handle = await window.showSaveFilePicker({suggestedName:filename(kind,mapName),types:[
            {description:type.label,accept:{[blob.type]:[type.suffix]}}
          ]});
        } catch (e) {
          if (e.name === "AbortError") return false;
          // Some browsers expose this API but disallow it under file://.
          if (e.name !== "SecurityError" && e.name !== "NotAllowedError") throw e;
        }
        if (handle) {
          const writer = await handle.createWritable();
          try { await writer.write(blob); await writer.close(); }
          catch (e) { await writer.abort().catch(()=>{}); throw e; }
          return true;
        }
      }
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href; link.download = filename(kind,mapName);
      link.click();
      setTimeout(() => URL.revokeObjectURL(href),60000);
      return true;
    } finally { exporting = false; }
  }
  async function exportGraph(model,mapName) {
    const journal = model.journal === undefined ? undefined : window.atlasJournalData.validateList(model.journal,model.nodes);
    // Older importers discard unknown node fields. Mark hand-written introductions
    // so those versions reject the backup before replacing the user's map.
    let version = journal?.length ? 2 : 1;
    for (const node of model.nodes) {
      if (textValue(node.intro,"星点简介","").trim()) version = 3;
    }
    const content = JSON.stringify({format,version,name:mapName,graph:{...model,journal}});
    return saveBlob("backup",new Blob([content],{type:"application/json"}),mapName);
  }
  async function savePNG(blob,mapName) {
    if (!(blob instanceof Blob) || blob.type !== "image/png" || !blob.size) problem("未能生成星图 PNG。");
    return saveBlob("png",blob,mapName);
  }
  async function saveReport(text,name) {
    if (typeof text !== "string" || !text.trim()) problem("请先写下要导出的周报内容。");
    return saveBlob("report",new Blob(["\uFEFF",text],{type:"text/markdown"}),name);
  }
  function saveIllustratedReport(html,name) {
    return saveBlob("illustrated",new Blob([html],{type:"text/html"}),name);
  }
  return Object.freeze({exportGraph,importFile,savePNG,saveReport,saveIllustratedReport});
})();

