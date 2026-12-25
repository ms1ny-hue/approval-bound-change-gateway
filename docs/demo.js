// Portable, deterministic domain engine. No external network or filesystem.
const scenarios = [
  {id:'EDU-104',sector:'Education',title:'Move a course session',record:'Photography workshop',fields:{room:'Studio A',seats:18},rules:{room:['Studio A','Studio B','Studio C'],seats:[1,30]},suggested:{room:'Studio B'},intervene:{seats:20},why:'A room change must not overwrite a capacity adjustment made while a coordinator reviews it.'},
  {id:'LOG-208',sector:'Logistics',title:'Change a loading assignment',record:'Shipment North 208',fields:{dock:'Dock 2',priority:'Normal'},rules:{dock:['Dock 2','Dock 4','Dock 5'],priority:['Normal','Urgent']},suggested:{dock:'Dock 4'},intervene:{priority:'Urgent'},why:'The dispatch desk may update priority while the proposed dock change waits for review.'},
  {id:'MED-306',sector:'Clinic administration',title:'Route an administrative ticket',record:'Facilities ticket 306',fields:{desk:'Desk 1',queue:'Facilities'},rules:{desk:['Desk 1','Desk 2','Desk 3'],queue:['Facilities','Scheduling','Operations']},suggested:{desk:'Desk 2'},intervene:{queue:'Operations'},why:'A facilities handoff may be rerouted during review. No patient data or clinical decision is involved.'},
  {id:'LAW-501',sector:'Legal operations',title:'Reassign a document handoff',record:'Template review packet 501',fields:{owner:'Intake team',stage:'Draft'},rules:{owner:['Intake team','Review team','Archive team'],stage:['Draft','Ready']},suggested:{owner:'Review team'},intervene:{stage:'Ready'},why:'Protect a document handoff from an intervening status update. This is administrative, not legal advice.'}
];
function initialState(){return {records:scenarios.map(s=>({id:s.id,record:s.record,version:1,fields:structuredClone(s.fields)})),proposals:[],receipts:[],audit:[],nextId:1};}
class GatewayError extends Error {constructor(code,message){super(message);this.code=code;}}
function err(code,msg){throw new GatewayError(code,msg);}
const plain = v=>v!==null && typeof v==='object' && !Array.isArray(v) && Object.getPrototypeOf(v)===Object.prototype;
function exactKeys(obj,keys){if(!plain(obj))err('INVALID_COMMAND','Expected an object');for(const k of Object.keys(obj)){if(!keys.includes(k))err('UNEXPECTED_FIELD','Unexpected field: '+k);}for(const k of keys){if(!Object.hasOwn(obj,k))err('INVALID_COMMAND','Missing field: '+k);}}
function str(v){return typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v);}
function rec(s,id){return s.records.find(r=>r.id===id)??err('NOT_FOUND','Record not found');}
function prop(s,id){return s.proposals.find(p=>p.id===id)??err('NOT_FOUND','Proposal not found');}
function permitted(actor,role){if(!actor||!str(actor.id)||actor.role!==role)err('FORBIDDEN','Requires '+role+' role');}
function changesFor(r,changes){
  if(!plain(changes)||Object.keys(changes).length===0)err('INVALID_VALUE','Supply at least one field');
  const schema=scenarios.find(s=>s.id===r.id).rules;
  const sorted={};
  for(const k of Object.keys(changes).sort()){
    if(!Object.hasOwn(schema,k))err('FIELD_NOT_ALLOWED','Field not allowed: '+k);
    const v=changes[k], rule=schema[k];
    if(typeof rule[0]==='number'){
      if(!Number.isSafeInteger(v)||v<rule[0]||v>rule[1])err('INVALID_VALUE','Invalid '+k);
    }else if(!rule.includes(v))err('INVALID_VALUE','Invalid '+k);
    sorted[k]=v;
  }
  return sorted;
}
function requireChange(r,changes){if(Object.entries(changes).every(([k,v])=>r.fields[k]===v))err('NO_CHANGE','No field is changed');}
function log(s,actor,at,type,details){s.audit.push({seq:s.audit.length+1,at,actor:actor.id,role:actor.role,type,...details});}
function stale(s,p,r,actor,at){p.status='stale';p.actualVersion=r.version;log(s,actor,at,'stale',{proposalId:p.id,recordId:r.id,baseVersion:p.baseVersion,actualVersion:r.version});return{status:'stale',proposal:p};}
// Authorization comes from the host adapter, never from command JSON. Demo actors are synthetic.
function transition(input,actor,command,at){
  if(!plain(command)||typeof command.type!=='string')err('INVALID_COMMAND','Unknown command');
  const s=structuredClone(input);let result;
  switch(command.type){
    case 'propose':{
      permitted(actor,'proposer');exactKeys(command,['type','recordId','changes','requestId']);
      if(!str(command.requestId))err('INVALID_VALUE','Invalid request ID');
      const r=rec(s,command.recordId), changes=changesFor(r,command.changes);
      const prev=s.proposals.find(p=>p.requestId===command.requestId&&p.proposer===actor.id);
      if(prev){
        if(prev.recordId!==r.id||JSON.stringify(prev.changes)!==JSON.stringify(changes))err('IDEMPOTENCY_CONFLICT','Request ID was used for different content');
        result={status:prev.status,proposal:prev,replayed:true};break;
      }
      requireChange(r,changes);
      const p={id:'CHG-'+String(s.nextId++).padStart(4,'0'),requestId:command.requestId,recordId:r.id,proposer:actor.id,baseVersion:r.version,before:structuredClone(r.fields),after:{...r.fields,...changes},changes,status:'pending',createdAt:at};
      s.proposals.push(p);log(s,actor,at,'proposed',{proposalId:p.id,recordId:r.id,baseVersion:p.baseVersion});result={status:p.status,proposal:p};break;
    }
    case 'approve':
    case 'reject':{
      permitted(actor,'reviewer');exactKeys(command,['type','proposalId']);
      const p=prop(s,command.proposalId);
      if(actor.id===p.proposer)err('SELF_APPROVAL','Reviewer must differ from proposer');
      if(p.status!=='pending')err('NOT_PENDING','Only pending proposals can be reviewed');
      const r=rec(s,p.recordId);
      if(command.type==='approve'&&r.version!==p.baseVersion){result=stale(s,p,r,actor,at);break;}
      p.status=command.type==='approve'?'approved':'rejected';p.reviewer=actor.id;p.reviewedAt=at;
      log(s,actor,at,p.status,{proposalId:p.id,recordId:p.recordId});result={status:p.status,proposal:p};break;
    }
    case 'apply':{
      permitted(actor,'executor');exactKeys(command,['type','proposalId']);
      const p=prop(s,command.proposalId);
      if(p.status==='applied'){result={status:p.status,proposal:p,receipt:s.receipts.find(e=>e.id===p.id),replayed:true};break;}
      if(p.status!=='approved')err('NOT_APPROVED','Cannot apply without approval');
      const r=rec(s,p.recordId);
      if(r.version!==p.baseVersion){result=stale(s,p,r,actor,at);break;}
      // Only stored fields are applied. The command contains no replacement payload.
      r.fields=structuredClone(p.after);r.version++;
      p.status='applied';p.appliedAt=at;
      const receipt={specversion:'1.0',id:p.id,source:'/approval-bound-change-gateway',type:'com.example.record.changed.v1',subject:r.id,time:at,datacontenttype:'application/json',data:{recordId:r.id,proposalId:p.id,baseVersion:p.baseVersion,newVersion:r.version,before:p.before,after:p.after,proposer:p.proposer,reviewer:p.reviewer,executor:actor.id}};
      s.receipts.push(receipt);log(s,actor,at,'applied',{proposalId:p.id,recordId:r.id,receiptId:receipt.id,newVersion:r.version});
      result={status:p.status,proposal:p,receipt};break;
    }
    case 'edit':{
      permitted(actor,'editor');exactKeys(command,['type','recordId','changes']);
      const r=rec(s,command.recordId),changes=changesFor(r,command.changes);requireChange(r,changes);
      r.fields={...r.fields,...changes};r.version++;log(s,actor,at,'manual_edit',{recordId:r.id,newVersion:r.version});
      result={status:'edited',record:r};break;
    }
    default:err('INVALID_COMMAND','Unknown command');
  }
  return {state:s,result};
}

