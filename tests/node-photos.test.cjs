"use strict";

const {testEditor} = require("./editor-browser.cjs");

async function verifyPhotoStack() {
  const el = id => document.getElementById(id);
  let id;
  const currentPoint = () => document.querySelector(`.star-point[data-node-id="${id}"]`);
  const album = () => document.querySelector(`.star-photos[data-photo-node-id="${id}"]`);
  const zoomPhoto = () => document.querySelector(`.star-photo-zoom[data-photo-node-id="${id}"]`);
  const thumbs = () => Array.from(document.querySelectorAll("#gallery .thumb img"));
  const visible = element => !!element?.checkVisibility() && element.getBoundingClientRect().width > 0;
  function check(ok, message) { if (!ok) throw Error(message); }
  async function until(read, message) {
    const deadline = performance.now() + 6000;
    while (!read()) {
      if (performance.now() > deadline) throw Error(message);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  function activate(target) {
    target.focus();
    target.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true}));
  }
  function coverKey(key) {
    album().focus();
    album().dispatchEvent(new KeyboardEvent("keydown", {key,bubbles:true,cancelable:true}));
  }
  function checkCover(index,count) {
    check(!el("lightbox").open && !el("node-reader").open, "画布上翻封面时意外打开了弹窗");
    check(album().dataset.photoIndex === String(index), "预期小照片索引为 "+index+"，实际为 "+album().dataset.photoIndex);
    check(album().querySelector(".photo-position")?.textContent === (index+1)+"/"+count, "封面张数提示未随翻动更新");
  }
  async function coverColor() {
    const cover = album().querySelector(".photo-cover-image");
    const bitmap = new Image();
    bitmap.src = cover.getAttribute("href");
    await bitmap.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap,0,0,1,1);
    return Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).join();
  }
  async function addPhotos(colors) {
    const data = new DataTransfer();
    for (const color of colors) {
      const canvas = document.createElement("canvas");
      canvas.width = 24;
      canvas.height = 16;
      const brush = canvas.getContext("2d");
      brush.fillStyle = color;
      brush.fillRect(0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      data.items.add(new File([blob], color.slice(1) + ".png", {type:"image/png"}));
    }
    el("image-input").files = data.files;
    el("image-input").dispatchEvent(new Event("change", {bubbles:true}));
  }
  function checkImage(src, index, count) {
    check(el("lightbox").open && el("large-image").src === src, "大图与指定的来源图片不一致");
    if (count > 1) {
      check(el("image-position").textContent.trim() === `${index + 1} / ${count}`, "相册页码不对应当前图片");
      check(el("prev-image").disabled === (index === 0), "上一张的边界状态错误");
      check(el("next-image").disabled === (index === count - 1), "下一张的边界状态错误");
    } else {
      check(!visible(el("prev-image")) && !visible(el("next-image")), "单图相册出现翻页按钮");
    }
  }
  function drag(pointerType, dx, dy = 0, end = "pointerup", duringDrag, stage = document.querySelector(".photo-stage")) {
    const {left, top, width, height} = stage.getBoundingClientRect();
    const start = {x:left + width / 2, y:top + height / 2};
    function send(type, x, y, buttons) {
      stage.dispatchEvent(new PointerEvent(type, {pointerType, pointerId:3, isPrimary:true,
        button:0, buttons, clientX:x, clientY:y, bubbles:true, cancelable:true}));
    }
    send("pointerdown", start.x, start.y, 1);
    send("pointermove", start.x + dx, start.y + dy, 1);
    duringDrag?.();
    send(end, start.x + dx, start.y + dy, 0);
  }
  function wheel(dx, dy = 0) {
    document.querySelector(".photo-stage").dispatchEvent(new WheelEvent("wheel",
      {deltaX:dx, deltaY:dy, bubbles:true, cancelable:true}));
  }
  function deleteCurrent() {
    el("delete-image").click();
    check(visible(el("photo-delete-confirm")), "删除前未显示当前照片的确认按钮");
    el("confirm-photo-delete").click();
  }
  async function readSavedPhotos() {
    await until(() => el("saved").textContent === "已保存在本机", "操作未写入本机图库");
    function result(request) {
      return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    const db = await result(indexedDB.open("research-star-map", 1));
    try {
      const record = await result(db.transaction("maps").objectStore("maps").get("current"));
      return record.graph.nodes.find(n => n.id === id).images.map(photo => photo.data);
    } finally { db.close(); }
  }

  await until(() => !el("file-open").disabled, "等待编辑器超时");
  id = document.querySelector(".star-point").dataset.nodeId;
  check(!visible(album()), "无图星点仍然显示相册入口");
  activate(currentPoint());
  await addPhotos(["#007099"]);
  await until(() => thumbs().length === 1 && visible(album()), "添加一张图片后未生成预览");
  const first = thumbs()[0].src;
  el("reader-close").click();
  activate(album());
  checkImage(first, 0, 1);
  check(!el("node-reader").open, "画布相册打开了阅读卡");
  el("close-image").click();
  await until(() => !el("lightbox").open, "画布相册未关闭");

  activate(currentPoint());
  await addPhotos(["#be5500", "#35784d", "#604570"]);
  await until(() => thumbs().length === 4, "多图未按顺序读取");
  const sources = thumbs().map(img => img.src);
  check(new Set(sources).size === 4 && sources[0] === first, "原有图片或上传顺序发生变化");
  el("reader-close").click();
  await until(() => document.activeElement === currentPoint(), "关闭阅读卡未返回星图");
  checkCover(0,4);
  function stationary(marker,step) {
    const now = currentPoint().getAttribute("transform");
    check(now === marker, step+" 时星点屏幕位置从 "+marker+" 变为 "+now);
  }
  const beforeTap = currentPoint().getAttribute("transform");
  album().dispatchEvent(new MouseEvent("click", {bubbles:true, detail:0}));
  checkCover(1,4);
  stationary(beforeTap,"轻点小封面");
  await until(() => album().querySelector(".photo-cover-image")?.getAttribute("href") &&
    !album().querySelector(".photo-neighbor-image"), "翻页动画未结束");
  check(await coverColor() === "190,85,0", "画布当前封面的像素与第二张照片不一致");
  const beforeDrag = currentPoint().getAttribute("transform");
  drag("touch",-25,2,"pointerup",() => {
    const strip = album().querySelector(".photo-cover-image").parentNode;
    check(strip.transform.baseVal.consolidate().matrix.e < -15, "拖动封面时预览没有跟随手指");
    check(!!album().querySelector(".photo-neighbor-image"), "横拖小封面时没有出现邻图");
  },album());
  checkCover(2,4);
  drag("mouse",28,1,"pointerup",null,album());
  checkCover(1,4);
  drag("touch",-23,1,"pointercancel",null,album());
  checkCover(1,4);
  stationary(beforeDrag,"拖动小封面");
  activate(zoomPhoto());
  checkImage(sources[1], 1, 4);
  el("close-image").click();
  await until(() => document.activeElement === zoomPhoto(), "放大后未返回放大按钮");
  const beforeKeys = currentPoint().getAttribute("transform");
  coverKey("ArrowRight"); checkCover(2,4);
  activate(album()); checkCover(3,4);
  coverKey(" "); checkCover(0,4);
  stationary(beforeKeys,"原地循环翻页");
  activate(zoomPhoto());
  checkImage(sources[0], 0, 4);
  const strip = el("photo-filmstrip");
  check(strip.querySelectorAll("button").length === 4, "多图相册未提供四个缩略图入口");
  strip.querySelector('[data-index="3"]').click();
  checkImage(sources[3],3,4);
  check(strip.querySelector('[aria-current="true"]').dataset.index === "3", "缩略图选中态未同步");
  strip.querySelector('[data-index="0"]').click();

  // A tap, a vertical scroll, a cancelled drag and pulling past the first page all stay put.
  drag("touch", 6);
  checkImage(sources[0], 0, 4);
  drag("touch", -48, 110);
  checkImage(sources[0], 0, 4);
  drag("mouse", -135, 5, "pointercancel");
  checkImage(sources[0], 0, 4);
  drag("touch", 140);
  wheel(2, 110);
  checkImage(sources[0], 0, 4);
  const startingLeft = el("large-image").getBoundingClientRect().left;
  drag("touch", -140, 5, "pointerup", () => {
    const neighbor = document.querySelector(".photo-stage .photo-neighbor");
    check(el("large-image").getBoundingClientRect().left < startingLeft - 100,
      "拖到一半时当前照片没有跟随手势移动");
    check(visible(neighbor) && neighbor.src === sources[1], "拖动中未出现相邻照片");
  });
  checkImage(sources[1], 1, 4);
  wheel(76);
  wheel(65);
  wheel(18);
  checkImage(sources[2], 2, 4);
  drag("mouse", -140);
  drag("touch", -135);
  checkImage(sources[3], 3, 4);
  drag("mouse", 136, 7);
  checkImage(sources[2], 2, 4);

  el("delete-image").click();
  drag("touch", 135);
  el("cancel-photo-delete").click();
  checkImage(sources[2], 2, 4);
  el("delete-image").click();
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true, cancelable:true}));
  check(!visible(el("photo-delete-confirm")), "按 Esc 未取消删除确认");
  checkImage(sources[2], 2, 4);
  el("close-image").click();
  await until(() => document.activeElement === zoomPhoto() && album().dataset.photoIndex === "2",
    "从大图返回后，画布未恢复当前页与放大按钮焦点");
  checkCover(2,4);
  activate(currentPoint());
  thumbs()[1].closest("button").click();
  checkImage(sources[1], 1, 4);
  el("next-image").click();
  checkImage(sources[2], 2, 4);
  el("next-image").click();
  checkImage(sources[3], 3, 4);
  el("prev-image").click();
  el("prev-image").click();
  el("prev-image").click();
  checkImage(sources[0], 0, 4);
  el("close-image").click();
  check(el("node-reader").open, "阅读卡相册关闭后未回到原卡");

  el("reader-close").click();
  coverKey("ArrowLeft"); checkCover(1,4);
  coverKey("ArrowLeft"); checkCover(0,4);
  activate(zoomPhoto());
  deleteCurrent();
  checkImage(sources[1], 0, 3);
  el("close-image").click();
  await until(() => document.activeElement === zoomPhoto(), "退出相册未回到该星点的放大按钮");
  checkCover(0,3);
  await until(() => album().querySelector(".photo-cover-image")?.getAttribute("href"), "删除封面后未解码新封面");
  check(await coverColor() === "190,85,0", "删除封面后未显示原来的第二张照片");

  activate(currentPoint());
  thumbs()[1].closest("button").click();
  deleteCurrent();
  checkImage(sources[3], 1, 2);
  check(thumbs().map(img => img.src).join() === [sources[1], sources[3]].join(), "阅读卡仍显示已删除的照片");
  el("undo-photo-delete").click();
  checkImage(sources[2], 1, 3);
  check((await readSavedPhotos()).join() === sources.slice(1).join(), "就地撤销未将原图恢复到原位");
  deleteCurrent();
  deleteCurrent();
  checkImage(sources[1], 0, 1);
  deleteCurrent();
  check(el("lightbox").open && visible(el("photo-empty")), "删光后未留在相册提供撤销");
  el("lightbox").dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}));
  checkImage(sources[1],0,1);
  deleteCurrent();
  el("close-image").click();
  await until(() => !el("lightbox").open && document.activeElement === el("pick-image"),
    "从阅读卡删光后未回到添加照片按钮");
  check(el("node-reader").open && !visible(album()) && !thumbs().length, "删除最后一张后仍看到旧照片");
  check((await readSavedPhotos()).length === 0, "最后一次删除未保存");

  el("reader-close").click();
  el("undo").click();
  activate(album());
  checkImage(sources[1], 0, 1);
  deleteCurrent();
  el("close-image").click();
  await until(() => !visible(album()) && document.activeElement === currentPoint(),
    "从画布删光后未回到原星点");
  for (let remaining = 1; remaining <= 4; remaining++) el("undo").click();
  check((await readSavedPhotos()).join() === sources.join(), "撤销删除后附件原图或顺序不一致");
  activate(currentPoint());

  // An upload started in the reader can finish after the viewer has deleted a photo.
  const read = FileReader.prototype.readAsDataURL;
  let finishUpload;
  try {
    FileReader.prototype.readAsDataURL = function(file) { finishUpload = () => read.call(this,file); };
    await addPhotos(["#805511"]);
  } finally { FileReader.prototype.readAsDataURL = read; }
  thumbs()[1].closest("button").click();
  deleteCurrent();
  finishUpload();
  await until(() => thumbs().length === 4, "并发的上传未完成");
  const appended = thumbs().at(-1).src;
  el("undo-photo-delete").click();
  checkImage(sources[1],1,5);
  check((await readSavedPhotos()).join() === [...sources,appended].join(),
    "撤销删图时覆盖了后来上传的照片或改变了顺序");
  const thumbButtons = () => [...el("photo-thumbs").querySelectorAll("button[data-index]")];
  function checkOrder(order, selectedPhoto) {
    const buttons = thumbButtons();
    const urls = buttons.map(button => button.querySelector("img").src);
    check(urls.join() === order.join(), "底片栏与预期照片顺序不一致");
    checkImage(selectedPhoto,order.indexOf(selectedPhoto),order.length);
    check(buttons[order.indexOf(selectedPhoto)].getAttribute("aria-current") === "true",
      "移动后选中的缩略图与大图不一致");
  }
  function center(button) {
    const rect = button.getBoundingClientRect();
    return {clientX:rect.left + rect.width / 2, clientY:rect.top + rect.height / 2};
  }
  function sendPointer(target,type,point,pointerType = "touch") {
    target.dispatchEvent(new PointerEvent(type,{
      pointerType, pointerId:9, isPrimary:true, button:0, buttons:type === "pointerdown" || type === "pointermove" ? 1 : 0,
      ...point, bubbles:true, cancelable:true
    }));
  }
  function dragThumb(from,to,release) {
    const buttons = thumbButtons();
    const target = buttons[from];
    const finish = center(buttons[to]);
    sendPointer(target,"pointerdown",center(target));
    sendPointer(target,"pointermove",finish);
    sendPointer(target,release,finish);
  }
  const originalOrder = [...sources,appended];
  const movedOrder = [sources[2],sources[0],sources[1],sources[3],appended];
  const coverOrder = [appended,...movedOrder.slice(0,-1)];
  thumbButtons()[2].click();
  el("organize-photos").click();
  check(el("organize-photos").getAttribute("aria-pressed") === "true", "未进入整理模式");
  dragThumb(2,0,"pointercancel");
  checkOrder(originalOrder,sources[2]);
  el("organize-photos").click();
  const neighbour = thumbButtons()[1];
  const point = center(neighbour);
  sendPointer(neighbour,"pointerdown",point,"mouse");
  sendPointer(neighbour,"pointerup",point,"mouse");
  neighbour.dispatchEvent(new MouseEvent("click",{...point,detail:1,bubbles:true,cancelable:true}));
  checkOrder(originalOrder,sources[1]);
  el("organize-photos").click();
  dragThumb(2,0,"pointerup");
  checkOrder(movedOrder,sources[2]);
  check(document.activeElement === thumbButtons()[0] && el("move-photo-earlier").disabled,
    "拖至首位后焦点或前移边界错误");
  el("move-photo-later").click();
  checkOrder([sources[0],sources[2],sources[1],sources[3],appended],sources[2]);
  el("move-photo-earlier").click();
  checkOrder(movedOrder,sources[2]);
  thumbButtons()[4].click();
  check(el("move-photo-later").disabled, "末张仍能后移");
  el("set-photo-cover").click();
  checkOrder(coverOrder,appended);
  check(el("set-photo-cover").disabled && document.activeElement === thumbButtons()[0],
    "设为封面后缩略图焦点或按钮状态错误");
  thumbButtons()[3].click();
  el("close-image").click();
  await until(() => document.activeElement?.querySelector("img")?.src === sources[1], "阅读卡未聚焦关闭前的照片");
  el("reader-close").click();
  await until(() => album().querySelector(".photo-cover-image")?.getAttribute("href"), "缺少星点封面");
  checkCover(0,5);
  check(await coverColor() === "128,85,17", "画布封面与选定的照片不一致");
  check((await readSavedPhotos()).join() === coverOrder.join(), "图库未保存新封面与相册顺序");
  el("undo").click();
  check((await readSavedPhotos()).join() === movedOrder.join(), "撤销设置封面未恢复先前相册");
  el("redo").click();
  check((await readSavedPhotos()).join() === coverOrder.join(), "重做未恢复设为封面后的顺序");
  activate(currentPoint());
  check(thumbs().map(img => img.src).join() === coverOrder.join(), "重开阅读卡后相册顺序错误");

  // On a narrow strip, hover at the edge without releasing until the last thumbnail comes into view.
  thumbs()[0].closest("button").click();
  el("organize-photos").click();
  strip.style.maxWidth = "150px";
  strip.scrollLeft = 0;
  const edgeSource = thumbButtons()[0];
  const edgeTarget = thumbButtons().at(-1);
  const bounds = strip.getBoundingClientRect();
  check(edgeTarget.getBoundingClientRect().left > bounds.right, "窄底片栏未将末张照片移出视口");
  const edge = {...center(edgeSource),clientX:bounds.right-2};
  sendPointer(edgeSource,"pointerdown",center(edgeSource));
  sendPointer(edgeSource,"pointermove",edge);
  await until(() => strip.scrollLeft > 0 && center(edgeTarget).clientX <= bounds.right, "停在边缘未滚动到原本屏外的照片");
  check((await readSavedPhotos()).join() === coverOrder.join(), "拖动尚未释放就已改变图库顺序");
  sendPointer(edgeSource,"pointerup",edge);
  checkOrder([...coverOrder.slice(1),coverOrder[0]],coverOrder[0]);
  strip.style.removeProperty("max-width");
  el("close-image").click();
  el("edit").click();
  for (let count = 4; count >= 0; count--) {
    document.querySelector("#gallery .image-remove").click();
    await until(() => thumbs().length === count, "移除后相册计数错误");
  }
  el("reader-close").click();
  check(!visible(album()), "移除最后一张后画布仍保留相册入口");
}

testEditor("node albums swipe one page per gesture, confirm deletions from either entry and restore originals on undo", verifyPhotoStack);
