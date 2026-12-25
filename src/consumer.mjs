import { DatabaseSync } from 'node:sqlite';
import { initialState } from './core.mjs';
// Separate synthetic downstream system. Consumes an event, never writes back to gateway.
export class ReceiptConsumer {
  constructor(path=':memory:'){
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS projection(record_id TEXT PRIMARY KEY,revision INTEGER NOT NULL,fields TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS seen(source TEXT,event_id TEXT,event_json TEXT NOT NULL,PRIMARY KEY(source,event_id));
    `);
    const insert=this.db.prepare('INSERT OR IGNORE INTO projection(record_id,revision,fields) VALUES(?,?,?)');
    for(const r of initialState().records)insert.run(r.id,r.version,JSON.stringify(r.fields));
  }
  record(id){const r=this.db.prepare('SELECT revision, fields FROM projection WHERE record_id=?').get(id);return r?{revision:r.revision,fields:JSON.parse(r.fields)}:null;}
  ingest(e){
    if(e?.specversion!=='1.0'||e.source!=='/approval-bound-change-gateway'||e.type!=='com.example.record.changed.v1'||typeof e.id!=='string'||e.subject!==e.data?.recordId||e.id!==e.data?.proposalId||!Number.isSafeInteger(e.data?.baseVersion)||e.data?.newVersion!==e.data?.baseVersion+1)throw Error('INVALID_EVENT');
    // For this fixture transport, event bytes from the same producer are stable.
    // Production should verify the sender and schema, and normalize/canonicalize the payload.
    const bytes=JSON.stringify(e);
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const old=this.db.prepare('SELECT event_json FROM seen WHERE source=? AND event_id=?').get(e.source,e.id);
      if(old){if(old.event_json!==bytes)throw Error('EVENT_ID_CONFLICT');this.db.exec('COMMIT');return {status:'duplicate'};}
      const r=this.record(e.subject);
      if(!r||r.revision!==e.data.baseVersion||JSON.stringify(r.fields)!==JSON.stringify(e.data.before))throw Error('REFRESH_REQUIRED');
      this.db.prepare('UPDATE projection SET revision=?,fields=? WHERE record_id=?').run(e.data.newVersion,JSON.stringify(e.data.after),e.subject);
      this.db.prepare('INSERT INTO seen(source,event_id,event_json) VALUES(?,?,?)').run(e.source,e.id,bytes);
      this.db.exec('COMMIT');
      return {status:'applied',record:this.record(e.subject)};
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  close(){this.db.close();}
}
