"use strict";

window.atlasReportPhotos = (() => {
  const fingerprints = new WeakMap();
  const imageType = /^data:image\/(png|jpeg|webp|gif|bmp);base64,/i;
  const marker = /^\s*!\[(.*)\]\((配图\/[0-9a-f]{24}(?:-\d+)?\.(?:png|jpeg|webp|gif|bmp)#[^\s()]+)\)\s*$/;

  async function fingerprint(photo) {
    if (!fingerprints.has(photo)) {
      const bytes = await new Blob([photo.name,"\0",photo.data]).arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256",bytes);
      const hex = Array.from(new Uint8Array(digest,0,12),b=>b.toString(16).padStart(2,"0")).join("");
      fingerprints.set(photo,hex);
    }
    return fingerprints.get(photo);
  }
  async function catalog(nodes) {
    const byNode = new Map();
    for (const node of nodes) {
      const entries = [], seen = new Map();
      for (const image of node.images || []) {
        const type = imageType.exec(image.data);
        if (!type) continue;
        const hash = await fingerprint(image);
        const count = (seen.get(hash) || 0) + 1;
        seen.set(hash,count);
        const key = count === 1 ? hash : hash+"-"+count;
        entries.push({key,name:image.name,data:image.data,path:"配图/"+key+"."+type[1].toLowerCase()});
      }
      byNode.set(node.id,entries);
    }
    return byNode;
  }
  const address = (photo,entryId) => photo.path+"#"+encodeURIComponent(entryId).replaceAll("(","%28").replaceAll(")","%29");
  function markdown(photo,entryId) {
    const label = (photo.name || "工作记录配图").replace(/[\r\n]+/g," ").replace(/[\\[\]]/g,"\\$&");
    return "!["+label+"]("+address(photo,entryId)+")";
  }
  function plainText(text) {
    if (!text.includes("](配图/")) return text;
    return text.split(/\r?\n/).filter(line=>!marker.test(line)).join("\n");
  }
  function pictureMap(photos) {
    return new Map(photos.map(photo=>[address(photo,photo.entryId),photo]));
  }
  function hasPhotos(text,photos) {
    if (!photos.length) return false;
    const byPath = pictureMap(photos);
    return text.split(/\r?\n/).some(line=>byPath.has(marker.exec(line)?.[2]));
  }
  function escape(value) {
    return value.replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  }
  function illustratedHTML(text,name,photos) {
    const byPath = pictureMap(photos), blocks = [];
    let list = "";
    function endList() {
      if (list) blocks.push("</li></"+list+">");
      list = "";
    }
    for (const line of text.split(/\r?\n/)) {
      const attachment = marker.exec(line);
      if (attachment) {
        const photo = byPath.get(attachment[2]);
        if (photo && imageType.test(photo.data)) {
          const caption = escape(attachment[1].replace(/\\([\\[\]])/g,"$1"));
          blocks.push('<figure><img src="'+escape(photo.data)+'" alt="'+caption+'"><figcaption>'+caption+'</figcaption></figure>');
        }
        continue;
      }
      const item = /^(-|\d+\.)\s+(.+)$/.exec(line);
      if (item) {
        const type = item[1] === "-" ? "ul" : "ol";
        if (list !== type) { endList(); list = type; blocks.push("<"+list+">"); }
        else blocks.push("</li>");
        const value = type === "ol" ? ' value="'+item[1].slice(0,-1)+'"' : "";
        blocks.push("<li"+value+">"+escape(item[2]));
        continue;
      }
      if (list && /^\s+\S/.test(line)) {
        blocks.push('<div class="continuation">'+escape(line.trimStart().replace(/^-\s/,""))+'</div>');
        continue;
      }
      endList();
      if (!line.trim()) continue;
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      const tag = heading ? "h"+heading[1].length : "p";
      blocks.push("<"+tag+">"+escape(heading ? heading[2] : line)+"</"+tag+">");
    }
    endList();
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'">'+
      '<title>'+escape(name)+'</title><style>'+
      'html{background:#f5f1e8;color:#213449;font:16px/1.75 "Microsoft YaHei",sans-serif}body{margin:0}main{box-sizing:border-box;max-width:52rem;min-height:100vh;margin:auto;padding:clamp(1.2rem,5vw,4rem);background:#fffdf9;overflow-wrap:anywhere}'+
      'h1,h2,h3{font-family:"Noto Serif SC",SimSun,Georgia,serif;line-height:1.35}h1{font-size:clamp(1.6rem,4vw,2.5rem);border-bottom:2px solid #a48753;padding-bottom:.7rem}h2{font-size:1.35rem;margin-top:2rem}p,li,.continuation{white-space:pre-wrap}ul,ol{padding-left:1.6em}li{margin:.7em 0}.continuation,figcaption{color:#53616a}figure{margin:.8em 0 1.2em}img{display:block;max-width:100%;max-height:72vh;object-fit:contain;border-radius:5px}figcaption{margin-top:.3em;font-size:.85em}'+
      '@media print{html,main{background:white}main{padding:0;max-width:none;min-height:0}figure{break-inside:avoid}img{max-height:17cm}h2{break-after:avoid}}</style></head><body><main>'+
      blocks.join("\n")+'</main></body></html>';
  }
  async function exportReport(text,name,photos) {
    if (!hasPhotos(text,photos)) return window.atlasBackup.saveReport(plainText(text),name);
    return window.atlasBackup.saveIllustratedReport(illustratedHTML(text,name,photos),name);
  }
  return {catalog,markdown,plainText,hasPhotos,exportReport};
})();
