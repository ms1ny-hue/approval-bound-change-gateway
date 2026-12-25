import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, transition } from '../src/core.mjs';

const propose = {id:'app-01', role:'proposer'};
const reviewer = {id:'reviewer-01', role:'reviewer'};
const executor = {id:'worker-01', role:'executor'};
const editor = {id:'manual-01', role:'editor'};
const at = '2026-12-25T21:00:00.000Z';
const cmd = (s, a, c) => transition(s, a, c, at);
function pending(s=initialState(), fields={room:'Studio B'}) {
  return cmd(s,propose,{type:'propose',recordId:'EDU-104',changes:fields,requestId:'request-001'});
}
function approved(s=initialState()){const p=pending(s);return cmd(p.state,reviewer,{type:'approve',proposalId:p.result.proposal.id})}
function apply(s,id='CHG-0001'){return cmd(s,executor,{type:'apply',proposalId:id})}
function fails(s,a,c,code){assert.throws(()=>cmd(s,a,c),e=>e.code===code);}
test('proposal leaves authoritative record unchanged',()=>{const x=pending();assert.equal(x.state.records[0].fields.room,'Studio A');assert.equal(x.result.proposal.before.room,'Studio A');assert.equal(x.result.proposal.after.room,'Studio B')});
test('proposal captures base revision and exact resolved fields',()=>{const x=pending();assert.equal(x.result.proposal.baseVersion,1);assert.equal(x.result.proposal.after.seats,18)});
test('proposal dedup by request id returns original without extra audit',()=>{const p=pending();const r=pending(p.state);assert.equal(r.result.replayed,true);assert.equal(r.state.audit.length,1);assert.equal(r.state.proposals.length,1)});
test('reusing request id for other content conflicts',()=>{const p=pending();assert.throws(()=>pending(p.state,{room:'Studio C'}), e=>e.code==='IDEMPOTENCY_CONFLICT')});
test('allowlist prevents added arbitrary fields',()=>fails(initialState(),propose,{type:'propose',recordId:'EDU-104',changes:{owner:'attacker'},requestId:'x'},'FIELD_NOT_ALLOWED'));
test('validate numeric bounds',()=>assert.throws(()=>pending(initialState(),{seats:999}),e=>e.code==='INVALID_VALUE'));
test('reject no-op change',()=>assert.throws(()=>pending(initialState(),{room:'Studio A'}),e=>e.code==='NO_CHANGE'));
test('unknown record gives typed error',()=>fails(initialState(),propose,{type:'propose',recordId:'missing',changes:{room:'x'},requestId:'x'},'NOT_FOUND'));
test('must not apply before review',()=>fails(pending().state,executor,{type:'apply',proposalId:'CHG-0001'},'NOT_APPROVED'));
test('proposer cannot approve',()=>fails(pending().state,propose,{type:'approve',proposalId:'CHG-0001'},'FORBIDDEN'));
test('same actor cannot approve own request with role change',()=>fails(pending().state,{id:propose.id,role:'reviewer'},{type:'approve',proposalId:'CHG-0001'},'SELF_APPROVAL'));
test('reviewer cannot apply',()=>fails(approved().state,reviewer,{type:'apply',proposalId:'CHG-0001'},'FORBIDDEN'));
test('apply accepts no caller-supplied payload override',()=>fails(approved().state,executor,{type:'apply',proposalId:'CHG-0001',changes:{room:'Studio C'}},'UNEXPECTED_FIELD'));
test('approve then apply exact change, revision and receipt',()=>{const a=apply(approved().state);assert.equal(a.state.records[0].fields.room,'Studio B');assert.equal(a.state.records[0].version,2);assert.equal(a.result.receipt.data.after.room,'Studio B');assert.equal(a.result.receipt.specversion,'1.0');assert.equal(a.state.receipts.length,1)});
test('replayed apply returns same receipt with no additional effects',()=>{const a=apply(approved().state);const r=apply(a.state);assert.deepEqual(r.result.receipt,a.result.receipt);assert.equal(r.result.replayed,true);assert.equal(r.state.records[0].version,2);assert.equal(r.state.receipts.length,1);assert.equal(r.state.audit.length,3)});
test('stale before approval becomes stale and never approved',()=>{const p=pending();const e=cmd(p.state,editor,{type:'edit',recordId:'EDU-104',changes:{seats:20}});const a=cmd(e.state,reviewer,{type:'approve',proposalId:'CHG-0001'});assert.equal(a.result.status,'stale');assert.equal(a.state.receipts.length,0);assert.equal(a.state.records[0].fields.room,'Studio A')});
test('stale at apply becomes stale and preserves intervening write',()=>{const p=approved();const e=cmd(p.state,editor,{type:'edit',recordId:'EDU-104',changes:{seats:20}});const a=apply(e.state);assert.equal(a.result.status,'stale');assert.equal(a.state.records[0].fields.seats,20);assert.equal(a.state.records[0].fields.room,'Studio A');assert.equal(a.state.receipts.length,0)});
test('unrelated record change does not stale approval',()=>{const p=approved();const e=cmd(p.state,editor,{type:'edit',recordId:'LOG-208',changes:{dock:'Dock 5'}});assert.equal(apply(e.state).result.status,'applied')});
test('rejected proposal cannot apply or be reopened',()=>{const p=pending();const r=cmd(p.state,reviewer,{type:'reject',proposalId:'CHG-0001'});fails(r.state,executor,{type:'apply',proposalId:'CHG-0001'},'NOT_APPROVED');fails(r.state,reviewer,{type:'approve',proposalId:'CHG-0001'},'NOT_PENDING')});
test('two proposals for one revision cannot both commit',()=>{let s=pending().state;s=cmd(s,propose,{type:'propose',recordId:'EDU-104',changes:{room:'Studio C'},requestId:'two'}).state;s=cmd(s,reviewer,{type:'approve',proposalId:'CHG-0001'}).state;s=cmd(s,reviewer,{type:'approve',proposalId:'CHG-0002'}).state;s=apply(s).state;const r=apply(s,'CHG-0002');assert.equal(r.result.status,'stale');assert.equal(r.state.records[0].fields.room,'Studio B');assert.equal(r.state.receipts.length,1)});
test('all four sector records support safe updates',()=>{for(const [id,fields] of [['EDU-104',{room:'Studio B'}],['LOG-208',{dock:'Dock 5'}],['MED-306',{desk:'Desk 2'}],['LAW-501',{owner:'Review team'}]]){let p=cmd(initialState(),propose,{type:'propose',recordId:id,changes:fields,requestId:'req'});p=cmd(p.state,reviewer,{type:'approve',proposalId:p.result.proposal.id});const a=apply(p.state);assert.equal(a.result.status,'applied')}});
test('input remains unchanged',()=>{const s=initialState(), original=structuredClone(s);pending(s);assert.deepEqual(s,original)});
