"use strict";

// Draw from document coordinates so zoom, selection and the inspector cannot crop the export.
window.renderAtlasPNG = async function renderAtlasPNG(model, name = "科研星图") {
  if (!model.nodes.length) throw Error("请先添加一颗星。");
  await window.atlasBackdropReady;
  const width = Math.min(2304, Math.max(1280, Math.ceil(Math.sqrt(model.nodes.length) * 140)));
  const height = Math.round(width * 0.625);
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("无法创建图片画布。");
  ctx.scale(2, 2);
  window.drawAtlasBackdrop(ctx, width, height);

  const ink = "#1b3046", brass = "#916b28", paper = "#f8f3e9";
  const points = new Map();
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const n of model.nodes) {
    left = Math.min(left, n.x); right = Math.max(right, n.x);
    top = Math.min(top, n.y); bottom = Math.max(bottom, n.y);
    points.set(n.id, {node:n, degree:0});
  }
  const fit = Math.min(width * .65 / Math.max(1, right-left), height * .64 / Math.max(1, bottom-top));
  for (const p of points.values()) {
    p.x = width / 2 + (p.node.x - (left + right) / 2) * fit;
    p.y = height / 2 + (p.node.y - (top + bottom) / 2) * fit;
  }
  ctx.lineWidth = 1.55; ctx.strokeStyle = "#35485b";
  ctx.beginPath();
  for (const edge of model.edges) {
    const a = points.get(edge.from), b = points.get(edge.to);
    if (!a || !b) continue;
    a.degree++; b.degree++;
    ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();

  const ordered = [...points.values()].sort((a,b) => b.degree-a.degree);
  const outline = new Path2D(window.atlasStarMark.outline);
  const shade = new Path2D(window.atlasStarMark.shade);
  // Coarse bins keep label placement local even in maps with many stars.
  const occupied = new Set(), bin = 6;
  function cells({x,y,w,h}) {
    const result = [];
    for (let col=Math.floor((x-w/2)/bin); col<=Math.floor((x+w/2)/bin); col++)
      for (let row=Math.floor((y-h/2)/bin); row<=Math.floor((y+h/2)/bin); row++)
        result.push(col+","+row);
    return result;
  }
  function reserve(rect) {
    for (const cell of cells(rect)) occupied.add(cell);
  }
  function overlap(rect) {
    return cells(rect).reduce((count,cell)=>count+Number(occupied.has(cell)),0);
  }
  function printable(x,y,w,h) {
    // Leave space below the map for its name and node count.
    return {x:Math.min(width-w/2-10,Math.max(w/2+10,x)),
      y:Math.min(height-h/2-68,Math.max(h/2+10,y)),w,h};
  }
  function fitText(value,limit,maxWidth) {
    const chars=Array.from(value);
    let length=Math.min(limit,chars.length);
    let text=chars.slice(0,length).join("")+(length<chars.length?"…":"");
    while (length && ctx.measureText(text).width>maxWidth) {
      text=chars.slice(0,--length).join("")+"…";
    }
    return text;
  }
  function drawLabel(text,rect,color) {
    ctx.strokeStyle=paper;ctx.lineWidth=4;ctx.strokeText(text,rect.x,rect.y);
    ctx.fillStyle=color;ctx.fillText(text,rect.x,rect.y);
  }
  const compact = points.size > 60;
  for (const p of ordered) {
    const r = compact ? 6 : (p.degree > 1 ? 16 : 10);
    p.radius = r;
    const halo = !compact && p.degree>1 ? r*1.55 : r;
    p.halo = halo;
    reserve({x:p.x,y:p.y,w:2*halo,h:2*halo});
    ctx.save(); ctx.translate(p.x,p.y);
    if (!compact && p.degree > 1) {
      ctx.strokeStyle=brass; ctx.lineWidth=1.1;
      for (const s of [1.32,1.55]) {ctx.beginPath();ctx.arc(0,0,r*s,0,2*Math.PI);ctx.stroke();}
    }
    ctx.scale(r/19,r/19);
    ctx.fillStyle=paper;ctx.beginPath();ctx.arc(0,0,15.5,0,2*Math.PI);ctx.fill();
    ctx.fillStyle=ink;ctx.fill(outline);ctx.fillStyle="#3b5264";ctx.fill(shade);
    ctx.restore();
  }
  // Reserve an album's entire footprint before placing nearby titles and introductions.
  // Decode only the visible tiles, one at a time, so large original photos can be released.
  for (const p of ordered) {
    const images=p.node.images;
    if (!images?.length) continue;
    const layout=window.atlasPhotos.layout(images.length,compact);
    const dx=Math.ceil(.75*p.halo)+3, dy=Math.ceil(.55*p.halo)+3;
    const rect=printable(p.x+dx+layout.width/2,p.y+dy+layout.height/2,layout.width,layout.height);
    reserve(rect);
    const x=rect.x-rect.w/2, y=rect.y-rect.h/2;
    for (const tile of layout.tiles) {
      ctx.save();
      ctx.translate(x+tile.x+tile.width/2,y+tile.y+tile.height/2);
      ctx.rotate(tile.angle*Math.PI/180);
      await drawPhoto(tile.width,tile.height,images[tile.index]?.data);
      ctx.restore();
    }
    if (layout.badge) {
      const count=images.length>99?"99+":String(images.length);
      const cx=x+layout.badge.x, cy=y+layout.badge.y;
      ctx.font='600 10px "Microsoft YaHei UI",sans-serif';
      ctx.textAlign="center";ctx.textBaseline="middle";
      const badgeWidth=Math.max(15,ctx.measureText(count).width+6);
      ctx.beginPath();ctx.roundRect(cx-badgeWidth/2,cy-7,badgeWidth,14,7);
      ctx.fillStyle="#253b4c";ctx.fill();ctx.strokeStyle=paper;ctx.lineWidth=1;ctx.stroke();
      ctx.fillStyle="#fffdf7";ctx.fillText(count,cx,cy);
    }
  }
  async function drawPhoto(w,h,data) {
    const x=-w/2, y=-h/2;
    ctx.beginPath();ctx.roundRect(x,y,w,h,4);
    ctx.fillStyle="#fffdf7";ctx.fill();
    ctx.strokeStyle="#a89c82";ctx.lineWidth=.9;ctx.stroke();
    const inset=2, innerW=w-2*inset, innerH=h-2*inset;
    ctx.beginPath();ctx.roundRect(x+inset,y+inset,innerW,innerH,2.5);
    ctx.clip();
    ctx.fillStyle="#ded7c8";ctx.fill();
    const image=new Image();
    try {
      if (typeof data==="string" && /^data:image\/(png|jpeg|webp|gif|bmp);base64,/i.test(data)) {
        image.src=data;
        await image.decode();
        const scale=Math.max(innerW/image.naturalWidth,innerH/image.naturalHeight);
        const cropW=innerW/scale, cropH=innerH/scale;
        ctx.drawImage(image,(image.naturalWidth-cropW)/2,(image.naturalHeight-cropH)/2,cropW,cropH,
          x+inset,y+inset,innerW,innerH);
        return;
      }
    } catch {
      // An unreadable attachment should not prevent exporting the other work.
    } finally {
      image.removeAttribute("src");
    }
    ctx.strokeStyle="#847c6d";ctx.lineWidth=1.4;
    ctx.beginPath();ctx.moveTo(-5,3);ctx.lineTo(-1,-2);ctx.lineTo(2,1);ctx.lineTo(4,-1);ctx.lineTo(6,3);ctx.stroke();
  }
  ctx.textAlign="center";ctx.textBaseline="middle";ctx.lineJoin="round";
  const font=compact?13:19;
  ctx.font="600 "+font+'px "Microsoft YaHei UI",sans-serif';
  for (const p of ordered) {
    const label=fitText(p.node.title.trim() || "未命名星点",compact?18:30,width*.19);
    const w=ctx.measureText(label).width+8, h=font+6;
    const off=p.radius*(p.degree>1?1.6:1)+h*.5+5;
    const options=[[p.x,p.y+off],[p.x,p.y-off],[p.x+w*.5+off,p.y],[p.x-w*.5-off,p.y]];
    let minOverlap=Infinity;
    for (const [x,y] of options) {
      const placed=printable(x,y,w,h), cost=overlap(placed);
      if (cost<minOverlap) {p.label=placed;minOverlap=cost;}
      if (!cost) break;
    }
    reserve(p.label);
    drawLabel(label,p.label,ink);
  }
  // Give titles priority. Print each introduction immediately beside its own
  // title when there is space; a second, shorter line can fit tightly grouped stars.
  const introFont=compact?11:14;
  ctx.font=introFont+'px "Microsoft YaHei UI",sans-serif';
  for (const p of ordered) {
    const intro=window.atlasNodeIntro.text(p.node);
    if (!intro) continue;
    const h=introFont+4;
    const dy=(p.label.h+h)/2+bin;
    let placed=false;
    for (const limit of [width*.18,width*.11]) {
      const text=fitText(intro,compact?16:24,limit);
      const w=ctx.measureText(text).width+8;
      for (const y of [p.label.y+dy,p.label.y-dy]) {
        const rect=printable(p.label.x,y,w,h);
        if (overlap(rect)) continue;
        drawLabel(text,rect,"#594e3c");
        reserve(rect);
        placed=true;
        break;
      }
      if (placed) break;
    }
  }
  ctx.textAlign="center";ctx.font='600 18px "Microsoft YaHei UI",sans-serif';
  ctx.fillStyle=ink;ctx.strokeStyle=paper;ctx.lineWidth=5;
  const mapName = Array.from(name);
  const heading = mapName.length>36 ? mapName.slice(0,35).join("")+"…" : name;
  ctx.strokeText(heading,width/2,height-49,width*.6);ctx.fillText(heading,width/2,height-49,width*.6);
  ctx.font='13px "Microsoft YaHei UI",sans-serif';
  const caption=model.nodes.length+" 颗星  ·  "+model.edges.length+" 条连线";
  ctx.strokeText(caption,width/2,height-27);ctx.fillText(caption,width/2,height-27);
  return new Promise((resolve,reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob); else reject(Error("生成图片失败，请重试。"));
  },"image/png"));
};
