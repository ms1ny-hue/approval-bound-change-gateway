import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import { GatewayStore } from './store.mjs';
import { GatewayError } from './core.mjs';
import {pathToFileURL} from 'node:url';

export const actors=['proposer','reviewer','executor','editor'].map(role=>({id:'local-'+role,role}));
export function createGatewayServer(store, credentials){
  const send=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));};
  return createServer(async(req,res)=>{
    try{
      const auth=/^Bearer ([A-Za-z0-9]+)$/.exec(req.headers.authorization??'');
      const actor=auth?credentials.get(auth[1]):undefined;
      if(!actor)return send(res,401,{error:'UNAUTHENTICATED',message:'Supply the appropriate local demo bearer token'});
      if(req.method==='GET'&&req.url==='/state')return send(res,200,store.state());
      if(req.method==='GET'&&req.url==='/receipts')return send(res,200,{events:store.receipts()});
      if(req.method!=='POST'||req.url!=='/commands')return send(res,404,{error:'NOT_FOUND'});
      if(req.headers['content-type']?.split(';')[0]!=='application/json')return send(res,415,{error:'CONTENT_TYPE'});
      let pieces=[],size=0;
      for await(const chunk of req){size+=chunk.length;if(size>16384)return send(res,413,{error:'BODY_TOO_LARGE'});pieces.push(chunk);}
      let command;
      try{command=JSON.parse(Buffer.concat(pieces).toString('utf8'));}catch{return send(res,400,{error:'INVALID_JSON'});}
      const result=store.execute(actor,command);
      return send(res,result.status==='stale'?409:200,result);
    }catch(e){
      if(e instanceof GatewayError){
        const status=['FORBIDDEN','SELF_APPROVAL'].includes(e.code)?403:e.code==='NOT_FOUND'?404:['NOT_APPROVED','NOT_PENDING','IDEMPOTENCY_CONFLICT'].includes(e.code)?409:400;
        return send(res,status,{error:e.code,message:e.message});
      }
      console.error('Local gateway error:',e.code??e.name);return send(res,500,{error:'INTERNAL'});
    }
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const store=new GatewayStore(process.env.DEMO_DB||'gateway-local.sqlite');
  const credentials=new Map(actors.map(actor=>[randomBytes(24).toString('hex'),actor]));
  const server=createGatewayServer(store,credentials);
  const port=Number(process.env.PORT||8789);
  server.listen(port,'127.0.0.1',()=>{
    console.log('Synthetic localhost-only API: http://127.0.0.1:'+port);
    console.log('Ephemeral demo bearer tokens; never use these in production:');
    for(const [token,actor] of credentials)console.log(actor.role.toUpperCase()+'='+token);
  });
  process.once('SIGINT',()=>server.close(()=>{store.close();process.exit(0)}));
}
