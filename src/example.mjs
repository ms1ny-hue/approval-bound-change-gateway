import {GatewayStore} from './store.mjs';
import {ReceiptConsumer} from './consumer.mjs';
import {actors} from './server.mjs';
const [app,reviewer,executor,editor]=actors;
const db=new GatewayStore(), downstream=new ReceiptConsumer();
const run=(actor,command)=>{const result=db.execute(actor,command);console.log(JSON.stringify({command:command.type,status:result.status,replayed:result.replayed??false,record:result.record?.id??result.proposal?.recordId}));return result;};
try{
  const proposal=run(app,{type:'propose',recordId:'EDU-104',changes:{room:'Studio B'},requestId:'demo-1'}).proposal;
  run(reviewer,{type:'approve',proposalId:proposal.id});
  const receipt=run(executor,{type:'apply',proposalId:proposal.id}).receipt;
  run(executor,{type:'apply',proposalId:proposal.id});
  console.log('Independent scheduling projection:',downstream.ingest(receipt));
  console.log('Duplicate receipt:',downstream.ingest(receipt));
  const second=run(app,{type:'propose',recordId:'LOG-208',changes:{dock:'Dock 4'},requestId:'demo-2'}).proposal;
  run(reviewer,{type:'approve',proposalId:second.id});
  run(editor,{type:'edit',recordId:'LOG-208',changes:{priority:'Urgent'}});
  run(executor,{type:'apply',proposalId:second.id});
  console.log('Outbox count:',db.receipts().length);
}finally{db.close();downstream.close();}
