// Google Calendar-shaped adapter for the approval-bound change gateway.
// Default execution is localhost-only. The isolated Google test configuration is explicit and untested.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
export const SCOPE='https://www.googleapis.com/auth/calendar.app.created';
export const FIXTURE_CALENDAR='afhq-fixture-calendar';
export const FIXTURE_EVENT='afhq-workshop-001';
export const SUMMARY='AFHQ synthetic photography workshop';
const LOCATION=['Studio A','Studio B','Studio C'];
const FIELDS='id,etag,status,summary,location,eventType,attendees(self),attendeesOmitted,recurrence,recurringEventId,locked,extendedProperties';
function fail(code){throw Error(code);}
function id(s){return typeof s==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(s);}
function strongEtag(v){return typeof v==='string'&&/^"[^"\r\n]+"$/.test(v);}
function role(a,r){if(!a||!id(a.id)||a.role!==r)fail('FORBIDDEN');}
function validLocation(x){return LOCATION.includes(x);}
function safeEvent(e,target){
  if(!e||e.id!==target.eventId||e.summary!==SUMMARY||e.status!=='confirmed'||e.eventType!=='default'||
     e.locked===true||e.attendeesOmitted===true||!strongEtag(e.etag)||!validLocation(e.location)||e.extendedProperties?.private?.afhq_fixture!=='yes'||
     (e.attendees!==undefined&&(!Array.isArray(e.attendees)||e.attendees.length))||
     (e.recurrence!==undefined&&(!Array.isArray(e.recurrence)||e.recurrence.length))||e.recurringEventId)fail('UNSAFE_OR_UNEXPECTED_EVENT');
  return {id:e.id,etag:e.etag,summary:e.summary,location:e.location,marker:e.extendedProperties.private.afhq_apply_id??null};
}
function buildClient({origin,calendarId,eventId,getAccessToken}){
  const target={calendarId,eventId,origin};const targetKey=JSON.stringify(target);
  const url=origin+'/calendar/v3/calendars/'+encodeURIComponent(calendarId)+'/events/'+encodeURIComponent(eventId);
  async function call(method,proposal){
    const params=new URLSearchParams({fields:FIELDS});
    const headers={Accept:'application/json','Cache-Control':'no-store'};
    if(getAccessToken){const token=await getAccessToken();if(typeof token!=='string'||!token||/[\r\n]/.test(token))fail('TOKEN_REQUIRED');headers.Authorization='Bearer '+token;}
    let body;
    if(method==='PATCH'){
      if(proposal.status!=='dispatching'||proposal.targetKey!==targetKey||!strongEtag(proposal.baseEtag)||!validLocation(proposal.after?.location)||!id(proposal.operationId))fail('INVALID_BOUND_PROPOSAL');
      params.set('sendUpdates','none');headers['Content-Type']='application/json';headers['If-Match']=proposal.baseEtag;
      // Only the approved location and operation metadata are writable; never spread the event.
      body=JSON.stringify({location:proposal.after.location,extendedProperties:{private:{afhq_apply_id:proposal.operationId}}});
    }
    const r=await fetch(url+'?'+params,{method,headers,body,redirect:'error',signal:AbortSignal.timeout(5000),cache:'no-store'});
    if(method==='PATCH'&&r.status===412){await r.body?.cancel();return {kind:'stale'};}
    if(!r.ok){await r.body?.cancel();fail('PROVIDER_HTTP_'+r.status);}
    const event=safeEvent(await r.json(),target);
    return method==='PATCH'?{kind:'success',event}:event;
  }
  return Object.freeze({targetKey,read:()=>call('GET'),patch:proposal=>call('PATCH',proposal)});
}
export function createFixtureClient(origin){
  const u=new URL(origin);
  if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.pathname!=='/'||u.search||u.hash||u.username||u.password)fail('FIXTURE_ONLY');
  return buildClient({origin:u.origin,calendarId:FIXTURE_CALENDAR,eventId:FIXTURE_EVENT});
}
export function createIsolatedGoogleTestClient(config={}){
  if(config.acknowledgment!=='I own this isolated app-created synthetic calendar')fail('LIVE_OPT_IN_REQUIRED');
  if(!Array.isArray(config.grantScopes)||config.grantScopes.length!==1||config.grantScopes[0]!==SCOPE)fail('NARROW_SCOPE_REQUIRED');
  if(typeof config.calendarId!=='string'||!/^[A-Za-z0-9._-]+@group\.calendar\.google\.com$/.test(config.calendarId)||!id(config.eventId))fail('ISOLATED_CALENDAR_REQUIRED');
  if(typeof config.getAccessToken!=='function')fail('TOKEN_CALLBACK_REQUIRED');
  // Caller asserts their OAuth grant; this cannot verify token scopes by itself. Never issue a broader token.
  return buildClient({origin:'https://www.googleapis.com',calendarId:config.calendarId,eventId:config.eventId,getAccessToken:config.getAccessToken});
}
export class CalendarJournal {
  constructor(path=':memory:'){
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS calendar_proposals(id TEXT PRIMARY KEY,proposer TEXT NOT NULL,request_id TEXT NOT NULL,target_key TEXT NOT NULL,status TEXT NOT NULL,proposal_json TEXT NOT NULL, UNIQUE(proposer,request_id));
    `);
  }
  get(id){const r=this.db.prepare('SELECT proposal_json FROM calendar_proposals WHERE id=?').get(id);return r?JSON.parse(r.proposal_json):fail('NOT_FOUND');}
  find(proposer,requestId){const r=this.db.prepare('SELECT proposal_json FROM calendar_proposals WHERE proposer=? AND request_id=?').get(proposer,requestId);return r?JSON.parse(r.proposal_json):null;}
  add(p){
    const x=this.db.prepare('INSERT OR IGNORE INTO calendar_proposals VALUES(?,?,?,?,?,?)').run(p.id,p.proposer,p.requestId,p.targetKey,p.status,JSON.stringify(p));return x.changes===1?p:this.find(p.proposer,p.requestId);
  }
  change(id,expected,fn){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const p=this.get(id);
      if(p.status!==expected)fail('INVALID_STATE');
      const n=fn(p);
      const r=this.db.prepare('UPDATE calendar_proposals SET status=?,proposal_json=? WHERE id=? AND status=?').run(n.status,JSON.stringify(n),id,expected);
      if(r.changes!==1)fail('CLAIM_CHANGED');
      this.db.exec('COMMIT');return n;
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  claim(id,executor){return this.change(id,'approved',p=>({...p,status:'dispatching',executor,dispatchedAt:new Date().toISOString()}));}
  finish(id,status,details={}){return this.change(id,'dispatching',p=>({...p,status,outcome:details,finishedAt:new Date().toISOString()}));}
  close(){this.db.close();}
}
function verifyReplay(p,location,targetKey){if(p.after.location!==location||p.targetKey!==targetKey)fail('IDEMPOTENCY_CONFLICT');return p;}
function matchingReceipt(p,event){return event.marker===p.operationId&&event.location===p.after.location&&event.etag!==p.baseEtag;}
export class CalendarWorkflow{
  constructor(journal,client){this.journal=journal;this.client=client;}
  bound(p){if(p.targetKey!==this.client.targetKey)fail('TARGET_MISMATCH');return p;}
  async propose(actor,cmd){
    role(actor,'proposer');if(!cmd||Object.keys(cmd).length!==2||!Object.hasOwn(cmd,'requestId')||!Object.hasOwn(cmd,'location')||!id(cmd.requestId))fail('INVALID_COMMAND');
    if(!validLocation(cmd.location))fail('INVALID_LOCATION');
    const old=this.journal.find(actor.id,cmd.requestId);if(old)return verifyReplay(old,cmd.location,this.client.targetKey);
    const event=await this.client.read();
    if(event.location===cmd.location)fail('NO_CHANGE');
    const p={id:randomUUID(),operationId:randomUUID(),requestId:cmd.requestId,proposer:actor.id,targetKey:this.client.targetKey,baseEtag:event.etag,before:{location:event.location},after:{location:cmd.location},status:'pending',createdAt:new Date().toISOString()};
    return verifyReplay(this.journal.add(p),cmd.location,this.client.targetKey);
  }
  approve(actor,proposalId){
    role(actor,'reviewer');return this.journal.change(proposalId,'pending',p=>{this.bound(p);if(p.proposer===actor.id)fail('SELF_APPROVAL');return {...p,status:'approved',reviewer:actor.id,reviewedAt:new Date().toISOString()};});
  }
  async reconcile(p){
    try{
      const event=await this.client.read();
      if(matchingReceipt(p,event))return this.journal.finish(p.id,'applied_reconciled',{etag:event.etag,operationId:p.operationId,location:event.location});
    }catch{/* Unavailable or unsafe read-back cannot establish that this request succeeded. */}
    return this.journal.finish(p.id,'manual_review',{reason:'READBACK_NOT_CONFIRMED'});
  }
  async execute(actor,proposalId){
    role(actor,'executor');let p=this.bound(this.journal.get(proposalId));
    if(['dispatching','applied','applied_reconciled','stale','manual_review'].includes(p.status))return p;
    if(p.status!=='approved')fail('NOT_APPROVED');
    // Claim is durable and exclusive before touching network. No automatic re-dispatch after a crash.
    try{p=this.journal.claim(p.id,actor.id);}catch(e){if(e.message==='INVALID_STATE')return this.journal.get(p.id);throw e;}
    try{await this.client.read();}catch{return this.journal.finish(p.id,'manual_review',{reason:'PRECHECK_UNSAFE_OR_UNAVAILABLE'});}
    // A fresh precheck is for event eligibility only. Never adopt a new ETag without review.
    let response;
    try{response=await this.client.patch(p);}catch{return this.reconcile(p);}
    if(response.kind==='stale')return this.journal.finish(p.id,'stale',{reason:'IF_MATCH_412'});
    if(response.kind==='success'&&matchingReceipt(p,response.event))return this.journal.finish(p.id,'applied',{etag:response.event.etag,operationId:p.operationId,location:response.event.location});
    return this.reconcile(p);
  }
  async recover(actor,proposalId,{workerStopped=false}={}){
    role(actor,'executor');const p=this.bound(this.journal.get(proposalId));
    if(p.status!=='dispatching')return p;
    if(workerStopped!==true)fail('STOPPED_WORKER_REQUIRED');
    // Operationally require original worker stopped/terminated. This is not a lease or distributed lock.
    return this.reconcile(p);
  }
}
