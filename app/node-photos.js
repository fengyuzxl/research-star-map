"use strict";

window.atlasPhotos = (() => {
  // The SVG map and the PNG export use the same stack, painted back to front.
  function layout(count, compact = false) {
    const depth = Math.min(3, count);
    if (!depth) return {width:0, height:0, tiles:[], badge:null};
    const scale = compact ? 0.75 : 1;
    const width = [0,58,70,76][depth];
    const height = [0,43,54,58][depth];
    const positions = [[3,3 + (depth - 1) * 5,0],[11,6,-6],[17,5,8]];
    const tiles = positions.slice(0,depth).map(([x,y,angle],index) => ({
      index, x:x*scale, y:y*scale, width:52*scale, height:37*scale, angle
    })).reverse();
    const badge = depth > 1 ? {x:(width - 13)*scale, y:(height - 8)*scale} : null;
    return {width:width*scale, height:height*scale, tiles, badge};
  }

  function enableSwiping(stage, image, relativePhoto, step) {
    const neighbor = new Image();
    neighbor.className = "photo-neighbor";
    neighbor.alt = "";
    neighbor.draggable = false;
    neighbor.hidden = true;
    neighbor.setAttribute("aria-hidden","true");
    stage.append(neighbor);
    let neighborPhoto, drag, slide, neighborSlide;
    let lastWheel = -Infinity, wheelDistance = 0, wheelTurned = false;
    const translate = dx => "translateX(" + dx + "px)";

    function setNeighbor(photo) {
      if (neighborPhoto === photo) return;
      neighborPhoto = photo;
      neighbor.hidden = !photo;
      if (photo) neighbor.src = photo.data;
      else neighbor.removeAttribute("src");
    }
    function clearSlide() {
      slide?.cancel();
      neighborSlide?.cancel();
      slide = neighborSlide = null;
      image.style.transform = neighbor.style.transform = "";
      setNeighbor(null);
    }
    function releaseDrag() {
      if (!drag) return;
      const id = drag.id;
      drag = null;
      if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
    }
    function reset() {
      releaseDrag();
      clearSlide();
      lastWheel = -Infinity;
      wheelTurned = false;
      wheelDistance = 0;
    }
    function settle(offset, side) {
      image.style.transform = neighbor.style.transform = "";
      if (!offset || matchMedia("(prefers-reduced-motion: reduce)").matches) {
        clearSlide();
        return;
      }
      const width = stage.clientWidth;
      const timing = {duration:190, easing:"cubic-bezier(.19,.7,.24,1)"};
      const frames = (from,to) => [{transform:translate(from)}, {transform:translate(to)}];
      if (neighborPhoto) {
        neighbor.style.transform = translate(side * width);
        neighborSlide = neighbor.animate(frames(offset + side*width,side*width),timing);
      }
      const active = slide = image.animate(frames(offset,0),timing);
      active.onfinish = () => { if (slide === active) clearSlide(); };
    }
    function turn(delta, dx) {
      const previous = relativePhoto(0);
      if (!relativePhoto(delta)) return;
      step(delta);
      setNeighbor(previous);
      settle(dx + delta*stage.clientWidth,-delta);
    }

    stage.addEventListener("pointerdown",event => {
      if (event.isPrimary === false) { reset(); return; }
      if (event.button !== 0 || (!relativePhoto(-1) && !relativePhoto(1))) return;
      reset();
      drag = {id:event.pointerId, x:event.clientX, y:event.clientY, horizontal:false};
      // A synthetic pointer from an accessibility tool may have no native capture target.
      try { stage.setPointerCapture(event.pointerId); } catch (error) { if (error.name !== "NotFoundError") throw error; }
    });
    function track(event) {
      if (!drag || event.pointerId !== drag.id) return null;
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!drag.horizontal) {
        if (Math.max(Math.abs(x),Math.abs(y)) < 8) return null;
        if (Math.abs(x) < Math.abs(y)*1.2) { reset(); return null; }
        drag.horizontal = true;
      }
      const width = stage.clientWidth;
      const side = x < 0 ? 1 : -1;
      const photo = relativePhoto(side);
      const dx = Math.max(-width,Math.min(width,photo ? x : x*.18));
      setNeighbor(photo);
      image.style.transform = translate(dx);
      if (photo) neighbor.style.transform = translate(dx + side*width);
      return {dx,side};
    }
    stage.addEventListener("pointermove",track);
    stage.addEventListener("pointerup",event => {
      if (!drag || event.pointerId !== drag.id) return;
      const movement = track(event);
      releaseDrag();
      if (!movement) { clearSlide(); return; }
      const {dx,side} = movement;
      const threshold = Math.min(72,Math.max(38,stage.clientWidth*.12));
      if (relativePhoto(side) && Math.abs(dx) >= threshold) turn(side,dx);
      else settle(dx,side);
    });
    function cancelPointer(event) {
      if (drag?.id === event.pointerId) reset();
    }
    stage.addEventListener("pointercancel",cancelPointer);
    stage.addEventListener("lostpointercapture",cancelPointer);
    stage.addEventListener("wheel",event => {
      if (drag || event.ctrlKey || event.metaKey || (!relativePhoto(1) && !relativePhoto(-1))) return;
      if (!event.deltaX || Math.abs(event.deltaX) < Math.abs(event.deltaY)*1.2) return;
      event.preventDefault();
      const now = performance.now();
      if (now-lastWheel > 230) { wheelTurned = false; wheelDistance = 0; }
      lastWheel = now;
      if (wheelTurned) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientWidth : 1;
      wheelDistance += event.deltaX*unit;
      if (Math.abs(wheelDistance) < 42) return;
      wheelTurned = true;
      clearSlide();
      turn(Math.sign(wheelDistance),0);
    },{passive:false});
    return {reset};
  }

  function enableThumbnailSorting(strip, thumbs, sortablePhoto, move) {
    let drag, marker, frame, ignoreClick = false;

    function mark(button, side) {
      if (marker !== button) marker?.removeAttribute("data-insert");
      marker = button;
      if (marker) marker.dataset.insert = side;
    }
    function cancel() {
      if (!drag) return false;
      const {button,id,started} = drag;
      drag = null;
      cancelAnimationFrame(frame);
      frame = null;
      mark(null);
      button.classList.remove("sort-source");
      if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
      ignoreClick = started;
      return true;
    }
    function updateTarget() {
      const bounds = strip.getBoundingClientRect();
      const {x,y,from} = drag;
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) {
        drag.to = null;
        mark(null);
        return 0;
      }
      // Every thumbnail has the same footprint, including when the strip is scrolled.
      const first = thumbs.children[0].getBoundingClientRect();
      const stride = thumbs.children[1].getBoundingClientRect().left - first.left;
      drag.to = Math.max(0,Math.min(thumbs.children.length - 1,Math.round((x - first.left - first.width/2) / stride)));
      mark(from === drag.to ? null : thumbs.children[drag.to],from > drag.to ? "before" : "after");
      const edge = Math.min(40,bounds.width/4);
      if (x < bounds.left + edge) return -Math.ceil(10 * (bounds.left + edge - x) / edge);
      if (x > bounds.right - edge) return Math.ceil(10 * (x - bounds.right + edge) / edge);
      return 0;
    }
    function scrollAtEdge() {
      frame = null;
      if (!drag?.started) return;
      const speed = updateTarget();
      const previous = strip.scrollLeft;
      strip.scrollLeft += speed;
      if (strip.scrollLeft !== previous) frame = requestAnimationFrame(scrollAtEdge);
    }
    strip.addEventListener("pointerdown",event => {
      if (event.isPrimary === false) { cancel(); return; }
      if (event.button !== 0) return;
      cancel();
      ignoreClick = false;
      const button = event.target.closest("button[data-index]");
      if (!button) return;
      const from = Number(button.dataset.index);
      const photo = sortablePhoto(from);
      if (!photo) return;
      drag = {id:event.pointerId,button,from,photo,x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,started:false,to:null};
      try { button.setPointerCapture(event.pointerId); } catch (error) { if (error.name !== "NotFoundError") throw error; }
    });
    function track(event) {
      if (!drag || event.pointerId !== drag.id) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      if (!drag.started) {
        const dx = Math.abs(drag.x - drag.startX), dy = Math.abs(drag.y - drag.startY);
        if (Math.max(dx,dy) < 6) return;
        if (dx < dy) { cancel(); ignoreClick = true; return; }
        drag.started = true;
        drag.button.classList.add("sort-source");
      }
      if (updateTarget() && frame == null) frame = requestAnimationFrame(scrollAtEdge);
    }
    strip.addEventListener("pointermove",track);
    strip.addEventListener("pointerup",event => {
      if (drag?.id !== event.pointerId) return;
      track(event);
      if (!drag) return;
      const {started,from,to,photo} = drag;
      cancel();
      if (started && to != null && to !== from) move(from,to,photo);
    });
    function interrupted(event) { if (drag?.id === event.pointerId) cancel(); }
    strip.addEventListener("pointercancel",interrupted);
    strip.addEventListener("lostpointercapture",interrupted);
    window.addEventListener("blur",cancel);
    document.addEventListener("visibilitychange",() => { if (document.hidden) cancel(); });
    strip.addEventListener("click",event => {
      if (ignoreClick && event.detail) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      ignoreClick = false;
    },true);
    return {cancel};
  }

  function createViewer(dialog) {
    const find = id => dialog.querySelector("#" + id);
    const image = find("large-image");
    const filename = find("image-name");
    const position = find("image-position");
    const prev = find("prev-image");
    const next = find("next-image");
    const remove = find("delete-image");
    const controls = find("photo-controls");
    const confirmation = find("photo-delete-confirm");
    const cancel = find("cancel-photo-delete");
    const stage = dialog.querySelector(".photo-stage");
    const strip = find("photo-filmstrip");
    const thumbs = find("photo-thumbs");
    const feedback = find("photo-feedback");
    const undo = find("undo-photo-delete");
    const tools = find("photo-tools"), orderTools = find("photo-order-tools");
    const cover = find("set-photo-cover"), organize = find("organize-photos");
    const earlier = find("move-photo-earlier"), later = find("move-photo-later");
    const orderStatus = find("photo-order-status");
    let images = [], index = 0, restoreFocus, removePhoto, undoRemoval, movePhoto, organizing = false;
    const swipe = enableSwiping(stage,image,
      delta => dialog.open && confirmation.hidden ? images[index + delta] : null, step);
    const sorting = enableThumbnailSorting(strip,thumbs,
      at => organizing && dialog.open && confirmation.hidden ? images[at] : null, reorder);

    function updateOrderTools() {
      const available = !!movePhoto && images.length > 1;
      if (!available) organizing = false;
      tools.hidden = !available || !confirmation.hidden;
      orderTools.hidden = !organizing;
      organize.setAttribute("aria-pressed",String(organizing));
      organize.textContent = organizing ? "完成整理" : "整理顺序";
      strip.classList.toggle("sortable",organizing);
      cover.disabled = earlier.disabled = index === 0;
      cover.textContent = index === 0 ? "当前封面" : "设为封面";
      later.disabled = index >= images.length - 1;
    }
    function reorder(from, to, expected, control) {
      sorting.cancel();
      if (!movePhoto || !confirmation.hidden || from === to || to < 0 || to >= images.length) return;
      const updated = movePhoto(from,to,expected);
      if (!updated) { dialog.close(); return; }
      swipe.reset();
      images = updated;
      buildFilmstrip();
      show(to);
      orderStatus.textContent = "「"+(expected.name || "未命名图片")+"」"+(to === 0 ? "已设为封面" : "已移到第 "+(to+1)+" 张");
      let focus = thumbs.children[index];
      if (control === earlier || control === later) {
        focus = control;
        if (focus.disabled) focus = control === earlier ? later : earlier;
      }
      focus.focus({preventScroll:true});
    }
    cover.onclick = () => reorder(index,0,images[index],cover);
    earlier.onclick = () => reorder(index,index-1,images[index],earlier);
    later.onclick = () => reorder(index,index+1,images[index],later);
    function toggleOrder() {
      sorting.cancel();
      organizing = !organizing;
      updateOrderTools();
      (organizing ? thumbs.children[index] : organize)?.focus({preventScroll:true});
    }
    organize.onclick = toggleOrder;

    function buildFilmstrip() {
      sorting.cancel();
      thumbs.replaceChildren();
      strip.hidden = images.length < 2;
      if (strip.hidden) return;
      const items = document.createDocumentFragment();
      images.forEach((photo,at) => {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.index = String(at);
        button.tabIndex = -1;
        button.setAttribute("aria-label","第 "+(at+1)+" 张，"+(at === 0 ? "封面，" : "")+(photo.name || "未命名图片"));
        button.title = button.getAttribute("aria-label");
        const thumb = new Image();
        thumb.loading = "lazy";
        thumb.decoding = "async";
        thumb.draggable = false;
        thumb.alt = "";
        thumb.src = photo.data;
        button.append(thumb);
        items.append(button);
      });
      thumbs.append(items);
    }
    function indicatePhoto() {
      const previous = thumbs.querySelector('[aria-current="true"]');
      if (previous) { previous.removeAttribute("aria-current"); previous.tabIndex = -1; }
      const current = thumbs.children[index];
      if (!current) return;
      current.tabIndex = 0;
      current.setAttribute("aria-current","true");
      if (dialog.open) {
        strip.scrollLeft = current.offsetLeft + current.offsetWidth / 2 - strip.clientWidth / 2;
        if (thumbs.contains(document.activeElement)) current.focus({preventScroll:true});
      }
    }
    thumbs.addEventListener("click", event => {
      const button = event.target.closest("button[data-index]");
      if (!button || !confirmation.hidden) return;
      swipe.reset();
      show(Number(button.dataset.index));
    });
    function show(at) {
      index = at;
      const photo = images[index];
      image.hidden = !photo;
      find("photo-empty").hidden = !!photo;
      controls.hidden = !photo;
      stage.dataset.swipeable = String(images.length > 1);
      updateOrderTools();
      if (!photo) { image.removeAttribute("src"); return; }
      image.src = photo.data;
      image.alt = filename.textContent = photo.name || "未命名图片";
      filename.title = filename.textContent;
      position.textContent = (index + 1) + " / " + images.length;
      prev.hidden = next.hidden = images.length === 1;
      prev.disabled = index === 0;
      next.disabled = index === images.length - 1;
      indicatePhoto();
    }
    function step(delta) {
      const at = index + delta;
      if (at < 0 || at >= images.length) return;
      const active = dialog.ownerDocument.activeElement;
      show(at);
      if (active === next && next.disabled) prev.focus({preventScroll:true});
      if (active === prev && prev.disabled) next.focus({preventScroll:true});
    }
    function navigate(delta) { swipe.reset(); sorting.cancel(); step(delta); }
    prev.onclick = () => navigate(-1);
    next.onclick = () => navigate(1);
    find("close-image").onclick = () => dialog.close();
    function confirmDeletion(armed) {
      swipe.reset();
      sorting.cancel();
      confirmation.hidden = !armed;
      controls.hidden = armed || !images.length;
      strip.inert = armed;
      feedback.hidden = armed || !undoRemoval;
      updateOrderTools();
      (armed ? cancel : images.length ? remove : undo).focus({preventScroll:true});
    }
    remove.onclick = () => { if (removePhoto) confirmDeletion(true); };
    cancel.onclick = () => confirmDeletion(false);
    find("confirm-photo-delete").onclick = () => {
      if (confirmation.hidden || !removePhoto) return;
      const deleted = images[index];
      const result = removePhoto(index,deleted);
      if (!result) { dialog.close(); return; }
      images = result.images;
      undoRemoval = result.undo;
      find("removed-photo-name").textContent = "已删除「"+(deleted.name || "未命名图片")+"」";
      buildFilmstrip();
      show(Math.max(0,Math.min(index,images.length - 1)));
      confirmDeletion(false);
    };
    undo.onclick = () => {
      if (!undoRemoval || !confirmation.hidden) return;
      const restored = undoRemoval();
      undoRemoval = null;
      feedback.hidden = true;
      if (!restored) { dialog.close(); return; }
      swipe.reset();
      images = restored.images;
      buildFilmstrip();
      show(restored.index);
      (thumbs.children[index] || find("close-image")).focus({preventScroll:true});
    };
    function cancelLayer(event) {
      if (!confirmation.hidden) confirmDeletion(false);
      else if (!sorting.cancel()) {
        if (!organizing) return;
        toggleOrder();
      }
      event.preventDefault();
      event.stopPropagation();
    }
    dialog.addEventListener("cancel",cancelLayer);
    dialog.addEventListener("keydown", event => {
      if (event.key === "Escape") { cancelLayer(event); return; }
      if (!confirmation.hidden) return;
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z" && undoRemoval) {
        event.preventDefault();
        event.stopPropagation();
        undo.click();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      navigate(event.key === "ArrowLeft" ? -1 : 1);
    });
    dialog.addEventListener("close", () => {
      if (dialog.open) return;
      swipe.reset();
      sorting.cancel();
      organizing = false;
      image.removeAttribute("src");
      images = [];
      thumbs.replaceChildren();
      restoreFocus?.(index);
      restoreFocus = removePhoto = undoRemoval = movePhoto = null;
    });
    return {
      open(node, at, onClose, onRemove, onMove) {
        if (!node?.images?.[at] || dialog.open) return;
        images = node.images;
        restoreFocus = onClose;
        removePhoto = onRemove;
        movePhoto = onMove;
        organizing = false;
        orderStatus.textContent = "";
        undoRemoval = null;
        feedback.hidden = true;
        strip.inert = false;
        remove.hidden = !onRemove;
        confirmation.hidden = true;
        controls.hidden = false;
        find("photo-node-name").textContent = (node.title || "").trim() || "未命名星点";
        buildFilmstrip();
        dialog.showModal();
        show(at);
      }
    };
  }
  return {layout, createViewer};
})();
