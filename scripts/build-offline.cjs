"use strict";
// Build a portable HTML file with no runtime HTTP dependencies.
// Only installed, pinned npm dependencies are used. Never include user PDFs.
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {createRequire}=require("node:module");
const root=path.resolve(__dirname,"..");
const read=p=>fs.readFileSync(p,"utf8").replace(/\r\n?/g,"\n");
const appRequire=createRequire(path.join(root,"package.json"));
const sha=text=>"'sha256-"+crypto.createHash("sha256").update(text,"utf8").digest("base64")+"'";
const escapeHtml=text=>text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const replaceExactly=(str,needle,value)=>{
  if(str.split(needle).length!==2)throw Error("Expected exactly one occurrence: "+needle);
  return str.replace(needle,()=>value);
};
const rawScript=appRequire.resolve("pdf-lib/dist/pdf-lib.min.js");
const libRoot=path.dirname(path.dirname(rawScript));
const libPackage=path.join(libRoot,"package.json");
const libMeta=JSON.parse(read(libPackage));
const expected=JSON.parse(read(path.join(root,"package.json"))).devDependencies["pdf-lib"];
if(libMeta.version!==expected)throw Error("Unexpected pdf-lib version "+libMeta.version);
function locatePackage(name,parent){
  const req=createRequire(parent);
  try{return req.resolve(name+"/package.json");}catch{
    let dir=path.dirname(req.resolve(name));
    for(;;){
      const candidate=path.join(dir,"package.json");
      if(fs.existsSync(candidate)&&JSON.parse(read(candidate)).name===name)return candidate;
      const next=path.dirname(dir);if(next===dir)throw Error("Cannot locate "+name);dir=next;
    }
  }
}
const visited=new Set(),notices=[];
function collectLicenses(pkgPath){
  const key=fs.realpathSync(pkgPath);
  if(visited.has(key))return;
  visited.add(key);
  const meta=JSON.parse(read(key)),dir=path.dirname(key);
  const files=fs.readdirSync(dir).filter(n=>/^(licen[cs]e|copying|notice)(?:[._-].*)?$/i.test(n)&&fs.statSync(path.join(dir,n)).isFile()).sort();
  if(!files.some(n=>/^(licen[cs]e|copying)/i.test(n)))throw Error("Missing license file for "+meta.name+"@"+meta.version);
  notices.push(meta.name+"@"+meta.version+" ("+String(meta.license||"See license text")+")\n"+files.map(n=>n+"\n"+read(path.join(dir,n))).join("\n\n"));
  for(const dep of Object.keys(meta.dependencies||{}).sort())collectLicenses(locatePackage(dep,key));
}
collectLicenses(libPackage);
let html=read(path.join(root,"index.html"));
const style=read(path.join(root,"style.css"));
const lib=read(rawScript).replace(/^\s*\/\/[#@]\s*sourceMappingURL=.*$/gm,"");
const core=read(path.join(root,"merge-core.js"));
const app=replaceExactly(read(path.join(root,"app.js")),"PDF処理ライブラリを読み込めませんでした。ネット接続を確認し、再読み込みしてください。","PDF処理ライブラリを読み込めませんでした。オフライン版のHTMLを取得し直してください。");
const scripts=[lib,core,app].map(s=>"\n"+s+"\n");
const css="\n"+style+"\n";
if(scripts.some(s=>/<\/script/i.test(s))||/<\/style/i.test(css))throw Error("Unsafe raw HTML terminator in bundle");
const csp="default-src 'none'; script-src "+scripts.map(sha).join(" ")+"; style-src "+sha(css)+"; connect-src 'none'; img-src data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'";
const oldCsp=html.match(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/);
if(!oldCsp)throw Error("Missing CSP meta");
html=replaceExactly(html,oldCsp[0],'<meta http-equiv="Content-Security-Policy" content="'+csp+'">');
html=replaceExactly(html,'<link rel="stylesheet" href="./style.css">',"<style>"+css+"</style>");
html=replaceExactly(html,'<script defer src="https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js" crossorigin="anonymous"></script>\n<script defer src="./merge-core.js"></script>\n<script defer src="./app.js"></script>',"");
html=replaceExactly(html,"ページの読み込み時にはPDF処理ライブラリの取得に通信が必要です。","オフライン版のため、インターネット接続は不要です。");
html=replaceExactly(html,"<title>PDF連結くん | まなびたね</title>","<title>PDF連結くん オフライン版 | まなびたね</title>");
html=replaceExactly(html,"<h1>PDF連結くん</h1>","<h1>PDF連結くん</h1><p class=\"muted\">オフライン版（単体HTML）</p>");
const license='<section id="license-notices" class="help"><details><summary>オープンソースライセンス</summary><pre>'+escapeHtml(notices.join("\n\n====================\n\n"))+"</pre></details></section>";
html=replaceExactly(html,"</main>",license+"\n</main>");
html=replaceExactly(html,"</body>",scripts.map(s=>"<script>"+s+"</script>").join("\n")+"\n</body>");
const out=path.join(root,"dist");fs.mkdirSync(out,{recursive:true});
const file=path.join(out,"PDF-renketu-offline.html");
fs.writeFileSync(file,html,"utf8");
const digest=crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
fs.writeFileSync(path.join(out,"SHA256SUMS.txt"),digest+"  PDF-renketu-offline.html\n");
fs.writeFileSync(path.join(out,"使い方.txt"),"PDF連結くん v"+JSON.parse(read(path.join(root,"package.json"))).version+" オフライン版\n\n1. ZIPを展開し、PDF-renketu-offline.htmlをデスクトップブラウザーで開きます。\n2. PDFを追加し、順番を整え、結合して保存します。\n3. 保存後にPDFを開き、内容を確認してください。\n\nネット接続は不要です。ファイルはアップロードされません。\n学校・組織のセキュリティ規程に従って利用してください。\niOS/iPadOSのファイルアプリでの起動・保存は未確認です。\n第三者ライセンスはHTML末尾に収録しています。\n","utf8");
console.log("Built "+file+" ("+fs.statSync(file).size+" bytes; "+notices.length+" packages licensed)");
console.log("SHA256 "+digest);
