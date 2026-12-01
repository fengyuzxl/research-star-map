"use strict";

// The screen and PNG exporter use the same chart plate. Its decoration has
// no input events and is independent of graph coordinates and magnification.
(() => {
  const ink = "#26384a";
  const brass = "#98702e";
  const paper = "#f7f2e8";
  const plates = {};
  let grain;
  function seeded(start) {
    let seed = start;
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }
  function paperGrain() {
    if (grain) return grain;
    grain = document.createElement("canvas");
    grain.width = grain.height = 144;
    const ctx = grain.getContext("2d");
    const random = seeded(20913);
    const img = ctx.createImageData(144,144);
    for (let i = 0; i < img.data.length; i += 4) {
      const r = random();
      img.data[i] = r < .5 ? 113 : 255;
      img.data[i+1] = r < .5 ? 91 : 253;
      img.data[i+2] = r < .5 ? 62 : 246;
      img.data[i+3] = Math.round(random()*11);
    }
    ctx.putImageData(img,0,0);
    return grain;
  }
  function sparkle(ctx,x,y,long,short,color) {
    ctx.save(); ctx.translate(x,y);
    ctx.beginPath(); ctx.moveTo(0,-long);
    ctx.quadraticCurveTo(short,-short,long,0);
    ctx.quadraticCurveTo(short,short,0,long);
    ctx.quadraticCurveTo(-short,short,-long,0);
    ctx.quadraticCurveTo(-short,-short,0,-long);
    ctx.closePath();ctx.fillStyle=color;ctx.fill();ctx.restore();
  }
  function rose(ctx,x,y,r) {
    ctx.save(); ctx.translate(x,y);
    ctx.strokeStyle = brass;ctx.lineWidth = .85;
    ctx.beginPath();ctx.arc(0,0,r*.52,0,Math.PI*2);ctx.stroke();
    for (let i=0;i<8;i++) {
      const angle=i*Math.PI/4, length=i%2?r*.58:r;
      ctx.save();ctx.rotate(angle);
      ctx.beginPath();ctx.moveTo(0,-length);ctx.lineTo(r*.12,0);ctx.lineTo(0,0);
      ctx.fillStyle=brass;ctx.fill();ctx.stroke();
      ctx.beginPath();ctx.moveTo(0,-length);ctx.lineTo(-r*.12,0);ctx.lineTo(0,0);ctx.closePath();
      ctx.fillStyle=paper;ctx.fill();ctx.stroke();ctx.restore();
    }
    ctx.restore();
  }
  function engraving(ctx,name,x,y,width,alpha=1) {
    const img=plates[name];
    if (!img || !img.complete || !img.naturalWidth) return;
    ctx.save();ctx.globalAlpha=alpha;
    ctx.drawImage(img,x,y,width,width*img.naturalHeight/img.naturalWidth);
    ctx.restore();
  }
  function corner(ctx,x,y,sx,sy,scale) {
    ctx.save();ctx.translate(x,y);ctx.scale(sx*scale,sy*scale);
    ctx.lineWidth=.9;ctx.strokeStyle="#795d34";
    ctx.beginPath();ctx.moveTo(1,37);ctx.bezierCurveTo(4,34,8,23,7,15);
    ctx.bezierCurveTo(14,15,23,11,26,5);ctx.bezierCurveTo(30,9,33,6,36,2);
    ctx.moveTo(5,3);ctx.bezierCurveTo(21,5,18,14,11,12);ctx.bezierCurveTo(16,10,11,6,5,3);
    ctx.moveTo(3,5);ctx.bezierCurveTo(4,21,13,22,12,16);ctx.bezierCurveTo(8,20,7,11,3,5);
    ctx.moveTo(1,26);ctx.bezierCurveTo(5,24,8,21,3,17);ctx.moveTo(15,4);ctx.bezierCurveTo(18,10,22,6,24,1);ctx.stroke();
    ctx.restore();
  }
  function drawAtlasBackdrop(ctx,w,h) {
    if (!ctx || w<=0 || h<=0) return;
    ctx.save();
    ctx.fillStyle=paper;ctx.fillRect(0,0,w,h);
    const wash=ctx.createRadialGradient(w*.48,h*.48,5,w*.48,h*.48,Math.max(w,h)*.62);
    wash.addColorStop(0,"#fcf9f2");wash.addColorStop(1,"#f0e8d9");
    ctx.fillStyle=wash;ctx.fillRect(0,0,w,h);
    ctx.fillStyle=ctx.createPattern(paperGrain(),"repeat");ctx.fillRect(0,0,w,h);
    ctx.save();
    ctx.beginPath();ctx.rect(9,9,Math.max(0,w-18),Math.max(0,h-18));ctx.clip();
    const cx=w*.50,cy=h*.50, rx=w*.409, ry=h*.565;
    const tiny=w<580 || h<380;
    // An engraved polar chart, slightly elliptical as in a printed plate.
    const arcs=[.23,.43,.62,.81,1,1.008,1.17];
    for (const t of arcs) {
      const isRim=t===1 || t===1.008;
      ctx.beginPath();ctx.setLineDash(isRim?[]:[4,4]);
      ctx.strokeStyle=isRim?"rgba(146,105,43,.76)":"rgba(58,65,64,.32)";
      ctx.lineWidth=t===1?.9:.65;
      ctx.ellipse(cx,cy,rx*t,ry*t,0,0,Math.PI*2);ctx.stroke();
    }
    ctx.setLineDash([]);
    for (let angle=0;angle<360;angle++) {
      const r=angle*Math.PI/180, dx=Math.cos(r),dy=-Math.sin(r);
      if (angle%15===0) {
        ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx+rx*dx,cy+ry*dy);
        ctx.setLineDash([3,4]);ctx.strokeStyle="rgba(86,84,76,.23)";ctx.lineWidth=.65;ctx.stroke();ctx.setLineDash([]);
      }
      if (tiny && angle%2) continue;
      const x=cx+rx*dx,y=cy+ry*dy,unitX=dx/rx,unitY=dy/ry;
      const norm=Math.hypot(unitX,unitY), tick=angle%15===0?8:angle%5===0?5:2.5;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-unitX*tick/norm,y-unitY*tick/norm);
      ctx.lineWidth=angle%5===0?.8:.52;ctx.strokeStyle="rgba(116,89,48,.68)";ctx.stroke();
      if (!tiny && angle%30===0) {
        // The southwest caption sits just above the telescope barrel.
        const textX=x+unitX*18/norm-(angle===210?Math.min(20,w*.019):0);
        const textY=y+unitY*16/norm-(angle===210?Math.min(10,h*.016):0);
        if (textY>48 && textY<h-38) {
          ctx.fillStyle=ink;ctx.font='13px Georgia,serif';
          ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(angle+"°",textX,textY);
        }
      }
    }
    const random=seeded(1138);
    for (let i=0;i<Math.min(165,w*h/5800);i++) {
      const x=random()*w,y=random()*h, a=random();
      if (a>.83) sparkle(ctx,x,y,1.5+a,.35,"rgba(39,55,74,.76)");
      else {ctx.beginPath();ctx.fillStyle="rgba(43,60,82,"+(a*.45+.28)+")";ctx.arc(x,y,a*.65+.47,0,Math.PI*2);ctx.fill();}
    }
    const unit=Math.min(1.18,w/1000,h/610);
    const armW=116*unit, scopeW=165*unit, bookW=140*unit, moonW=145*unit;
    if (w>=350 && h>=145) {
      engraving(ctx,"armillary",Math.max(14,23*unit),Math.max(12,18*unit),armW,.94);
      engraving(ctx,"telescope",Math.max(14,17*unit),h-160*unit,scopeW,.90);
      engraving(ctx,"moons",w-moonW-Math.max(14,18*unit),Math.max(12,21*unit),moonW,.90);
      engraving(ctx,"books",w-bookW-Math.max(14,18*unit),h-109*unit,bookW,.89);
    }
    rose(ctx,w*.50,Math.max(20,32*unit),Math.max(10,16*unit));
    ctx.restore();
    const gap=5;
    ctx.strokeStyle="rgba(43,52,61,.70)";ctx.lineWidth=.8;
    ctx.strokeRect(gap+.5,gap+.5,w-gap*2-1,h-gap*2-1);
    ctx.strokeStyle="rgba(147,115,64,.53)";ctx.strokeRect(gap+3.5,gap+3.5,w-gap*2-7,h-gap*2-7);
    const c=tiny?.62:.87;
    corner(ctx,9,9,1,1,c);corner(ctx,w-9,9,-1,1,c);
    corner(ctx,9,h-9,1,-1,c);corner(ctx,w-9,h-9,-1,-1,c);
    ctx.restore();
  }
  window.drawAtlasBackdrop = drawAtlasBackdrop;
  const canvas=document.getElementById("night");
  const ctx=canvas?.getContext("2d");
  function drawScreen() {
    if (!ctx) return;
    const {width:w,height:h}=canvas.getBoundingClientRect();
    if (!w || !h) return;
    const dpr=Math.min(window.devicePixelRatio || 1,2);
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);drawAtlasBackdrop(ctx,w,h);
  }
  window.atlasBackdropReady=Promise.all(Object.entries(window.atlasPlates || {}).map(async ([key,data])=>{
    const img=new Image();img.src=data;await img.decode();plates[key]=img;
    if (key==="sprig") document.documentElement.style.setProperty("--sprig","url("+data+")");
  })).then(drawScreen);
  if (canvas) new ResizeObserver(drawScreen).observe(canvas);
  drawScreen();
})();
