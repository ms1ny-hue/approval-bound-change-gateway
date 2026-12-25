import {createServer} from 'node:http';
import {FIXTURE_CALENDAR,FIXTURE_EVENT,SUMMARY} from './calendar.mjs';
export {FIXTURE_CALENDAR,FIXTURE_EVENT};
// Local Calendar-shaped provider with real HTTP behavior, no external calls.
export async function openFixture(){
  let version=1;
  let event={id:FIXTURE_EVENT,etag:'"v1"',status:'confirmed',eventType:'default',summary:SUMMARY,location:'Studio A',extendedProperties:{private:{afhq_fixture:'yes',keep:'preserved'}}};
  let nextEdit=null,afterDrop=null,dropAfter=false,beforeDrop=null,dropBefore=false,getFailure=false;
  let stats={getCalls:0,patchCalls:0,writes:0,lastIfMatch:null,lastBody:null};
  const edit=changes=>{event={...event,...changes,etag:'"v'+(++version)+'"'}};
  const send=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
  const server=createServer(async(req,res)=>{
    const u=new URL(req.url,'http://127.0.0.1');
    if(u.pathname!=='/calendar/v3/calendars/'+FIXTURE_CALENDAR+'/events/'+FIXTURE_EVENT)return send(res,404,{error:'not found'});
    if(req.method==='GET'){stats.getCalls++;if(getFailure&&stats.patchCalls>0)return send(res,503,{error:'unavailable'});return send(res,200,event);}
    if(req.method!=='PATCH')return send(res,405,{error:'method'});
    stats.patchCalls++;stats.lastIfMatch=req.headers['if-match'];
    const chunks=[];for await(const c of req)chunks.push(c);let body;
    try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return send(res,400,{error:'invalid json'});}
    stats.lastBody=body;
    if(nextEdit){edit(nextEdit);nextEdit=null;}
    if(req.headers['if-match']!==event.etag)return send(res,412,{error:{code:412,message:'Precondition failed'}});
    if(u.searchParams.get('sendUpdates')!=='none'||!body.location||!body.extendedProperties?.private?.afhq_apply_id)return send(res,400,{error:'invalid payload'});
    if(dropBefore){dropBefore=false;if(beforeDrop)edit(beforeDrop);req.socket.destroy();return;}
    edit({location:body.location,extendedProperties:{...event.extendedProperties,private:{...event.extendedProperties.private,...body.extendedProperties.private}}});stats.writes++;
    if(dropAfter){dropAfter=false;if(afterDrop)edit(afterDrop);req.socket.destroy();return;}
    return send(res,200,event);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {
    origin:'http://127.0.0.1:'+server.address().port,
    event:()=>structuredClone(event),metrics:()=>structuredClone(stats),
    externalEdit:edit,changeOnPatch:changes=>{nextEdit=changes;},
    dropResponseAfterCommit:(changes=null)=>{dropAfter=true;afterDrop=changes;},
    dropBeforeCommit:(changes=null)=>{dropBefore=true;beforeDrop=changes;},
    failGetAfterPatch:()=>{getFailure=true;},
    close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))
  };
}
