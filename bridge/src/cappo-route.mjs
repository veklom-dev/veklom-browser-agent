import {DatabaseSync} from 'node:sqlite';
import {createHash,sign,verify,createPublicKey} from 'node:crypto';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const required=['execution_id','mount_id','nonce','token_id'];
const valid=x=>x && Object.keys(x).length===4 && required.every(k=>typeof x[k]==='string' && x[k].trim());
const fail=(status,verdict)=>({status,verdict});

// One workspace per bridge home. Only trusted host configuration supplies
// request bodies, authentication and signing keys. Never store lease secrets.
export class CappoRoute {
  constructor(adapter,{baseURL,workspace,resolve,authorize,privateKey}) {
    const url=new URL(baseURL);
    if((url.protocol!=='https:' && !(url.protocol==='http:' && url.hostname==='127.0.0.1')) ||
       url.username||url.password||url.search||url.hash||!workspace||
       typeof resolve!=='function'||typeof authorize!=='function'||
       createPublicKey(privateKey).asymmetricKeyType!=='ed25519') throw Error('CAPPO_CONFIGURATION');
    Object.assign(this,{adapter,workspace,resolve,authorize,privateKey,base: url.href.replace(/\/$/,'')});
    const db=this.db=new DatabaseSync(join(adapter.stateDir,'cappo.sqlite'));
    db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; PRAGMA journal_mode=DELETE;
      CREATE TABLE IF NOT EXISTS intents(
        id TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, nonce TEXT UNIQUE NOT NULL,
        mount TEXT NOT NULL, workspace TEXT NOT NULL, receipt TEXT);`);
  }
  async request(path,body) {
    const method=body?'POST':'GET';
    const raw=body?JSON.stringify(body):undefined;
    const headers=new Headers(await this.authorize({method,path,raw,workspace:this.workspace}));
    if(body)headers.set('content-type','application/json');
    if(!new Headers(headers).has('authorization'))throw Error('CAPPO_AUTH_REQUIRED');
    const r=await fetch(this.base+path,{method,body:raw,headers,redirect:'error',signal:AbortSignal.timeout(10000)});
    if(r.status!==200) throw Error('CAPPO_UNCONFIRMED');
    return r.json();
  }
  async reconcile(row,recovered=true,expectedId) {
    if(row.workspace!==this.workspace)throw Error('WORKSPACE_MISMATCH');
    const path='/executions/'+encodeURIComponent(row.id);
    const e=await this.request(path+'/evidence');
    const m=await this.request(path+'/measurements');
    const a=e.authorization,c=m.consequence,t=m.target_observation;
    if(e.execution_id!==row.id||m.execution_id!==row.id||!e.run_id||e.run_id!==m.run_id||
       e.proof_state!=='verified'||m.proof_state!=='verified'||a?.decision!=='allow'||
       a.action!=='activation.marker.write'||a.mount_id!==row.mount||!a.receipt_id||
       (expectedId && expectedId!==a.receipt_id)||m.authorization_count!==1||
       c?.operation_count!==1||c.successful_count!==1||c.failed_count!==0||c.outcome_unknown_count!==0||
       t?.execution_id!==row.id||t.workspace_id!==row.workspace||t.mount_id!==row.mount||
       t.receipt_id!==a.receipt_id||t.consequence_count!==1||!t.content_hash||
       !c.events?.some(x=>x.completion_proof_type==='durable_target_row'&&x.completion_proof_ref===t.content_hash))
      throw Error('PROOF_MISMATCH');
    const payload={executionId:row.id,workspace:row.workspace,mount:row.mount,receiptId:a.receipt_id,
      contentHash:t.content_hash,evidenceDigest:hash(e),measurementsDigest:hash(m),recovered};
    const signature=sign(null,Buffer.from(JSON.stringify(payload)),this.privateKey).toString('base64');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE intents SET receipt=? WHERE id=? AND receipt IS NULL')
        .run(JSON.stringify({payload,signature}),row.id);
      this.db.exec('COMMIT');
    } catch(err) {this.db.exec('ROLLBACK');throw err;}
    return this.receipt(row.id);
  }
  receipt(id) {
    const raw=this.db.prepare('SELECT receipt FROM intents WHERE id=? AND workspace=?').get(id,this.workspace)?.receipt;
    if(!raw)return null;
    const r=JSON.parse(raw);
    if(r.payload.executionId!==id||r.payload.workspace!==this.workspace||
      !verify(null,Buffer.from(JSON.stringify(r.payload)),createPublicKey(this.privateKey),Buffer.from(r.signature,'base64')))
      throw Error('BAD_RECEIPT');
    return r;
  }
  async recover() {
    // Reconcile only via reads. Absence or ambiguity never permits re-execution.
    const rows=this.db.prepare('SELECT * FROM intents WHERE receipt IS NULL AND workspace=?').all(this.workspace);
    for(const row of rows)try{await this.reconcile(row);}catch{ /* durable pending */ }
  }
  async execute(body) {
    const ref=body?.capability_lease;
    if(!valid(ref)||Object.keys(body).length!==1)return fail(400,'INVALID_LEASE_REFERENCE');
    const id=ref.execution_id;
    const prior=this.db.prepare('SELECT * FROM intents WHERE id=?').get(id);
    if(prior){
      if(prior.workspace!==this.workspace||prior.mount!==ref.mount_id||prior.token!==hash(ref.token_id)||prior.nonce!==hash(ref.nonce))
        return fail(403,'LEASE_MISMATCH');
      if(!prior.receipt)try{await this.reconcile(prior);}catch{return fail(409,'RECOVERY_UNCERTAIN');}
      return {...fail(409,'TOKEN_REPLAY'),receipt:this.receipt(id)};
    }
    const resolved=await this.resolve(ref.mount_id,this.workspace);
    const req=resolved?.request;
    if(!valid(req?.capability_lease)||!required.every(k=>req.capability_lease[k]===ref[k])||
       req.workspace_id!==this.workspace||req.action!=='activation.marker.write')return fail(403,'LEASE_MISMATCH');
    if(existsSync(this.adapter.lockPath)||!this.adapter.verifyChain())return fail(503,'LEGACY_STATE_BLOCKED');
    const st=this.adapter.readState();
    if(st.estopActive||resolved.epoch!==st.epoch)return fail(423,'LOCAL_POLICY_BLOCKED');
    if(st.consumedTokens.includes(ref.token_id)||st.consumedExecutionIds.includes(id))return fail(409,'LEGACY_REPLAY');
    const inserted=this.db.prepare('INSERT INTO intents(id,token,nonce,mount,workspace) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING')
      .run(id,hash(ref.token_id),hash(ref.nonce),ref.mount_id,this.workspace);
    if(!inserted.changes)return fail(409,'REPLAY_BLOCKED');
    try{
      const result=await this.request('/exec',req);
      const lease=result.capability_lease;
      if(result.execution_id!==id||lease?.execution_id!==id||lease.mount_id!==ref.mount_id||
         lease.decision!=='allow'||lease.nonce_consumed!==true||!lease.receipt_id)throw Error('UNCONFIRMED');
      const receipt=await this.reconcile({id,mount:ref.mount_id,workspace:this.workspace},false,lease.receipt_id);
      return {status:200,verdict:'SATISFIED',receipt};
    }catch{return fail(503,'RECOVERY_UNCERTAIN');}
  }
}
