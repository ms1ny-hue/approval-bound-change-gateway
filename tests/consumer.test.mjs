import test from 'node:test';
import assert from 'node:assert/strict';
import {GatewayStore} from '../src/store.mjs';
import {ReceiptConsumer} from '../src/consumer.mjs';
import {actors} from '../src/server.mjs';
const [proposer,reviewer,executor,editor]=actors;
function event(db,requestId='req',room='Studio B'){let p=db.execute(proposer,{type:'propose',recordId:'EDU-104',changes:{room},requestId}).proposal;db.execute(reviewer,{type:'approve',proposalId:p.id});return db.execute(executor,{type:'apply',proposalId:p.id}).receipt}
test('independent consumer updates record projection from outbox only',()=>{const g=new GatewayStore(),c=new ReceiptConsumer();const e=event(g);assert.equal(c.record(e.subject).fields.room,'Studio A');assert.equal(c.ingest(g.receipts()[0]).status,'applied');assert.equal(c.record(e.subject).fields.room,'Studio B');g.close();c.close()});
test('receipt duplicate cannot increment projection again',()=>{const g=new GatewayStore(),c=new ReceiptConsumer();const e=event(g);c.ingest(e);assert.equal(c.ingest(e).status,'duplicate');assert.equal(c.record(e.subject).revision,2);g.close();c.close()});
test('same event ID with changed content conflicts',()=>{const g=new GatewayStore(),c=new ReceiptConsumer();const e=event(g);c.ingest(e);const bad=structuredClone(e);bad.data.after.room='Studio C';assert.throws(()=>c.ingest(bad),/EVENT_ID_CONFLICT/);assert.equal(c.record(e.subject).fields.room,'Studio B');g.close();c.close()});
test('out-of-order event is rejected until previous arrives',()=>{const g=new GatewayStore(),c=new ReceiptConsumer();const a=event(g),b=event(g,'second','Studio C');assert.throws(()=>c.ingest(b),/REFRESH_REQUIRED/);c.ingest(a);c.ingest(b);assert.equal(c.record(a.subject).fields.room,'Studio C');assert.equal(c.record(a.subject).revision,3);g.close();c.close()});
test('unknown event type rejected before projection update',()=>{const g=new GatewayStore(),c=new ReceiptConsumer();const e=event(g);e.type='unknown';assert.throws(()=>c.ingest(e),/INVALID_EVENT/);assert.equal(c.record('EDU-104').revision,1);g.close();c.close()});
test('prior manual edit makes separate projection need refresh instead of silent overwrite',()=>{const g=new GatewayStore(),c=new ReceiptConsumer();g.execute(editor,{type:'edit',recordId:'EDU-104',changes:{seats:20}});const e=event(g);assert.throws(()=>c.ingest(e),/REFRESH_REQUIRED/);assert.equal(c.record('EDU-104').fields.seats,18);g.close();c.close()});
