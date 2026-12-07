"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {PDFDocument,degrees}=require("pdf-lib");
const core=require("../merge-core.js");
async function fixture(name,sizes){
  const doc=await PDFDocument.create();
  for(const [w,h,rotation] of sizes){const page=doc.addPage([w,h]);if(rotation)page.setRotation(degrees(rotation));}
  const bytes=await doc.save();
  return new File([bytes],name,{type:"application/pdf"});
}
test("real PDFs: preserve order, page count, mixed size and rotation",async()=>{
  const a=await fixture("A.pdf",[[595,842,0],[842,595,90]]);
  const b=await fixture("B.pdf",[[420,297,180]]);
  const entries=[];
  for(const [id,file] of [["b",b],["a",a]])entries.push({id,file,state:"ready",pages:await core.inspectFile(file,PDFDocument)});
  const result=await core.mergeFiles(entries,PDFDocument);
  const doc=await PDFDocument.load(result.bytes);
  assert.equal(result.pages,3);
  assert.deepEqual(doc.getPages().map(p=>[p.getWidth(),p.getHeight(),p.getRotation().angle]),[[420,297,180],[595,842,0],[842,595,90]]);
});
test("real PDF: same source twice and file with empty MIME",async()=>{
  const a=await fixture("original.pdf",[[200,300,0]]);
  const file=new File([await a.arrayBuffer()],"コピー.pdf",{type:""});
  const pages=await core.inspectFile(file,PDFDocument);
  const r=await core.mergeFiles([{id:"a",file,state:"ready",pages},{id:"b",file,state:"ready",pages}],PDFDocument);
  assert.equal((await PDFDocument.load(r.bytes)).getPageCount(),2);
});
test("real parser rejects malformed PDF",async()=>{
  const broken=new File(["%PDF-1.7\ninvalid PDF"],"broken.pdf",{type:"application/pdf"});
  await assert.rejects(()=>core.inspectFile(broken,PDFDocument));
});
