"use strict";

window.createAtlasGalaxy = function createAtlasGalaxy(container, onOpen) {
  const make = (tag, cls, parent) => {
    const el = document.createElement(tag);
    el.className = cls;
    if (parent) parent.append(el);
    return el;
  };
  container.classList.add("atlas-galaxy");
  const stage = make("div", "galaxy-stage", container);
  stage.tabIndex = 0;
  stage.setAttribute("role", "group");
  stage.setAttribute("aria-label", "银河星图总览。点击星点打开，拖动平移，滚轮缩放。可用方向键平移，Home 回到全览。");
  const plate = make("img", "galaxy-plate", stage);
  plate.alt="";
  plate.draggable=false;
  plate.src="galaxy-plate.webp";
  const marks = make("div", "galaxy-marks", stage);
  const frame = make("div", "galaxy-frame", stage);
  frame.setAttribute("aria-hidden","true");
  const footer = make("div", "galaxy-footer", container);
  const key = make("div", "galaxy-key", footer);
  const count = make("span", "galaxy-count", key);
  const legend = make("span", "galaxy-current-key", key);
  legend.textContent = "当前星图";
  const nav = make("div", "galaxy-tools", footer);
  nav.setAttribute("role","group");
  nav.setAttribute("aria-label","银河视图控制");
  function control(cls, label, symbol, action) {
    const b = make("button", cls, nav);
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.title = label;
    b.textContent = symbol;
    b.onclick = action;
    return b;
  }
  const out = control("galaxy-zoom-out","缩小银河","−",()=>zoomAt(1/1.4));
  const indicator = make("output", "galaxy-scale", nav);
  indicator.setAttribute("aria-label","缩放比例");
  const plus = control("galaxy-zoom-in","放大银河","＋",()=>zoomAt(1.4));
  const home = control("galaxy-fit","显示全部星图","全览",fit);
  const camera = {x:0,y:0,z:1};
  let w=0,h=0,busy=false,raf=0,drag=null,maxZoom=8;
  let stars=[],active=null;
  const measure = document.createElement("canvas").getContext("2d");
  const ellipsis = name => Array.from(name.slice(0,210)).slice(0,48).join("");
  const clamp = (v,a,b)=>Math.max(a,Math.min(b,v));
  function configurePositions() {
    // For small libraries use widely separated positions across the disc.
    // A golden-angle spiral fills larger libraries without stacking their orbits.
    const presets={
      1:[[0,0]],2:[[-.53,.28],[.50,-.32]],
      3:[[-.57,.24],[-.04,-.59],[.58,.18]],
      4:[[-.56,.24],[-.12,-.58],[.59,-.08],[.12,.60]],
      5:[[-.66,.24],[-.22,-.62],[.52,-.35],[.46,.47],[-.22,.67]]
    };
    const positions=presets[stars.length];
    for (let i=0;i<stars.length;i++) {
      const p=stars[i];
      if (positions) [p.u,p.v]=positions[i];
      else {
        const a=i*Math.PI*(3-Math.sqrt(5))+.5;
        const r=.91*Math.sqrt((i+.42)/stars.length);
        p.u=r*Math.cos(a); p.v=r*Math.sin(a);
      }
    }
    maxZoom=Math.max(6,Math.ceil(Math.sqrt(stars.length)*1.5));
  }
  function limits() {
    camera.z=clamp(camera.z,1,maxZoom);
    const cx=(camera.z-1)*w/2, cy=(camera.z-1)*h/2;
    camera.x=clamp(camera.x,-cx,cx);
    camera.y=clamp(camera.y,-cy,cy);
  }
  function schedule() {
    if (!raf) raf=requestAnimationFrame(draw);
  }
  function draw() {
    raf=0;
    const width=stage.clientWidth, height=stage.clientHeight;
    if (!width || !height) return;
    if (w && h && (width!==w || height!==h)) {
      camera.x*=width/w;camera.y*=height/h;
    }
    w=width;h=height;limits();
    plate.style.transform="translate("+camera.x+"px,"+camera.y+"px) scale("+camera.z+")";
    indicator.value=Math.round(100*camera.z)+"%";
    plus.disabled=busy || camera.z>=maxZoom;
    out.disabled=busy || camera.z<=1;
    home.disabled=busy;
    const positions=[];
    for (const p of stars) {
      p.x=(w/2)+camera.x+p.u*(w/2-18)*camera.z;
      p.y=(h/2)+camera.y+p.v*(h/2-21)*camera.z;
      p.button.style.left=p.x+"px";p.button.style.top=p.y+"px";
      if(p.x>=0 && p.y>=0 && p.x<=w && p.y<=h) positions.push(p);
    }
    positionLabels(positions);
  }
  function positionLabels(visible) {
    // Reserve space around each mark, then allocate a collision-free adjacent
    // spot for its text. Dense labels return as the user zooms or tabs to a map.
    const bins=new Map(), binSize=48;
    function cells(r) {
      const keys=[];
      for(let x=Math.floor(r.l/binSize);x<=Math.floor(r.r/binSize);x++)
        for(let y=Math.floor(r.t/binSize);y<=Math.floor(r.b/binSize);y++)keys.push(x+","+y);
      return keys;
    }
    function reserve(rect) {
      for(const k of cells(rect)){if(!bins.has(k))bins.set(k,[]);bins.get(k).push(rect);}
    }
    function free(r) {
      return cells(r).every(k=>!bins.get(k)?.some(a=>a.l<r.r&&r.l<a.r&&a.t<r.b&&r.t<a.b));
    }
    for(const p of visible) reserve({l:p.x-12,r:p.x+12,t:p.y-12,b:p.y+12});
    for(const p of visible.slice().sort((a,b)=>Number(b.id===active)-Number(a.id===active))) {
      const labelWidth=Math.min(w-12,Math.max(58,Math.min(w<460?131:202,p.width)));
      const left=clamp(p.x-labelWidth/2,6,w-labelWidth-6);
      const opt=[[left,p.y+15],[left,p.y-39],[p.x+17,p.y-12],[p.x-labelWidth-17,p.y-12]];
      const spot=opt.find(([x,y])=>x>=4&&x+labelWidth<=w-4&&y>=4&&y+23<=h-4&&free({l:x-1,t:y-1,r:x+labelWidth+1,b:y+24}));
      const [x,y]=spot || [left,clamp(p.y+15,4,h-27)];
      if(spot) reserve({l:x-2,t:y-2,r:x+labelWidth+2,b:y+25});
      p.button.classList.toggle("compact-label",!spot && p.id!==active);
      p.label.style.width=labelWidth+"px";
      p.label.style.left=(x-p.x+12)+"px";p.label.style.top=(y-p.y+12)+"px";
    }
  }
  function fit() { camera.z=1;camera.x=0;camera.y=0;schedule(); }
  function zoomAt(factor, x=w/2, y=h/2) {
    if(busy)return;
    const z=clamp(camera.z*factor,1,maxZoom), ratio=z/camera.z;
    camera.x=(x-w/2)*(1-ratio)+camera.x*ratio;
    camera.y=(y-h/2)*(1-ratio)+camera.y*ratio;
    camera.z=z;limits();schedule();
  }
  function update(items, activeId) {
    active=activeId;
    const fragment=document.createDocumentFragment();
    if(measure) measure.font='600 14px "Microsoft YaHei UI", sans-serif';
    stars=items.map(item=>{
      const b=make("button","galaxy-node",fragment);
      b.type="button";b.dataset.mapId=item.id;b.title=item.name;
      b.setAttribute("aria-label","打开星图「"+item.name+"」");
      if(item.id===activeId)b.setAttribute("aria-current","true");
      b.disabled=busy;
      make("span","galaxy-glyph",b).setAttribute("aria-hidden","true");
      const label=make("span","galaxy-label",b);label.textContent=item.name;
      const p={id:item.id,button:b,label,width:Math.ceil(measure?.measureText(ellipsis(item.name)).width || 120)+17};
      b.onclick=()=>{if(!busy)onOpen(item.id);};
      b.onfocus=()=>{
        if(!w || !h || !Number.isFinite(p.x))return;
        if(p.x<23||p.x>w-23||p.y<23||p.y>h-23){
          camera.x-=p.x-w/2;camera.y-=p.y-h/2;limits();schedule();
        }
      };
      return p;
    });
    marks.replaceChildren(fragment);
    count.textContent=items.length+" 张星图"; legend.hidden=!items.some(item=>item.id===active);
    configurePositions();fit();
  }
  function setBusy(value) {
    busy=Boolean(value);
    for(const p of stars)p.button.disabled=busy;
    plus.disabled=busy || camera.z>=maxZoom;
    out.disabled=busy || camera.z<=1;
    home.disabled=busy;
  }
  stage.addEventListener("wheel", e=>{
    if(busy)return;
    e.preventDefault();
    const rect=stage.getBoundingClientRect();
    zoomAt(Math.exp(-Math.sign(e.deltaY)*.18),e.clientX-rect.left,e.clientY-rect.top);
  },{passive:false});
  stage.addEventListener("pointerdown", e=>{
    if(busy || drag || e.button!==0 || e.target.closest("button"))return;
    stage.focus({preventScroll:true});stage.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX-camera.x,y:e.clientY-camera.y};
    stage.classList.add("is-dragging");
  });
  stage.addEventListener("pointermove", e=>{
    if(!drag||drag.id!==e.pointerId||busy)return;
    camera.x=e.clientX-drag.x;camera.y=e.clientY-drag.y;limits();schedule();
  });
  function endDrag(){drag=null;stage.classList.remove("is-dragging");}
  stage.addEventListener("lostpointercapture",endDrag);
  stage.addEventListener("pointerup",endDrag);
  stage.addEventListener("pointercancel",endDrag);
  stage.addEventListener("keydown", e=>{
    if (busy || e.target!==stage)return;
    if (e.key==="Home") fit();
    else if(e.key==="+" || e.key==="=") zoomAt(1.4);
    else if(e.key==="-") zoomAt(1/1.4);
    else if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) {
      const step=40;
      camera.x+=e.key==="ArrowLeft"?step:e.key==="ArrowRight"?-step:0;
      camera.y+=e.key==="ArrowUp"?step:e.key==="ArrowDown"?-step:0;
      limits();schedule();
    } else return;
    e.preventDefault();
  });
  new ResizeObserver(schedule).observe(stage);
  return {update,setBusy,fit};
};
