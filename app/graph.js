(function () {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const MIN_ZOOM = 0.035;
  const MAX_ZOOM = 4;
  const photoTargetSize = 44;
  const photoTargetGap = 4;
  const labelFace = '"STIX Two Text", "Noto Serif SC", "Songti SC", SimSun, Georgia, serif';
  const introFace = '"Microsoft YaHei UI", sans-serif';
  const starMark = Object.freeze({
    outline:"M0-19C2.7-7 6.8-3.3 19 0C6.8 3.3 2.7 7 0 19C-2.7 7-6.8 3.3-19 0C-6.8-3.3-2.7-7 0-19Z",
    shade:"M0-17V0H-16Q-3-3 0-17Z"
  });
  window.atlasStarMark = starMark;

  function element(name, attributes = {}, parent) {
    const item = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attributes)) item.setAttribute(key, value);
    if (parent) parent.append(item);
    return item;
  }

  // The camera scales positions only. The point targets, labels, and strokes
  // stay legible even when the whole map is zoomed out.
  window.createStarGraph = function createStarGraph(svg, callbacks) {
    svg.classList.add("star-graph");
    svg.setAttribute("tabindex", "0");
    svg.setAttribute("role", "group");
    svg.setAttribute("aria-label", "星图画布，双击空白处添加星点。Tab 选择星点、相片或放大按钮，左右键可翻看相片。");
    svg.style.touchAction = "none";
    svg.style.userSelect = "none";
    const fx = element("style", {}, svg);
    fx.textContent = ".star-graph .star-point{outline:none;cursor:pointer}.star-graph .star-key-ring{opacity:0}.star-graph .star-point:focus-visible .star-key-ring{opacity:1}.star-graph .star-point:hover .star-text{fill:#76551f}.star-graph[data-mode=link] .star-point{cursor:crosshair}";
    fx.textContent += `
      .star-photos {cursor:pointer;outline:none}
      .star-photo-zoom {cursor:zoom-in;outline:none}
      .photo-ring,.lens-ring {stroke:transparent;pointer-events:none}
      .star-photos:focus-visible .photo-ring,.star-photo-zoom:focus-visible .lens-ring {stroke:#785722}
      .star-graph[data-mode=link] :is(.star-photos,.star-photo-zoom) {cursor:crosshair}
      @media (hover:hover) {
        .star-photos:hover .cover-border {stroke:#89652e;stroke-width:1.6}
        .star-photo-zoom:hover .lens-bg {fill:#f5e7c7;stroke:#89652e}
      }
      .star-photos:active .cover-border {stroke:#654c27;stroke-width:2}
      .star-photo-zoom:active .lens-bg {fill:#ead2a1;stroke:#654c27}
    `;
    const defs = element("defs",{},svg);
    const clipId = "photo-frame-" + crypto.randomUUID();
    const clip = element("clipPath",{id:clipId,clipPathUnits:"objectBoundingBox"},defs);
    element("rect",{width:1,height:1,rx:.08,ry:.11},clip);
    const edgesLayer = element("g", {"aria-hidden":"true","pointer-events":"none"}, svg);
    const linkPreview = element("line", {
      stroke:"#95691d", "stroke-width":1.4, "stroke-dasharray":"4 6",
      display:"none", "pointer-events":"none", "aria-hidden":"true"
    }, svg);
    const starsLayer = element("g", {}, svg);
    const camera = {x:0, y:0, zoom:1};
    const nodes = new Map();
    let edges = [];
    let selected = null;
    let tool = "select";
    let linkingFrom = null;
    let cursor = null;
    let press = null;
    let lastBlankTap = null;
    let recentCreation = null;
    let size = {w:0,h:0};
    let firstFit = true;
    let fitOnResize = true;
    let minimumZoom = MIN_ZOOM;
    let animation = 0;
    const measureContext = document.createElement("canvas").getContext("2d");
    if (measureContext) measureContext.font = "bold 24px " + labelFace;
    const introMeasure = document.createElement("canvas").getContext("2d");
    const thumbnails = new WeakMap();

    // Decode only the displayed covers and retain a small crop as long as
    // the original image record is reachable, including through undo.
    function thumbnail(photo) {
      if (!thumbnails.has(photo)) {
        const small = (async () => {
          const source = new Image();
          source.src=photo.data;
          await source.decode();
          const canvas = document.createElement("canvas");
          canvas.width=144; canvas.height=102;
          const scale=Math.max(canvas.width/source.naturalWidth,canvas.height/source.naturalHeight);
          const w=canvas.width/scale, h=canvas.height/scale;
          const ctx=canvas.getContext("2d");
          ctx.drawImage(source,(source.naturalWidth-w)/2,(source.naturalHeight-h)/2,w,h,0,0,canvas.width,canvas.height);
          return canvas.toDataURL("image/png");
        })().catch(()=>photo.data);
        thumbnails.set(photo,small);
      }
      return thumbnails.get(photo);
    }

    function stopPhotoSlide(n) {
      cancelAnimationFrame(n.slideFrame);
      n.slideFrame=0;
      n.neighbor?.remove();
      n.neighbor=n.neighborPhoto=null;
      n.strip?.removeAttribute("transform");
      n.slideOffset=0;
    }
    function photoImage(parent,photo,attrs) {
      const image=element("image",{preserveAspectRatio:"xMidYMid slice",...attrs},parent);
      thumbnail(photo).then(src=>image.setAttribute("href",src));
      return image;
    }
    function drawPhotos(n,compact) {
      stopPhotoSlide(n);
      if (!n.photoLayer) {
        n.photoLayer=element("g",{});
        n.g.after(n.photoLayer);
        n.photos=element("g",{class:"star-photos","data-photo-node-id":n.id,role:"button",tabindex:0},n.photoLayer);
      }
      const frame = window.atlasPhotos.layout(n.images.length,compact);
      const group=n.photos, count=n.images.length, current=n.photoIndex;
      const coverTargetWidth=Math.max(frame.width,photoTargetSize);
      const targetHeight=Math.max(frame.height,photoTargetSize);
      const name="「"+n.name+"」第 "+(current+1)+" 张，共 "+count+" 张。"+(count>1?"点按或左右滑动翻图":"点按放大");
      group.replaceChildren();
      group.dataset.photoIndex=String(current);
      group.setAttribute("aria-label",name);
      element("title",{},group).textContent=name;
      element("rect",{width:coverTargetWidth,height:targetHeight,fill:"transparent"},group);
      element("rect",{class:"photo-ring",x:1,y:1,width:coverTargetWidth-2,height:targetHeight-2,rx:5,
        fill:"none","stroke-width":1.8},group);
      for (const tile of frame.tiles) {
        const {index,x,y,width,height,angle}=tile;
        const face=element("g",{transform:"rotate("+angle+" "+(x+width/2)+" "+(y+height/2)+")",
          "pointer-events":"none","aria-hidden":"true"},group);
        element("rect",{x:x+1,y:y+2,width,height,rx:5,fill:"#253b4c",opacity:.22},face);
        element("rect",{class:index ? "back-border" : "cover-border",x,y,width,height,rx:5,fill:"#fffdf7",stroke:"#a89c82","stroke-width":.9},face);
        const bounds={x:x+2,y:y+2,width:width-4,height:height-4,"clip-path":"url(#"+clipId+")"};
        if (index) {
          photoImage(face,n.images[(current+index)%count],bounds);
        } else {
          const viewport=element("svg",{...bounds,overflow:"hidden"},face);
          n.strip=element("g",{},viewport);
          n.coverWidth=bounds.width; n.coverHeight=bounds.height;
          photoImage(n.strip,n.images[current],{class:"photo-cover-image",width:n.coverWidth,height:n.coverHeight});
        }
      }
      if (frame.badge) {
        const smallNumber=value=>value>99?"99+":String(value);
        const position=smallNumber(current+1)+"/"+smallNumber(count);
        const h=compact ? 13 : 16, w=position.length*(compact ? 5.5 : 6.3)+7;
        const x=Math.min(frame.badge.x,frame.width-w/2), y=frame.badge.y;
        element("rect",{x:x-w/2,y:y-h/2,width:w,height:h,rx:h/2,fill:"#253b4c",stroke:"#fffdf7","stroke-width":1},group);
        element("text",{class:"photo-position",x,y,dy:"0.34em","text-anchor":"middle","font-family":introFace,
          "font-size":compact ? 9 : 11,"font-weight":700,fill:"#fffdf7"},group).textContent=position;
        if (!n.zoomButton) {
          n.zoomButton=element("g",{class:"star-photo-zoom","data-photo-node-id":n.id,role:"button",tabindex:0},n.photoLayer);
          element("title",{},n.zoomButton);
          element("rect",{x:-photoTargetSize/2,y:-photoTargetSize/2,width:photoTargetSize,height:photoTargetSize,fill:"transparent"},n.zoomButton);
          element("circle",{class:"lens-ring",r:15,fill:"none","stroke-width":1.8},n.zoomButton);
          element("circle",{class:"lens-bg",r:11,fill:"#fffaf0",stroke:"#98876a"},n.zoomButton);
          element("circle",{cx:-1.3,cy:-1.3,r:3.6,fill:"none",stroke:"#324256","stroke-width":1.55},n.zoomButton);
          element("path",{d:"M1.4 1.4l3.3 3.3",stroke:"#324256","stroke-width":1.8,"stroke-linecap":"round"},n.zoomButton);
        }
        const zoomLabel="放大「"+n.name+"」的第 "+(current+1)+" 张照片";
        n.zoomButton.firstChild.textContent=zoomLabel;
        n.zoomButton.setAttribute("aria-label",zoomLabel);
        n.zoomButton.setAttribute("transform","translate("+(coverTargetWidth+photoTargetGap+photoTargetSize/2)+" "+(photoTargetSize/2)+")");
      } else if (n.zoomButton) {
        n.zoomButton.remove();
        n.zoomButton=null;
      }
      n.frame={width:coverTargetWidth+(count>1 ? photoTargetGap+photoTargetSize : 0),height:targetHeight};
      n.photoCompact=compact;
    }

    function slideOffset(n,offset) {
      n.slideOffset=offset;
      n.strip.setAttribute("transform","translate("+offset+" 0)");
    }
    function slideNeighbor(n,delta) {
      const count=n.images.length;
      const photo=n.images[(n.photoIndex+delta+count)%count];
      if (n.neighborPhoto!==photo) {
        n.neighbor?.remove();
        n.neighbor=photoImage(n.strip,photo,{class:"photo-neighbor-image",width:n.coverWidth,height:n.coverHeight});
        n.neighborPhoto=photo;
      }
      n.neighbor.setAttribute("x",delta*n.coverWidth);
    }
    function settleSlide(n,offset) {
      if (!offset || matchMedia("(prefers-reduced-motion: reduce)").matches) {stopPhotoSlide(n);return;}
      const start=performance.now();
      slideOffset(n,offset);
      function tick(time) {
        const progress=Math.min(1,(time-start)/160);
        if (progress>=1) {stopPhotoSlide(n);return;}
        slideOffset(n,offset*Math.pow(1-progress,3));
        n.slideFrame=requestAnimationFrame(tick);
      }
      n.slideFrame=requestAnimationFrame(tick);
    }
    function turnPhoto(id,delta,offset=0) {
      const n=nodes.get(id);
      if (!n?.frame || n.images.length<2) return;
      n.photoIndex=(n.photoIndex+delta+n.images.length)%n.images.length;
      drawPhotos(n,n.photoCompact);
      slideNeighbor(n,-delta);
      settleSlide(n,offset+delta*n.coverWidth);
    }
    function dragPhoto(id,dx) {
      const n=nodes.get(id);
      if (!n?.frame || n.images.length<2) return;
      if (n.slideFrame) stopPhotoSlide(n);
      slideNeighbor(n,dx<0?1:-1);
      slideOffset(n,Math.max(-n.coverWidth,Math.min(n.coverWidth,dx)));
    }
    function finishPhotoDrag(id,dx,commit) {
      const n=nodes.get(id);
      if (!n?.frame || n.images.length<2) return;
      if (commit && dx) turnPhoto(id,dx<0?1:-1,n.slideOffset);
      else if (n.slideOffset) settleSlide(n,n.slideOffset);
      else stopPhotoSlide(n);
    }
    function showPhotoPreview(id,index) {
      const n=nodes.get(id);
      if (!n?.images[index] || index===n.photoIndex) return;
      n.photoIndex=index;
      if (n.frame) drawPhotos(n,n.photoCompact);
    }
    function resetPhotoPreviews() {
      for (const n of nodes.values()) {
        stopPhotoSlide(n);
        n.photoIndex=0; n.frame=null;
      }
    }

    function textWidth(value) {
      return measureContext ? measureContext.measureText(value).width : Array.from(value).length * 16;
    }

    function shorten(value, limit) {
      if (textWidth(value) <= limit) return value;
      let part = "";
      for (const char of value) {
        if (textWidth(part + char + "…") > limit) break;
        part += char;
      }
      return part + "…";
    }

    function introLines(text, width, fontSize) {
      if (!text) return {lines:[],single:"",width:0,singleWidth:0};
      if (introMeasure) introMeasure.font = fontSize + "px " + introFace;
      const measure = value => introMeasure ? introMeasure.measureText(value).width : Array.from(value).length*fontSize;
      function takeLine(value, ellipsis) {
        if (measure(value) <= width) return value;
        let prefix = "";
        for (const char of value) {
          if (measure(prefix + char + ellipsis) > width) break;
          prefix += char;
        }
        return prefix.trimEnd() + ellipsis;
      }
      const first = takeLine(text,"");
      const rest = text.slice(first.length).trimStart();
      const lines = rest ? [first,takeLine(rest,"…")] : [first];
      const single = rest ? takeLine(text,"…") : first;
      return {lines,single,width:Math.max(...lines.map(measure)),singleWidth:measure(single)};
    }

    function createPoint(id) {
      const g = element("g", {class:"star-point","data-node-id":id,role:"button",tabindex:0}, starsLayer);
      const title = element("title", {}, g);
      const decoration = element("g", {"pointer-events":"none", "aria-hidden":"true"}, g);
      const body = element("g", {}, decoration);
      element("circle", {r:15.5,fill:"#f9f5eb"}, body);
      element("path", {
        d:starMark.outline,
        fill:"#1b3046",stroke:"#15273b","stroke-width":.7
      }, body);
      element("path", {d:starMark.shade,fill:"#3b5264",opacity:.61}, body);
      const selection = element("g", {fill:"none",stroke:"#916b28","stroke-width":1.25}, decoration);
      element("circle", {r:26,"stroke-dasharray":"37 3.84"}, selection);
      element("path", {d:"M0-34V-23M23 0H34M0 23V34M-34 0H-23"}, selection);
      element("circle", {r:36,class:"star-key-ring",fill:"none",stroke:"#283c50","stroke-dasharray":"2 4"}, decoration);
      element("circle", {r:25,fill:"transparent"}, g);
      const label = element("text", {
        class:"star-text","text-anchor":"middle","font-family":labelFace,
        "font-size":22,"font-weight":700,fill:"#172a40",
        stroke:"#faf6ed","stroke-width":4,"stroke-linejoin":"round","paint-order":"stroke",
        dy:"0.34em"
      }, g);
      const intro = element("text", {
        class:"star-intro","text-anchor":"middle","font-family":introFace,fill:"#45453d",
        stroke:"#faf6ed","stroke-width":3.6,"stroke-linejoin":"round","paint-order":"stroke",dy:"0.34em"
      },g);
      const lines = [element("tspan",{},intro),element("tspan",{},intro)];
      return {id,g,title,label,intro,lines,body,selection,x:0,y:0,name:"",short:"",excerpt:"",labelWidth:0};
    }

    function pointXY(x, y) {
      return {x:size.w / 2 + (x-camera.x)*camera.zoom, y:size.h / 2 + (y-camera.y)*camera.zoom};
    }
    function worldXY(x, y) {
      return {x:camera.x + (x-size.w/2)/camera.zoom, y:camera.y + (y-size.h/2)/camera.zoom};
    }
    function local(event) {
      const box = svg.getBoundingClientRect();
      return {x:event.clientX-box.left, y:event.clientY-box.top};
    }
    function nodeFrom(target) {
      const g = target?.closest?.(".star-point,.star-photos,.star-photo-zoom");
      return g && starsLayer.contains(g) ? g.dataset.nodeId || g.dataset.photoNodeId : null;
    }
    function updateLine(line, a, b) {
      line.setAttribute("x1",a.x); line.setAttribute("y1",a.y);
      line.setAttribute("x2",b.x); line.setAttribute("y2",b.y);
    }
    function renderPreview() {
      const a = nodes.get(linkingFrom);
      const visible = a && cursor && tool === "link";
      linkPreview.setAttribute("display",visible ? "inline" : "none");
      if (visible) updateLine(linkPreview,pointXY(a.x,a.y),cursor);
    }

    // Only the visible part of the map participates in screen-space label layout.
    // A fixed-size cell makes the cost of trying a label position independent of map size.
    function captionGrid() {
      const cell = 10, cols = Math.ceil(size.w/cell), rows = Math.ceil(size.h/cell);
      const grid = new Uint8Array(rows*cols);
      return function cells(x,y,w,h,reserve=false) {
        let count=0;
        const right=Math.min(cols,Math.ceil((x+w)/cell)), bottom=Math.min(rows,Math.ceil((y+h)/cell));
        const left=Math.max(0,Math.floor(x/cell)), top=Math.max(0,Math.floor(y/cell));
        for (let row=top; row<bottom; row++) {
          for (let col=left; col<right; col++) {
            const i=row*cols+col;
            count+=grid[i];
            if (reserve) grid[i]=1;
          }
        }
        return count;
      };
    }

    function placeCaption(point, radius, titleSize, titleWidth, introSize, wrapped, compact, cells) {
      let best = null;
      const lengths = compact || wrapped.lines.length < 2 ? [Math.min(1,wrapped.lines.length)] : [2,1];
      for (const length of lengths) {
        const textWidth = length === 2 ? wrapped.width : wrapped.singleWidth;
        const width = Math.max(titleWidth,textWidth)+8;
        const height = titleSize*1.2 + (length ? 4+length*(introSize+4) : 0);
        const candidates = [
          [point.x-width/2,point.y+radius+10],
          [point.x-width/2,point.y-radius-10-height],
          [point.x+radius+10,point.y-height/2],
          [point.x-radius-10-width,point.y-height/2]
        ];
        for (const [x,y] of candidates) {
          const left = Math.max(3,Math.min(size.w-width-3,x)), top = Math.max(3,Math.min(size.h-height-3,y));
          const score = cells(left,top,width,height) + (Math.abs(left-x)+Math.abs(top-y))/12;
          if (!best || score < best.score) best={left,top,width,height,length,score};
          if (score === 0) return best;
        }
      }
      return best;
    }
    function placePhotos(n,p,r,compact,cells) {
      const visible=p.x>=0 && p.y>=0 && p.x<=size.w && p.y<=size.h;
      if (!visible) {
        n.photoLayer?.setAttribute("display","none");
        return;
      }
      if (!n.frame || n.photoCompact!==compact) drawPhotos(n,compact);
      const {width,height}=n.frame;
      const dx=Math.ceil(r*.75)+3, dy=Math.ceil(r*.55)+3;
      const preferredX=p.x+dx, preferredY=p.y+dy;
      // Near a viewport edge, tuck the stack back towards its star.
      // A neighbouring star may also need a few extra pixels of clearance.
      const right=preferredX+width<=size.w-3;
      const below=preferredY+height<=size.h-3;
      let best=null;
      for (const [extraX,extraY] of [[0,0],[r*.65,0],[0,r*.8]]) {
        const x=right ? preferredX+extraX : p.x-dx-width-extraX;
        const y=below ? preferredY+extraY : p.y-dy-height-extraY;
        const left=Math.max(2,Math.min(x,size.w-width-2));
        const top=Math.max(2,Math.min(y,size.h-height-2));
        const score=cells(left,top,width,height)+(extraX+extraY)/25;
        if (!best || score<best.score) best={left,top,score};
        if (!score) break;
      }
      cells(best.left,best.top,width,height,true);
      n.photoLayer.setAttribute("display","inline");
      n.photoLayer.setAttribute("transform","translate("+best.left+" "+best.top+")");
    }
    function render() {
      const connected = new Set();
      for (const e of edges) {
        const a = nodes.get(e.from), b = nodes.get(e.to);
        const active = selected===a.id || selected===b.id;
        if (active) {connected.add(a.id); connected.add(b.id);}
        e.line.setAttribute("stroke",active ? "#22384f" : "#536274");
        e.line.setAttribute("stroke-opacity",active ? ".97" : selected ? ".52" : ".82");
        updateLine(e.line,pointXY(a.x,a.y),pointXY(b.x,b.y));
      }
      const narrow = size.w < 500;
      const compact = size.w < 940 || size.h < 460;
      const introSize = compact ? 13 : 15;
      const introWidth = compact ? Math.min(152,Math.round(size.w*.25)) : Math.min(246,Math.round(size.w*.21));
      const cells=captionGrid();
      // Reserve the drawing marks first so a sentence can't cover the next star.
      for (const n of nodes.values()) {
        const p = pointXY(n.x,n.y);
        const r = n.id===selected || n.id===linkingFrom ? (compact ? 31 : 40) : (compact ? 15 : 20);
        cells(p.x-r,p.y-r,2*r,2*r,true);
      }
      if (size.w>=680) cells(size.w/2-94,size.h-70,188,68,true);
      for (const n of nodes.values()) {
        if (!n.images.length) continue;
        const r = n.id===selected || n.id===linkingFrom ? (compact ? 31 : 40) : (compact ? 15 : 20);
        placePhotos(n,pointXY(n.x,n.y),r,compact,cells);
      }
      for (const n of nodes.values()) {
        const p = pointXY(n.x,n.y);
        const primary = n.id===selected;
        n.g.setAttribute("transform","translate("+p.x+" "+p.y+")");
        n.g.setAttribute("opacity", !selected || primary || connected.has(n.id) || tool==="link" ? "1" : ".82");
        n.g.setAttribute("aria-pressed", String(primary));
        n.selection.setAttribute("display",primary || n.id===linkingFrom ? "inline" : "none");
        const labelSize = primary ? (narrow ? 19 : compact ? 22 : 29) : (narrow ? 16 : compact ? 18 : 23);
        n.body.setAttribute("transform",primary ? (compact ? "scale(1.06)" : "scale(1.38)") : compact ? "scale(.75)" : "scale(.98)");
        n.selection.setAttribute("transform",compact ? "scale(.92)" : "scale(1.16)");
        const visible=p.x>=0 && p.y>=0 && p.x<=size.w && p.y<=size.h;
        n.label.setAttribute("display",visible?"inline":"none");
        n.intro.setAttribute("display",visible && n.excerpt ? "inline" : "none");
        if (!visible) continue;
        if (!n.wrap || n.wrapWidth!==introWidth || n.wrapSize!==introSize) {
          n.wrap = introLines(n.excerpt,introWidth,introSize);
          n.short = shorten(n.name,narrow ? Math.max(75,size.w*.30) * 24 / 19 : 204);
          n.label.textContent = n.short;
          n.labelWidth=textWidth(n.short);
          n.wrapWidth=introWidth; n.wrapSize=introSize;
        }
        const r = primary || n.id===linkingFrom ? (compact ? 31 : 40) : (compact ? 15 : 20);
        const box=placeCaption(p,r,labelSize,n.labelWidth*labelSize/24,introSize,n.wrap,compact,cells);
        cells(box.left,box.top,box.width,box.height,true);
        const cx = box.left+box.width/2-p.x;
        const top = box.top-p.y;
        n.label.setAttribute("x",cx);
        n.label.setAttribute("font-size",labelSize);
        n.label.setAttribute("y",top+labelSize*.6);
        n.intro.setAttribute("font-size",introSize);
        n.intro.setAttribute("y",top+labelSize*1.2+4+introSize*.5);
        for (let i=0; i<n.lines.length; i++) {
          const line = i>=box.length ? "" : box.length===1 ? n.wrap.single : n.wrap.lines[i];
          if (n.lines[i].textContent!==line) n.lines[i].textContent=line;
          n.lines[i].setAttribute("x",cx);
          n.lines[i].setAttribute("dy",i ? introSize+4 : 0);
        }
      }
      renderPreview();
    }

    function stopAnimation() {
      if (animation) cancelAnimationFrame(animation);
      animation = 0;
    }
    function animateTo(target) {
      stopAnimation();
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        Object.assign(camera,target);
        render(); return;
      }
      const start = {...camera}, time = performance.now();
      function tick(t) {
        const progress = Math.min(1,(t-time)/260);
        const k = 1-Math.pow(1-progress,3);
        if (progress === 1) Object.assign(camera,target);
        else {
          camera.x = start.x + (target.x-start.x)*k;
          camera.y = start.y + (target.y-start.y)*k;
          camera.zoom = start.zoom * Math.pow(target.zoom/start.zoom,k);
        }
        render();
        animation = progress < 1 ? requestAnimationFrame(tick) : 0;
      }
      animation = requestAnimationFrame(tick);
    }
    function fit(animated=true) {
      if (!size.w || !size.h) return;
      if (!nodes.size) {
        stopAnimation(); Object.assign(camera,{x:0,y:0,zoom:1});
        minimumZoom=MIN_ZOOM; fitOnResize=true; firstFit=false; render(); return;
      }
      fitOnResize=true;
      let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
      for (const n of nodes.values()) {
        left=Math.min(left,n.x); right=Math.max(right,n.x);
        top=Math.min(top,n.y); bottom=Math.max(bottom,n.y);
      }
      const withIntro=Array.from(nodes.values()).some(n=>n.excerpt);
      const maxPhotos=Array.from(nodes.values()).reduce((max,n)=>Math.max(max,n.images.length),0);
      const compact=size.w<940 || size.h<460;
      let horizontalMargin=Math.min(withIntro ? 126 : 92,size.w*(size.w<500 ? .12 : .17));
      let verticalMargin=Math.min(withIntro ? 113 : 96,size.h*.20);
      if (maxPhotos) {
        // Make room for the outermost photo stack at fit, even on narrow screens.
        const frame=window.atlasPhotos.layout(maxPhotos,compact);
        const fullWidth=Math.max(frame.width,photoTargetSize)+(maxPhotos>1 ? photoTargetGap+photoTargetSize : 0);
        horizontalMargin=Math.max(horizontalMargin, Math.min(size.w*.26,fullWidth+(compact ? 33 : 40)));
        verticalMargin=Math.max(verticalMargin, Math.min(size.h*.32,Math.max(frame.height,photoTargetSize)+(compact ? 26 : 32)));
      }
      const availableW=Math.max(30,size.w-2*horizontalMargin);
      const availableH=Math.max(30,size.h-2*verticalMargin);
      const target={x:(left+right)/2,y:(top+bottom)/2,
        zoom:Math.min(1.45,availableW/Math.max(1,right-left),availableH/Math.max(1,bottom-top))};
      if (withIntro && bottom>top) target.y += verticalMargin*.29/target.zoom;
      // Wide imported coordinate ranges can require a much smaller map scale.
      minimumZoom=Math.min(MIN_ZOOM,target.zoom*.5);
      firstFit=false;
      if (animated) animateTo(target);
      else {stopAnimation(); Object.assign(camera,target); render();}
    }
    function focus(id) {
      const n=nodes.get(id);
      if (n) {
        fitOnResize=false;
        animateTo({x:n.x,y:n.y,zoom:camera.zoom});
      }
    }
    function setZoom(factor, anchor) {
      if (!(factor>0) || !Number.isFinite(factor)) return;
      fitOnResize=false;
      stopAnimation();
      const old=worldXY(anchor.x,anchor.y);
      camera.zoom=Math.max(minimumZoom,Math.min(MAX_ZOOM,camera.zoom*factor));
      camera.x=old.x-(anchor.x-size.w/2)/camera.zoom;
      camera.y=old.y-(anchor.y-size.h/2)/camera.zoom;
      render();
    }
    function setMode(mode) {
      if (!["select","add","link"].includes(mode)) return;
      tool=mode; linkingFrom=null; lastBlankTap=null;
      svg.dataset.mode=mode;
      svg.style.cursor=mode==="select" ? "grab" : "crosshair";
      render();
    }
    function finishTool() {
      setMode("select");
      callbacks.mode?.("select");
    }
    function cancel() {
      if (press) discardPress();
      finishTool();
    }
    function activateNode(id,action) {
      lastBlankTap=null;
      if (tool==="add") { callbacks.hint?.("请点击画布空白处放置新星点"); return; }
      if (tool!=="link") {
        const n=nodes.get(id);
        if (action==="album" && n?.images.length>1) turnPhoto(id,1);
        else if (action==="zoom" || action==="album") {
          if (n?.images.length) callbacks.photos?.(id,n.photoIndex);
        } else callbacks.select?.(id);
        return;
      }
      if (!linkingFrom) {
        linkingFrom=id; render();
        callbacks.hint?.("已选起点，点击另一颗星完成连线");
        return;
      }
      if (id===linkingFrom) { callbacks.hint?.("请选择另一颗星"); return; }
      if (edges.some(e=>(e.from===id && e.to===linkingFrom) || (e.from===linkingFrom && e.to===id))) {
        callbacks.hint?.("这两颗星已有连线，请选另一颗星或按 Esc 退出");
        return;
      }
      const from=linkingFrom;
      finishTool();
      callbacks.link?.(from,id);
    }
    function closeTap(a,b) {
      return a && performance.now()-a.time<480 && Math.hypot(a.x-b.x,a.y-b.y)<12;
    }
    function addAt(pos) {
      if (closeTap(recentCreation,pos)) return;
      recentCreation={...pos,time:performance.now()};
      const world=worldXY(pos.x,pos.y);
      finishTool();
      callbacks.add?.(world.x,world.y);
    }
    function activateBlank(pos) {
      if (tool==="add") {addAt(pos); return;}
      if (tool==="link") return;
      if (closeTap(lastBlankTap,pos)) {lastBlankTap=null; addAt(pos);}
      else lastBlankTap={...pos,time:performance.now()};
    }
    function photoAction(target) {
      if (target.closest(".star-photo-zoom")) return "zoom";
      if (target.closest(".star-photos")) return "album";
    }
    function trackPhotoPress(p,pos) {
      const dx=pos.x-p.start.x, dy=pos.y-p.start.y;
      if (!p.dragged) {
        if (Math.hypot(dx,dy)<6) return;
        p.dragged=true;
        p.horizontal=p.action==="album" && nodes.get(p.node)?.images.length>1
          && Math.abs(dx)>Math.abs(dy)*1.15;
        lastBlankTap=null;
      }
      if (p.horizontal) dragPhoto(p.node,dx);
    }
    function discardPress() {
      const p=press;
      press=null;
      if (!p) return;
      if (p.horizontal) finishPhotoDrag(p.node,0,false);
      else if (p.dragged && p.node && !p.action) {
        const n=nodes.get(p.node);
        if (n) {n.x=p.origin.x; n.y=p.origin.y;}
      }
      if (svg.hasPointerCapture(p.pointer)) svg.releasePointerCapture(p.pointer);
      svg.style.cursor=tool==="select" ? "grab" : "crosshair";
      render();
    }

    svg.addEventListener("pointerdown",event=>{
      if (press?.action && event.pointerType==="touch" && !event.isPrimary) {
        discardPress();
        return;
      }
      if (press || !event.isPrimary || (event.button!==0 && event.button!==1)) return;
      stopAnimation();
      const pos=local(event), id=event.button===0 ? nodeFrom(event.target) : null;
      const n=nodes.get(id);
      const action=id ? photoAction(event.target) : undefined;
      press={pointer:event.pointerId,start:pos, node:id, action, dragged:false, button:event.button,
        camera:{...camera},origin:n ? {x:n.x,y:n.y} : null};
      if (!id) svg.focus({preventScroll:true});
      else if (action && tool==="select") event.target.closest("[role=button]").focus({preventScroll:true});
      try { svg.setPointerCapture(event.pointerId); }
      catch (error) { if (error.name!=="NotFoundError") throw error; }
      event.preventDefault();
    });
    svg.addEventListener("pointermove",event=>{
      if (press && press.pointer!==event.pointerId) return;
      const pos=local(event); cursor=pos;
      if (!press) {renderPreview();return;}
      if (press.action && tool==="select") { trackPhotoPress(press,pos); return; }
      const dx=pos.x-press.start.x,dy=pos.y-press.start.y;
      if (!press.dragged && Math.hypot(dx,dy)<4) return;
      press.dragged=true; lastBlankTap=null;
      if (press.node && tool==="select") {
        const n=nodes.get(press.node);
        if (!n) return;
        n.x=press.origin.x+dx/press.camera.zoom;
        n.y=press.origin.y+dy/press.camera.zoom;
      } else if (!press.node) {
        fitOnResize=false;
        camera.x=press.camera.x-dx/press.camera.zoom;
        camera.y=press.camera.y-dy/press.camera.zoom;
      }
      svg.style.cursor="grabbing";
      render();
    });
    svg.addEventListener("pointerup",event=>{
      const p=press;
      if (!p || p.pointer!==event.pointerId) return;
      const pos=local(event), albumPress=p.action && tool==="select";
      if (albumPress) trackPhotoPress(p,pos);
      press=null;
      if (svg.hasPointerCapture(p.pointer)) svg.releasePointerCapture(p.pointer);
      svg.style.cursor=tool==="select" ? "grab" : "crosshair";
      if (albumPress && p.dragged) {
        if (p.horizontal) {
          const dx=pos.x-p.start.x;
          finishPhotoDrag(p.node,dx,Math.abs(dx)>=18);
        }
      } else if (p.dragged) {
        const n=nodes.get(p.node);
        if (n && tool==="select") callbacks.move?.(n.id,n.x,n.y);
      } else if (p.button===0) {
        if (p.node) activateNode(p.node,p.action);
        else activateBlank(pos);
      }
    });
    svg.addEventListener("pointercancel",event=>{if(press?.pointer===event.pointerId) discardPress();});
    svg.addEventListener("lostpointercapture",event=>{if(press?.pointer===event.pointerId) discardPress();});
    svg.addEventListener("pointerleave",()=>{cursor=null;renderPreview();});
    // Assistive technologies may send a semantic click without pointer events.
    svg.addEventListener("click",event=>{
      const action=photoAction(event.target);
      if (event.detail===0 && action) activateNode(nodeFrom(event.target),action);
    });
    let wheelAlbum=null, lastWheelTime=-Infinity, wheelDistance=0, wheelTurned=false;
    svg.addEventListener("wheel",event=>{
      event.preventDefault();
      if (press) return;
      const unit=event.deltaMode===1 ? 16 : event.deltaMode===2 ? size.h : 1;
      const id=nodeFrom(event.target);
      if (tool==="select" && photoAction(event.target)==="album" && nodes.get(id)?.images.length>1 &&
          !event.ctrlKey && !event.metaKey && Math.abs(event.deltaX)>Math.abs(event.deltaY)*1.2) {
        const now=performance.now();
        if (id!==wheelAlbum || now-lastWheelTime>230) { wheelDistance=0; wheelTurned=false; }
        wheelAlbum=id; lastWheelTime=now;
        wheelDistance+=event.deltaX*unit;
        if (!wheelTurned && Math.abs(wheelDistance)>=42) {
          turnPhoto(id,Math.sign(wheelDistance));
          wheelTurned=true;
        }
        return;
      }
      setZoom(Math.exp(Math.max(-1,Math.min(1,-event.deltaY*unit*.0015))),local(event));
    },{passive:false});
    svg.addEventListener("keydown",event=>{
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const id=nodeFrom(event.target);
      const action=photoAction(event.target);
      if (id && (event.key==="Enter" || event.key===" ")) {
        if (!event.repeat) activateNode(id,action);
      }
      else if (tool==="select" && action==="album" && (event.key==="ArrowLeft" || event.key==="ArrowRight")) {
        turnPhoto(id,event.key==="ArrowRight" ? 1 : -1);
      }
      else if (event.key==="Escape") cancel();
      else if (event.key==="Home" || event.key==="0") fit();
      else if (event.key==="+" || event.key==="=" || event.key==="-") zoomBy(event.key==="-" ? .8 : 1.25);
      else if (event.key.startsWith("Arrow")) {
        fitOnResize=false;
        stopAnimation();
        const step=(event.shiftKey ? 100 : 35)/camera.zoom;
        if (event.key==="ArrowLeft") camera.x-=step;
        else if (event.key==="ArrowRight") camera.x+=step;
        else if (event.key==="ArrowUp") camera.y-=step;
        else if (event.key==="ArrowDown") camera.y+=step;
        render();
      } else return;
      event.preventDefault();event.stopPropagation();
    });

    function resize() {
      const box=svg.getBoundingClientRect();
      size={w:box.width,h:box.height};
      if (!size.w || !size.h) return;
      svg.setAttribute("viewBox","0 0 "+size.w+" "+size.h);
      if ((firstFit || fitOnResize) && nodes.size) fit(false);
      else render();
    }
    function zoomBy(factor) {setZoom(factor,{x:size.w/2,y:size.h/2});}
    function update(model,selectedId) {
      const currentIds=new Set(model.nodes.map(n=>n.id));
      for (const [id,n] of nodes) {
        if (!currentIds.has(id)) {stopPhotoSlide(n);n.g.remove();n.photoLayer?.remove();nodes.delete(id);}
      }
      if (!currentIds.has(linkingFrom)) linkingFrom=null;
      selected=currentIds.has(selectedId) ? selectedId : null;
      for (const data of model.nodes) {
        let n=nodes.get(data.id);
        if (!n) {n=createPoint(data.id);nodes.set(data.id,n);}
        if (!press?.dragged || press.node!==data.id) {n.x=data.x;n.y=data.y;}
        const name=String(data.title || "未命名星点");
        const excerpt = window.atlasNodeIntro.text(data);
        const images=data.images || [];
        if (n.images!==images || name!==n.name) {
          // A stack resting on its cover follows the first slot after an edit or undo.
          const previous=n.photoIndex > 0 ? n.images?.[n.photoIndex] : null;
          const kept=previous ? images.indexOf(previous) : -1;
          n.photoIndex=kept>=0 ? kept : Math.max(0,Math.min(n.photoIndex || 0,images.length-1));
          stopPhotoSlide(n);
          n.images=images;
          n.frame=null;
          if (!images.length && n.photoLayer) {
            n.photoLayer.remove();
            n.photoLayer=n.photos=n.zoomButton=n.strip=null;
          }
        }
        if (name!==n.name || excerpt!==n.excerpt) {
          n.name=name;
          n.excerpt=excerpt;
          n.wrap=null;
          n.title.textContent=excerpt ? name+"\n"+excerpt : name;
          n.g.setAttribute("aria-label",name);
          if (excerpt) n.g.setAttribute("aria-description",excerpt);
          else n.g.removeAttribute("aria-description");
        }
      }
      edgesLayer.replaceChildren();
      edges=model.edges.filter(e=>nodes.has(e.from)&&nodes.has(e.to)).map(e=>({
        from:e.from,to:e.to,line:element("line",{"stroke-width":1.85},edgesLayer)
      }));
      if (firstFit && nodes.size && size.w && size.h) fit(false);
      else render();
    }

    new ResizeObserver(resize).observe(svg);
    setMode("select");
    resize();
    return {update,focus,fit,setMode,zoomBy,cancel,showPhotoPreview,resetPhotoPreviews};
  };
})();
