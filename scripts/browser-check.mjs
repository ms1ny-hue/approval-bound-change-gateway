import {spawn} from 'node:child_process';
import {mkdtempSync,existsSync,readFileSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const root=process.cwd(); mkdirSync(join(root,'qa'),{recursive:true});
const profile=mkdtempSync(join(tmpdir(),'afhq-approval-chrome-'));
const chrome=spawn(process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless=new','--remote-debugging-port=0','--no-first-run','--disable-gpu','--disable-background-networking','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
let ws;
try{
 let portfile=join(profile,'DevToolsActivePort');for(let i=0;i<100&&!existsSync(portfile);i++)await delay(100);
 const port=readFileSync(portfile,'utf8').split('\n')[0];
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let seq=0,pending=new Map(),errors=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const q=pending.get(m.id);pending.delete(m.id);m.error?q.reject(Error(m.error.message)):q.resolve(m.result)}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text)};
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 const evaluate=async expression=>{const r=await cdp('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const click=id=>evaluate("document.getElementById("+JSON.stringify(id)+").click()");
 const sel=id=>evaluate("var el=document.getElementById('scenario');el.value="+JSON.stringify(id)+";el.dispatchEvent(new Event('change'))");
 const stat=()=>evaluate("({status:document.getElementById('status').textContent,version:document.getElementById('version').textContent,receipts:document.getElementById('receipts').textContent,notice:document.getElementById('notice').textContent,receipt:document.getElementById('receiptText').textContent,overflow:document.documentElement.scrollWidth>innerWidth})");
 const start=async (width,height,file)=>{await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await cdp('Page.navigate',{url:pathToFileURL(join(root,file)).href});for(let i=0;i<40;i++){if(await evaluate("document.getElementById('scenario')?.options.length===4"))return;await delay(100)}throw Error('Demo did not initialize')};
 await cdp('Page.enable');await cdp('Runtime.enable');
 let count=0;
 for(const [w,h,file] of [[1440,1000,'docs/index.html'],[390,844,'approval-bound-change-gateway.html']]){
  await start(w,h,file);
  for(const id of ['EDU-104','LOG-208','MED-306','LAW-501']){
   await sel(id);assert.equal((await stat()).status,'Ready');
   await click('propose');assert.equal((await stat()).status,'Pending');
   await click('approve');assert.equal((await stat()).status,'Approved');
   await click('apply');let a=await stat();assert.equal(a.status,'Applied');assert.equal(a.version,'2');assert.equal(a.receipts,'1');assert.equal(JSON.parse(a.receipt).data.recordId,id);if(a.overflow) console.log(await evaluate("Array.from(document.querySelectorAll('*')).map(x=>({name:x.tagName,cls:x.className,right:x.getBoundingClientRect().right,width:x.getBoundingClientRect().width})).filter(x=>x.right>innerWidth+1).slice(0,20)"));assert.equal(a.overflow,false);
   await click('replay');a=await stat();assert.equal(a.receipts,'1');assert.equal(a.version,'2');
   await click('reset');await click('propose');await click('approve');await click('intervene');await click('apply');a=await stat();assert.equal(a.status,'Stale');assert.equal(a.version,'2');assert.equal(a.receipts,'0');if(a.overflow) console.log(await evaluate("Array.from(document.querySelectorAll('*')).map(x=>({name:x.tagName,cls:x.className,right:x.getBoundingClientRect().right,width:x.getBoundingClientRect().width})).filter(x=>x.right>innerWidth+1).slice(0,20)"));assert.equal(a.overflow,false);
   count+=2;console.log(w,id,'commit/replay and stale rollback passed');
  }
  await sel('EDU-104');await click('propose');await click('approve');await click('apply');
  const shot=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});writeFileSync(join(root,'qa','demo-'+w+'.png'),Buffer.from(shot.data,'base64'));
 }
 assert.deepEqual(errors,[]);
 console.log('PASS:',count,'scenario paths, zero page exceptions and no horizontal overflow');
}catch(e){console.error(e);process.exitCode=1}finally{ws?.close();chrome.kill();await delay(500);rmSync(profile,{recursive:true,force:true})}