(()=>{
  const $=id=>document.getElementById(id);
  const actor={proposer:{id:'app-01',role:'proposer'},reviewer:{id:'reviewer-01',role:'reviewer'},executor:{id:'worker-01',role:'executor'},editor:{id:'manual-01',role:'editor'}};
  let s=initialState(), current=scenarios[0], proposalId=null, count=1;
  function elem(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
  function notify(msg,warn=false){$('notice').textContent=msg;$('notice').classList.toggle('warn',warn);}
  function record(){return s.records.find(r=>r.id===current.id);}
  function proposal(){return s.proposals.find(p=>p.id===proposalId);}
  function run(role,command){
    try{
      const r=transition(s,actor[role],command,new Date().toISOString());s=r.state;
      if(r.result.proposal)proposalId=r.result.proposal.id;
      const status=r.result.status;
      const message=r.result.replayed?'Retry returned the original receipt. No additional record change.':({pending:'Proposal saved. The authoritative record is unchanged.',approved:'Exact values and revision approved. Execute the stored proposal when ready.',rejected:'Proposal rejected. The authoritative record is unchanged.',stale:'Revision changed since proposal. No approved write occurred. Submit a fresh change.',applied:'Change committed. Record revision advanced and exactly one receipt emitted.',edited:'Manual edit committed. Any proposal for the old revision is now stale.'}[status]);
      notify(message||status,status==='stale'||status==='rejected');
      render();return r.result;
    }catch(e){notify(e.message,true);return null;}
  }
  function setScenario(id){current=scenarios.find(x=>x.id===id);s=initialState();proposalId=null;count=1;render();notify('Start with the proposed values. No record changes until approval and application.');}
  function render(){
    const r=record(),p=proposal(),receipt=s.receipts.find(x=>x.id===proposalId);
    $('scenarioWhy').textContent=current.why;
    $('version').textContent=r.version;
    $('recordId').textContent=r.id;
    $('status').textContent=p?({pending:'Pending',approved:'Approved',rejected:'Rejected',stale:'Stale',applied:'Applied'})[p.status]:'Ready';
    $('proposalId').textContent=p?p.id+' · base v'+p.baseVersion:'No proposal yet';
    $('receipts').textContent=s.receipts.length;
    $('recordTitle').textContent=r.record;
    const rf=$('recordFields');rf.replaceChildren();
    const pf=$('proposalFields');pf.replaceChildren();
    for(const [k,v] of Object.entries(r.fields)){
      const row=elem('div',undefined,'field');row.append(elem('span',k),elem('strong',String(v)));rf.append(row);
      const entry=elem('label',undefined,'field');entry.append(elem('span',k));
      const rule=current.rules[k];let control;
      if(typeof rule[0]==='number'){control=elem('input');control.type='number';control.min=rule[0];control.max=rule[1];control.step='1';control.value=current.suggested[k]??v;}
      else{control=elem('select');for(const opt of rule){const option=elem('option',opt);option.value=opt;control.append(option)}control.value=current.suggested[k]??v;}
      control.name=k;control.setAttribute('aria-label','Proposed '+k);entry.append(control);pf.append(entry);
    }
    const active=p&&['pending','approved'].includes(p.status);
    $('propose').disabled=!!active;
    $('reviewNote').textContent=p?'Proposal '+p.id+' is bound to revision '+p.baseVersion+'. Current revision '+r.version+'.':'Submit a proposal to inspect before and after values.';
    $('diff').replaceChildren();
    if(p)for(const k of Object.keys(p.before)){
      const diff=elem('div',undefined,'diffrow'),changed=p.before[k]!==p.after[k];
      const a=elem('div',undefined,'diffcell'+(changed?' changed-old':'')),b=elem('div',undefined,'diffcell'+(changed?' changed-new':''));
      a.append(elem('small','Before · '+k),elem('strong',String(p.before[k])));
      b.append(elem('small','After · '+k),elem('strong',String(p.after[k])));
      diff.append(a,b);$('diff').append(diff);
    }
    $('approve').disabled=p?.status!=='pending';$('reject').disabled=p?.status!=='pending';$('apply').disabled=p?.status!=='approved';$('replay').disabled=p?.status!=='applied';
    $('editPreview').textContent=Object.entries(current.intervene).map(([k,v])=>k+': '+r.fields[k]+' → '+v).join(', ');
    $('intervene').disabled=Object.entries(current.intervene).every(([k,v])=>r.fields[k]===v);
    $('timeline').replaceChildren();
    if(!s.audit.length)$('timeline').append(elem('li','No actions yet.','empty'));
    for(const event of s.audit){const li=elem('li');li.append(elem('strong',event.type.replaceAll('_',' ')),elem('small',event.actor+' · '+(event.proposalId??event.recordId)+' · action '+event.seq));$('timeline').append(li);}
    $('receiptText').textContent=receipt?JSON.stringify(receipt,null,2):'No change receipt for this proposal.';
    $('download').disabled=!receipt;
  }
  for(const scenario of scenarios){const option=elem('option',scenario.sector);option.value=scenario.id;$('scenario').append(option);}
  $('scenario').addEventListener('change',e=>setScenario(e.target.value));
  $('proposalForm').addEventListener('submit',e=>{e.preventDefault();const r=record(),values={};for(const [k,v] of new FormData(e.target)){const value=typeof r.fields[k]==='number'?Number(v):v;if(value!==r.fields[k])values[k]=value;}run('proposer',{type:'propose',recordId:current.id,changes:values,requestId:'browser-'+count++})});
  $('approve').addEventListener('click',()=>run('reviewer',{type:'approve',proposalId}));
  $('reject').addEventListener('click',()=>run('reviewer',{type:'reject',proposalId}));
  $('apply').addEventListener('click',()=>run('executor',{type:'apply',proposalId}));
  $('replay').addEventListener('click',()=>run('executor',{type:'apply',proposalId}));
  $('intervene').addEventListener('click',()=>run('editor',{type:'edit',recordId:current.id,changes:current.intervene}));
  $('reset').addEventListener('click',()=>setScenario(current.id));
  $('download').addEventListener('click',()=>{const receipt=s.receipts.find(x=>x.id===proposalId);if(!receipt)return;const url=URL.createObjectURL(new Blob([JSON.stringify(receipt,null,2)],{type:'application/json'}));const a=elem('a');a.href=url;a.download=receipt.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)});
  setScenario(current.id);
})();
