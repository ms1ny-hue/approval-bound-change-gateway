import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import { openFixture, FIXTURE_CALENDAR, FIXTURE_EVENT } from '../src/adapters/calendar-fixture.mjs';
import { createFixtureClient, createIsolatedGoogleTestClient, CalendarJournal, CalendarWorkflow, SCOPE } from '../src/adapters/calendar.mjs';

const actors={app:{id:'app-01',role:'proposer'}, reviewer:{id:'reviewer-01',role:'reviewer'}, worker:{id:'worker-01',role:'executor'}};
async function setup(t,path=':memory:'){
  const fixture=await openFixture();const client=createFixtureClient(fixture.origin);
  const journal=new CalendarJournal(path),flow=new CalendarWorkflow(journal,client);
  t.after(async()=>{journal.close();await fixture.close()});return{fixture,client,journal,flow};
}
async function prepare(flow,requestId='req-1'){
  const p=await flow.propose(actors.app,{requestId,location:'Studio B'});
  return flow.approve(actors.reviewer,p.id);
}
test('location-only conditional PATCH applies exact review plus private operation marker; replay has no HTTP write',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);const a=await flow.execute(actors.worker,p.id);
 assert.equal(a.status,'applied');assert.equal(fixture.event().location,'Studio B');assert.equal(fixture.event().summary,'AFHQ synthetic photography workshop');
 assert.equal(fixture.metrics().patchCalls,1);assert.equal(fixture.metrics().writes,1);assert.equal(fixture.metrics().lastIfMatch,'"v1"');
 assert.deepEqual(Object.keys(fixture.metrics().lastBody).sort(),['extendedProperties','location']);
 assert.equal(fixture.event().extendedProperties.private.keep,'preserved');
 assert.equal(fixture.event().extendedProperties.private.afhq_apply_id,p.operationId);
 assert.equal((await flow.execute(actors.worker,p.id)).status,'applied');assert.equal(fixture.metrics().patchCalls,1);
});
test('stale provider ETag returns actual HTTP 412, preserves external edit, requires fresh approval',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);
 fixture.changeOnPatch({location:'Studio C'});const a=await flow.execute(actors.worker,p.id);
 assert.equal(a.status,'stale');assert.equal(fixture.event().location,'Studio C');assert.equal(fixture.metrics().patchCalls,1);assert.equal(fixture.metrics().writes,0);
 assert.equal((await flow.execute(actors.worker,p.id)).status,'stale');assert.equal(fixture.metrics().patchCalls,1);
 const n=await flow.propose(actors.app,{requestId:'fresh',location:'Studio B'});assert.equal(n.before.location,'Studio C');assert.notEqual(n.baseEtag,p.baseEtag);
 assert.equal(n.status,'pending');assert.throws(()=>flow.approve(actors.app,n.id),/FORBIDDEN/);
});
test('lost successful HTTP response is reconciled by GET marker and exact field, then replay is a no-op',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);fixture.dropResponseAfterCommit();
 const a=await flow.execute(actors.worker,p.id);assert.equal(a.status,'applied_reconciled');
 assert.equal(fixture.event().location,'Studio B');assert.equal(fixture.metrics().writes,1);
 assert.equal(fixture.metrics().patchCalls,1);assert.ok(fixture.metrics().getCalls>=3);
 await flow.execute(actors.worker,p.id);assert.equal(fixture.metrics().patchCalls,1);
});
test('coincidental matching value without operation marker is manual review, no retry',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);fixture.dropBeforeCommit({location:'Studio B'});
 const a=await flow.execute(actors.worker,p.id);assert.equal(a.status,'manual_review');assert.equal(fixture.event().location,'Studio B');assert.equal(fixture.metrics().writes,0);
 await flow.execute(actors.worker,p.id);assert.equal(fixture.metrics().patchCalls,1);
});
test('successful commit followed by another edit changing location is manual review, not reapply',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);fixture.dropResponseAfterCommit({location:'Studio C'});
 const a=await flow.execute(actors.worker,p.id);assert.equal(a.status,'manual_review');assert.equal(fixture.event().location,'Studio C');assert.equal(fixture.metrics().writes,1);
 await flow.execute(actors.worker,p.id);assert.equal(fixture.metrics().patchCalls,1);
});
test('loss before commit and unchanged old values stays manual review, never blind retry',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);fixture.dropBeforeCommit();
 assert.equal((await flow.execute(actors.worker,p.id)).status,'manual_review');assert.equal(fixture.event().location,'Studio A');
 await flow.execute(actors.worker,p.id);assert.equal(fixture.metrics().patchCalls,1);assert.equal(fixture.metrics().writes,0);
});
test('unavailable read-back also requires manual review with no retry',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);fixture.dropResponseAfterCommit();fixture.failGetAfterPatch();
 assert.equal((await flow.execute(actors.worker,p.id)).status,'manual_review');assert.equal(fixture.metrics().patchCalls,1);
});
test('journal persists dispatch claim before network; reopened journal reconciles only after stopped-worker confirmation',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'calendar-journal-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const path=join(dir,'db.sqlite');
 const fixture=await openFixture();t.after(()=>fixture.close());const client=createFixtureClient(fixture.origin);
 let journal=new CalendarJournal(path),flow=new CalendarWorkflow(journal,client);const p=await prepare(flow);
 const claimed=journal.claim(p.id,actors.worker.id);const event=await client.patch(claimed);assert.equal(event.kind,'success');journal.close();
 journal=new CalendarJournal(path);t.after(()=>journal.close());flow=new CalendarWorkflow(journal,client);
 assert.equal((await flow.execute(actors.worker,p.id)).status,'dispatching');await assert.rejects(()=>flow.recover(actors.worker,p.id),/STOPPED_WORKER_REQUIRED/);
 assert.equal((await flow.recover(actors.worker,p.id,{workerStopped:true})).status,'applied_reconciled');assert.equal(fixture.metrics().patchCalls,1);
});
test('wrong role and self-approval rejected; unapproved proposal cannot execute',async t=>{
 const {flow,fixture}=await setup(t);const p=await flow.propose(actors.app,{requestId:'r',location:'Studio B'});
 assert.throws(()=>flow.approve({id:'app-01',role:'reviewer'},p.id),/SELF_APPROVAL/);
 await assert.rejects(()=>flow.execute(actors.worker,p.id),/NOT_APPROVED/);
 flow.approve(actors.reviewer,p.id);await assert.rejects(()=>flow.execute(actors.reviewer,p.id),/FORBIDDEN/);assert.equal(fixture.metrics().patchCalls,0);
});
test('idempotent proposal replay and conflict, no payload field substitution',async t=>{
 const {flow,fixture}=await setup(t);const p=await flow.propose(actors.app,{requestId:'r',location:'Studio B'});
 const same=await flow.propose(actors.app,{requestId:'r',location:'Studio B'});assert.equal(same.id,p.id);assert.equal(fixture.metrics().getCalls,1);
 await assert.rejects(()=>flow.propose(actors.app,{requestId:'r',location:'Studio C'}),/IDEMPOTENCY_CONFLICT/);
 await assert.rejects(()=>flow.propose(actors.app,{requestId:'r2',location:'Studio B',attendees:[]}),/INVALID_COMMAND/);
});
test('fixture scope enforces allowlisted location and rejects unsafe provider event before write',async t=>{
 const {fixture,flow}=await setup(t);await assert.rejects(()=>flow.propose(actors.app,{requestId:'r',location:'Unknown'}),/INVALID_LOCATION/);
 const p=await prepare(flow);fixture.externalEdit({attendees:[{email:'fixture@example.invalid'}]});const a=await flow.execute(actors.worker,p.id);
 assert.equal(a.status,'manual_review');assert.equal(fixture.metrics().patchCalls,0);
});
test('fixture client cannot target external URL or primary calendar; live requires opt-in, narrow scope and exact secondary calendar ID',()=>{
 assert.throws(()=>createFixtureClient('https://example.org'),/FIXTURE_ONLY/);
 assert.throws(()=>createFixtureClient('http://127.0.0.1:1234/path'),/FIXTURE_ONLY/);
 assert.throws(()=>createIsolatedGoogleTestClient({calendarId:'primary'}),/LIVE_OPT_IN_REQUIRED/);
 const config={acknowledgment:'I own this isolated app-created synthetic calendar',grantScopes:[SCOPE],calendarId:'calendar-id@group.calendar.google.com',eventId:'synthetic-id',getAccessToken:async()=>{throw Error('not called')}};
 assert.throws(()=>createIsolatedGoogleTestClient({...config,calendarId:'primary'}),/ISOLATED_CALENDAR_REQUIRED/);
 assert.throws(()=>createIsolatedGoogleTestClient({...config,grantScopes:['https://www.googleapis.com/auth/calendar']}),/NARROW_SCOPE_REQUIRED/);
 assert.doesNotThrow(()=>createIsolatedGoogleTestClient(config)); // construction only, no remote call
 assert.equal(FIXTURE_CALENDAR,'afhq-fixture-calendar');assert.equal(FIXTURE_EVENT,'afhq-workshop-001');
});

test('concurrent executes share persisted exclusive dispatch claim',async t=>{
 const {fixture,flow}=await setup(t);const p=await prepare(flow);
 const [a,b]=await Promise.all([flow.execute(actors.worker,p.id),flow.execute(actors.worker,p.id)]);
 assert.ok([a.status,b.status].includes('applied'));assert.ok(['applied','dispatching'].includes(a.status));assert.ok(['applied','dispatching'].includes(b.status));
 assert.equal(fixture.metrics().patchCalls,1);assert.equal(fixture.metrics().writes,1);
});
test('adapter refuses a non-claimed proposal and cannot silently switch target',async t=>{
 const {fixture,client,journal,flow}=await setup(t);const p=await prepare(flow);
 await assert.rejects(()=>client.patch(p),/INVALID_BOUND_PROPOSAL/);
 const other=await openFixture();t.after(()=>other.close());
 const switched=new CalendarWorkflow(journal,createFixtureClient(other.origin));
 await assert.rejects(()=>switched.execute(actors.worker,p.id),/TARGET_MISMATCH/);
 assert.equal(fixture.metrics().patchCalls,0);assert.equal(other.metrics().patchCalls,0);
});
