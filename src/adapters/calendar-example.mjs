import {openFixture} from './calendar-fixture.mjs';
import {createFixtureClient, CalendarJournal, CalendarWorkflow} from './calendar.mjs';
const app={id:'synthetic-app',role:'proposer'}, reviewer={id:'synthetic-reviewer',role:'reviewer'}, worker={id:'synthetic-worker',role:'executor'};
for(const [name,configure] of [
 ['Normal approval',()=>{}],
 ['Intervening edit',fixture=>fixture.changeOnPatch({location:'Studio C'})],
 ['Lost successful response',fixture=>fixture.dropResponseAfterCommit()],
 ['Coincidental matching value',fixture=>fixture.dropBeforeCommit({location:'Studio B'})]
]){
 const fixture=await openFixture();const journal=new CalendarJournal();
 try{
   const flow=new CalendarWorkflow(journal,createFixtureClient(fixture.origin));
   const p=await flow.propose(app,{requestId:'workshop-change',location:'Studio B'});flow.approve(reviewer,p.id);
   configure(fixture);const outcome=await flow.execute(worker,p.id);const replay=await flow.execute(worker,p.id);
   console.log(JSON.stringify({case:name,status:outcome.status,replay:replay.status,location:fixture.event().location,patchAttempts:fixture.metrics().patchCalls,providerWrites:fixture.metrics().writes}));
 }finally{journal.close();await fixture.close();}
}
