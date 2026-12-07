"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const {createServer}=require("node:http");
const fs=require("node:fs/promises");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium,webkit}=require("playwright");
const {PDFDocument,degrees}=require("pdf-lib");
const root=path.resolve(__dirname,"..");
const cdn="https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js";
const staticFiles=new Map([["/","index.html"],["/index.html","index.html"],["/style.css","style.css"],["/merge-core.js","merge-core.js"],["/app.js","app.js"]]);
let server,baseURL,library,fixtures;
async function pdf(name,sizes){
  const doc=await PDFDocument.create();
  for(const [w,h,r] of sizes){const p=doc.addPage([w,h]);if(r)p.setRotation(degrees(r));}
  return {name,mimeType:"application/pdf",buffer:Buffer.from(await doc.save())};
}
before(async()=>{
  library=await fs.readFile(require.resolve("pdf-lib/dist/pdf-lib.min.js"));
  fixtures={
    a:await pdf("2_報告書.pdf",[[595,842,0],[842,595,90]]),
    b:await pdf("10_添付資料.pdf",[[420,297,180]]),
    invalid:{name:"broken.pdf",mimeType:"application/pdf",buffer:Buffer.from("not a PDF")}
  };
  server=createServer(async(req,res)=>{
    const file=staticFiles.get(new URL(req.url,"http://127.0.0.1").pathname);
    if(!file){res.writeHead(404).end();return;}
    try{
      const mime=file.endsWith(".html")?"text/html; charset=utf-8":file.endsWith(".css")?"text/css; charset=utf-8":"application/javascript; charset=utf-8";
      res.writeHead(200,{"Content-Type":mime,"Cache-Control":"no-store"});
      res.end(await fs.readFile(path.join(root,file)));
    }catch{res.writeHead(500).end();}
  });
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  baseURL="http://127.0.0.1:"+server.address().port;
});
after(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});
async function pageFor(browser,block=false){
  const context=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true});
  // Use the real pinned npm distribution for deterministic browser QA;
  // only the initial CDN retrieval is simulated, not PDF parsing or output.
  await context.route(cdn,route=>block?route.abort():route.fulfill({
    status:200,contentType:"application/javascript",headers:{"access-control-allow-origin":"*"},body:library
  }));
  const page=await context.newPage();
  const unexpected=[];
  page.on("request",r=>{if(!r.url().startsWith(baseURL)&&r.url()!==cdn&&!r.url().startsWith("blob:"))unexpected.push(r.url());});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(baseURL);
  return {context,page,errors,unexpected};
}
async function ready(page,count){
  await page.locator("#choose:enabled").waitFor({state:"visible"});
  assert.equal(await page.locator(".file-row.ready").count(),count);
}
async function names(page){return page.locator(".file-name").allTextContents();}
async function add(page,files){await page.locator("#file-input").setInputFiles(files);}
async function hasText(page,selector,part){await page.locator(selector).filter({hasText:part}).waitFor({state:"visible"});}
for(const [engineName,engine] of [["chromium",chromium],["webkit",webkit]]){
  test(engineName+": real PDFs, ordering, downloading, invalid file and responsive layout",{timeout:120000},async()=>{
    const browser=await engine.launch({headless:true});
    let context;
    try{
      const session=await pageFor(browser);context=session.context;const {page,errors,unexpected}=session;
      assert.equal(await page.locator("#merge").isDisabled(),true);
      await page.locator("#choose:enabled").waitFor({state:"visible"});
      await add(page,[fixtures.b,fixtures.a]);await ready(page,2);
      assert.deepEqual(await names(page),[fixtures.b.name,fixtures.a.name]);
      assert.equal(await page.locator("#total-pages").textContent(),"3");
      await page.locator("#sort").click();
      assert.deepEqual(await names(page),[fixtures.a.name,fixtures.b.name]);
      // keyboard-only reorder: focus + Space works on native buttons.
      const down=page.locator(".file-row").first().getByRole("button",{name:"下へ移動 "+fixtures.a.name});
      await down.focus();await page.keyboard.press("Space");
      assert.deepEqual(await names(page),[fixtures.b.name,fixtures.a.name]);
      assert.equal(await page.evaluate(()=>document.activeElement.tagName),"BUTTON");
      if(engineName==="chromium"){
        // Native drag: move through the target twice so Chromium emits dragover.
        const source=page.locator(".file-row").first().locator(".grip");
        const target=page.locator(".file-row").last().locator(".file-name");
        await source.scrollIntoViewIfNeeded();await target.scrollIntoViewIfNeeded();
        const s=await source.boundingBox(),t=await target.boundingBox();
        assert.ok(s&&t,"drag source and target must have layout boxes");
        await page.mouse.move(s.x+s.width/2,s.y+s.height/2);
        await page.mouse.down();
        await page.mouse.move(s.x+s.width/2+6,s.y+s.height/2,{steps:4});
        await page.mouse.move(t.x+t.width/2,t.y+t.height/2,{steps:15});
        await page.mouse.move(t.x+t.width/2+2,t.y+t.height/2+2,{steps:2});
        await page.locator(".file-row").last().filter({has:page.locator(".file-name")}).waitFor({state:"visible"});
        await page.mouse.up();
        assert.deepEqual(await names(page),[fixtures.a.name,fixtures.b.name]);
        await page.locator(".file-row").first().getByRole("button",{name:"下へ移動 "+fixtures.a.name}).click();
      }
      for(const width of [320,375,768,1440]){
        await page.setViewportSize({width,height:900});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,"horizontal overflow at "+width);
        assert.equal(await page.locator("#merge").isVisible(),true);
      }
      await page.locator("#output-name").fill("学年/資料.PDF");
      assert.equal(await page.locator("#name-preview").textContent(),"学年_資料.pdf");
      await page.locator("#merge").click();
      await page.locator("#result").waitFor({state:"visible"});
      assert.match(await page.locator("#result-info").textContent(),/3ページ/);
      const downloadPromise=page.waitForEvent("download");
      await page.locator("#download").click();
      const download=await downloadPromise;
      assert.equal(download.suggestedFilename(),"学年_資料.pdf");
      const merged=await PDFDocument.load(await fs.readFile(await download.path()));
      assert.deepEqual(merged.getPages().map(p=>[p.getWidth(),p.getHeight(),p.getRotation().angle]),[[420,297,180],[595,842,0],[842,595,90]]);
      // An invalid PDF invalidates old output and blocks merge; removing it restores eligibility.
      await add(page,[fixtures.invalid]);
      await page.locator(".file-row.error").waitFor();
      await page.locator("#choose:enabled").waitFor({state:"visible"});
      assert.equal(await page.locator("#result").isHidden(),true);
      assert.equal(await page.locator("#merge").isDisabled(),true);
      await page.locator(".file-row.error").getByRole("button",{name:"削除 broken.pdf"}).click();
      assert.equal(await page.locator("#merge").isEnabled(),true);
      // File picker reset: adding the exact same file twice is allowed intentionally.
      await add(page,[fixtures.b]);await ready(page,3);
      assert.equal(await page.locator("#total-pages").textContent(),"4");
      // A filename that resembles HTML must remain text, never become a DOM element.
      const tricky={...fixtures.b,name:"<img src=x onerror=alert(1)>.pdf"};
      await add(page,[tricky]);await ready(page,4);
      assert.equal(await page.locator(".file-name").last().textContent(),tricky.name);
      assert.equal(await page.locator(".file-list img").count(),0);
      page.once("dialog",d=>d.dismiss());await page.locator("#clear").click();
      assert.equal(await page.locator(".file-row").count(),4);
      page.once("dialog",d=>d.accept());await page.locator("#clear").click();
      assert.equal(await page.locator(".file-row").count(),0);
      assert.equal(await page.locator("#merge").isDisabled(),true);
      assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
      assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
    }finally{if(context)await context.close();await browser.close();}
  });
}
test("chromium: CDN failure is recoverable and does not accept files",{timeout:30000},async()=>{
  const browser=await chromium.launch({headless:true});
  let context;
  try{
    const session=await pageFor(browser,true);context=session.context;const {page}=session;
    await page.locator("#reload").waitFor({state:"visible"});
    assert.equal(await page.locator("#choose").isDisabled(),true);
    assert.equal(await page.locator("#merge").isDisabled(),true);
    await hasText(page,"#status","読み込めません");
  }finally{if(context)await context.close();await browser.close();}
});

