import { DatabaseSync } from 'node:sqlite';
import { initialState, transition } from './core.mjs';

export class GatewayStore {
  constructor(path=':memory:'){
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS gateway_snapshot(id INTEGER PRIMARY KEY CHECK(id=1), state_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS change_outbox(event_id TEXT PRIMARY KEY, event_json TEXT NOT NULL);
    `);
    this.db.prepare('INSERT OR IGNORE INTO gateway_snapshot(id,state_json) VALUES(1,?)').run(JSON.stringify(initialState()));
  }
  state(){return JSON.parse(this.db.prepare('SELECT state_json FROM gateway_snapshot WHERE id=1').get().state_json);}
  receipts(){return this.db.prepare('SELECT event_json FROM change_outbox ORDER BY rowid').all().map(r=>JSON.parse(r.event_json));}
  execute(actor,command,at=new Date().toISOString()){
    // Lock before reading the current revision; a concurrent writer cannot commit between
    // revision check and record change. Snapshot and outbox insertion commit together.
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const prior=this.state();
      const {state,result}=transition(prior,actor,command,at);
      if(!result.replayed){
        this.db.prepare('UPDATE gateway_snapshot SET state_json=? WHERE id=1').run(JSON.stringify(state));
        for(const event of state.receipts.slice(prior.receipts.length)){
          this.db.prepare('INSERT INTO change_outbox(event_id,event_json) VALUES(?,?)').run(event.id,JSON.stringify(event));
        }
      }
      this.db.exec('COMMIT');
      return result;
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  close(){this.db.close();}
}
