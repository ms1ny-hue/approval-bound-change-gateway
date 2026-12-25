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
