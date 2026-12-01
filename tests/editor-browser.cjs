"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const {createServer} = require("node:http");
const {existsSync,readFileSync,readdirSync} = require("node:fs");
const {mkdtemp,rm} = require("node:fs/promises");
const {tmpdir} = require("node:os");
const path = require("node:path");

const browser=[
  process.env.ATLAS_TEST_BROWSER,
  path.join(process.env["ProgramFiles(x86)"]||"","Microsoft/Edge/Application/msedge.exe"),
  path.join(process.env.ProgramFiles||"","Google/Chrome/Application/chrome.exe"),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/chromium","/usr/bin/google-chrome"
].find(file=>file && existsSync(file));

function testEditor(name,scenario) {
  test(name,{ skip: !browser && "Set ATLAS_TEST_BROWSER to a Chromium executable" },async()=>{
    const app=path.join(__dirname,"../app");
    const types={".css":"text/css",".js":"text/javascript",".webp":"image/webp"};
    const assets=new Map(readdirSync(app).filter(n=>types[path.extname(n)]).map(n=>["/"+n,readFileSync(path.join(app,n))]));
    const index=readFileSync(path.join(app,"index.html"),"utf8");
    // A pending image holds window.load until the real UI and database finish.
    const probe='<img src="/wait" hidden alt=""><script>document.addEventListener("DOMContentLoaded",()=>('+
      scenario.toString()+')().then(()=>done("ok"),e=>done(String(e.stack||e))));'+
      'function done(text){fetch("/done",{method:"POST",body:text})}</script>';
    let report,releaseLoad;
    const finished=new Promise(resolve=>{releaseLoad=resolve;});
    const server=createServer(async(req,res)=>{
      if (req.url==="/") {
        res.setHeader("Content-Type","text/html; charset=utf-8"); res.end(index.replace("</body>",probe+"</body>"));
      } else if (assets.has(req.url)) {
        res.setHeader("Content-Type",types[path.extname(req.url)]); res.end(assets.get(req.url));
      } else if (req.url==="/wait") {
        await finished; res.writeHead(204);res.end();
      } else if (req.url==="/done" && req.method==="POST") {
        const chunks=[]; for await (const chunk of req) chunks.push(chunk);
        report=Buffer.concat(chunks).toString(); res.end();releaseLoad();
      } else {res.writeHead(404);res.end();}
    });
    const tempRoot=path.resolve(tmpdir());
    const profile=await mkdtemp(path.join(tempRoot,"atlas-editor-test-"));
    let timeout;
    try {
      await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
      const child=spawn(browser,["--headless=new","--no-first-run","--disable-gpu","--disable-background-networking",
        "--disable-extensions","--dump-dom","--user-data-dir="+profile,"http://127.0.0.1:"+server.address().port],{windowsHide:true,stdio:"ignore"});
      timeout=setTimeout(()=>{releaseLoad();child.kill();},45000);
      await new Promise((resolve,reject)=>{child.once("error",reject);child.once("exit",resolve);});
      assert.equal(report,"ok",report||"Browser exited before reporting editor checks");
    } finally {
      clearTimeout(timeout);releaseLoad();server.closeAllConnections();server.close();
      if(path.dirname(profile)===tempRoot && path.basename(profile).startsWith("atlas-editor-test-")) {
        await rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});
      }
    }
  });
}

module.exports = {testEditor};