for(const [engineName,engine] of [["chromium",chromium],["webkit",webkit]]){
  test(engineName+": single HTML opens offline and saves a real merged PDF",{timeout:60000},async()=>{
    const browser=await engine.launch({headless:true});
    let context;
    try{
      const file=path.join(root,"dist","PDF-renketu-offline.html");
      await fs.access(file);
      // WebKit on Linux may reject file:// navigation when emulated offline is enabled.
      // Block and record all HTTP(S) requests for BOTH engines, even when offline emulation is off.
      context=await browser.newContext({acceptDownloads:true,offline:engineName==="chromium",viewport:{width:768,height:900}});
      const requests=[];
      await context.route(/^https?:\/\//,async route=>{requests.push(route.request().url());await route.abort();});
      const page=await context.newPage();
      const errors=[];page.on("pageerror",e=>errors.push(e.message));
      await page.goto(pathToFileURL(file).href);
      await page.locator("#choose:enabled").waitFor({state:"visible"});
      await hasText(page,".privacy-note","インターネット接続は不要");
      await add(page,[fixtures.a,fixtures.b]);await ready(page,2);
      await page.locator("#output-name").fill("offline_test");
      await page.locator("#merge").click();
      await page.locator("#result").waitFor({state:"visible"});
      const downloadPromise=page.waitForEvent("download");
      await page.locator("#download").click();
      const download=await downloadPromise;
      assert.equal(download.suggestedFilename(),"offline_test.pdf");
      const merged=await PDFDocument.load(await fs.readFile(await download.path()));
      assert.deepEqual(merged.getPages().map(p=>[p.getWidth(),p.getHeight(),p.getRotation().angle]),[[595,842,0],[842,595,90],[420,297,180]]);
      assert.deepEqual(errors,[]);
      assert.deepEqual(requests,[]);
      assert.equal(await page.locator("#license-notices summary").count(),1);
      await page.locator("#license-notices summary").click();
      await hasText(page,"#license-notices pre","MIT");
    }finally{if(context)await context.close();await browser.close();}
  });
}
