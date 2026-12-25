import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {GatewayStore} from '../src/store.mjs';
import {createGatewayServer,actors} from '../src/server.mjs';
const [proposer,reviewer,executor,editor]=actors;
const proposal={type:'propose',recordId:'EDU-104',changes:{room:'Studio B'},requestId:'example'};
const approve={type:'approve',proposalId:'CHG-0001'};
const apply={type:'apply',proposalId:'CHG-0001'};

test('atomic application persists both record and outbox across reopen',()=>{
 const dir=mkdtempSync(join(tmpdir(),'gateway-')),path=join(dir,'db.sqlite');
 try{let db=new GatewayStore(path);db.execute(proposer,proposal);db.execute(reviewer,approve);const r=db.execute(executor,apply);db.close();db=new GatewayStore(path);assert.equal(db.state().records[0].version,2);assert.deepEqual(db.receipts(),[r.receipt]);assert.equal(db.execute(executor,apply).replayed,true);assert.equal(db.receipts().length,1);db.close();}finally{rmSync(dir,{recursive:true,force:true});}
});
test('forced outbox failure rolls back authoritative change',()=>{
 const db=new GatewayStore();db.execute(proposer,proposal);db.execute(reviewer,approve);
 db.db.exec("CREATE TRIGGER force_failure BEFORE INSERT ON change_outbox BEGIN SELECT RAISE(ABORT, 'forced failure'); END");
 assert.throws(()=>db.execute(executor,apply),/forced failure/);assert.equal(db.state().records[0].version,1);assert.equal(db.state().proposals[0].status,'approved');assert.equal(db.receipts().length,0);db.db.exec('DROP TRIGGER force_failure');assert.equal(db.execute(executor,apply).status,'applied');db.close();
});
test('two independent database connections observe intervening update',()=>{
 const dir=mkdtempSync(join(tmpdir(),'gateway-')),path=join(dir,'db.sqlite');
 try{const a=new GatewayStore(path),b=new GatewayStore(path);a.execute(proposer,proposal);a.execute(reviewer,approve);b.execute(editor,{type:'edit',recordId:'EDU-104',changes:{seats:20}});assert.equal(a.execute(executor,apply).status,'stale');assert.equal(b.state().records[0].fields.seats,20);assert.equal(a.receipts().length,0);a.close();b.close();}finally{rmSync(dir,{recursive:true,force:true});}
});
test('HTTP API enforces actor token and exact stored payload, returns receipt',async t=>{
 const db=new GatewayStore();const server=createGatewayServer(db,new Map(actors.map(a=>[a.role,a])));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.close();db.close()});
 const url='http://127.0.0.1:'+server.address().port;
 const send=(role,c)=>fetch(url+'/commands',{method:'POST',headers:{'Content-Type':'application/json',...(role?{Authorization:'Bearer '+role}:{})},body:JSON.stringify(c)});
 assert.equal((await send(null,proposal)).status,401);
 assert.equal((await send('proposer',proposal)).status,200);
 assert.equal((await send('proposer',approve)).status,403);
 assert.equal((await send('executor',apply)).status,409);
 assert.equal((await send('reviewer',approve)).status,200);
 assert.equal((await send('executor',{...apply,changes:{room:'Studio C'}})).status,400);
 const result=await (await send('executor',apply)).json();assert.equal(result.status,'applied');
 assert.equal(result.receipt.data.after.room,'Studio B');
 const replay=await (await send('executor',apply)).json();assert.equal(replay.replayed,true);
 const events=await (await fetch(url+'/receipts',{headers:{Authorization:'Bearer executor'}})).json();assert.equal(events.events.length,1);
});
test('HTTP stale result commits a stale proposal without emitting receipt',async t=>{
 const db=new GatewayStore();const server=createGatewayServer(db,new Map(actors.map(a=>[a.role,a])));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.close();db.close()});
 const url='http://127.0.0.1:'+server.address().port;
 const send=(role,c)=>fetch(url+'/commands',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+role},body:JSON.stringify(c)});
 await send('proposer',proposal);await send('reviewer',approve);await send('editor',{type:'edit',recordId:'EDU-104',changes:{seats:20}});
 const response=await send('executor',apply);assert.equal(response.status,409);assert.equal((await response.json()).status,'stale');assert.equal(db.state().proposals[0].status,'stale');assert.equal(db.receipts().length,0);
});
