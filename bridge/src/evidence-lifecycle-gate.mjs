import { DatabaseSync } from 'node:sqlite';
import { createHash, createPublicKey, verify } from 'node:crypto';
const HASH = /^[0-9a-f]{64}$/;
const hex = v => typeof v === 'string' && HASH.test(v);
const text = v => typeof v === 'string' && v.length > 0 && v.length <= 512;
const epoch = v => Number.isSafeInteger(v) && v > 0;
const score = v => Number.isFinite(v) && v >= 0 && v <= 1;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const deny = (code, status=400) => ({ok:false,status,code});
const publicKey = pem => {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('INVALID_TRUST_KEY');
  return key;
};
const keyId = key => hash(key.export({format:'der',type:'spki'}));
// Fixed, versioned tuple; exact bytes are signed. No implicit property ordering.
export const verificationBytes = r => Buffer.from(JSON.stringify([
  'VEPF_VERIFICATION_V2',r.verifierId,r.runId,r.claimId,r.receiptId,r.evidenceHash,
  r.sourceHash,r.suiteHash,r.fixtureHash,r.epoch,r.pass,r.score,r.regressionSafety,r.falsePositiveRate
]),'utf8');
export const retirementBytes = r => Buffer.from(JSON.stringify([
  'VEPF_RETIREMENT_V2',r.claimId,r.evidenceHash,r.reason,r.epoch
]),'utf8');
const authentic = (bytes, sig, key) => {
  try {
    if(typeof sig!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(sig))return false;
    return verify(null,bytes,key,Buffer.from(sig,'base64'));
  } catch { return false; }
};
/**
 * Local experimental evidence eligibility, not CAPPO authorization.
 * The coordinator owns the database, verifier key registry, monitor trust root
 * and trusted epoch provider. Do not expose constructor/config to workers.
 * A database writable by workers is NOT a privilege-isolated deployment.
 */
export class EvidenceLifecycleGate {
  #enabled; #db; #keys; #monitor; #getEpoch; #sourceHash; #suiteHash;
  constructor({enabled=process.env.VEKLOM_EXPERIMENTAL_LIFECYCLE==='1',dbPath,verifierKeys,monitorKey,getCurrentEpoch,sourceHash,suiteHash}={}) {
    this.#enabled=enabled===true;
    if(!this.#enabled)return;
    if(!text(dbPath)||dbPath===':memory:'||typeof getCurrentEpoch!=='function'||!hex(sourceHash)||!hex(suiteHash)||
       !verifierKeys||!monitorKey)throw new Error('LIFECYCLE_GATE_CONFIG_REQUIRED');
    this.#keys=new Map(Object.entries(verifierKeys).map(([id,pem])=>[id,publicKey(pem)]));
    if(this.#keys.size<2||new Set([...this.#keys.values()].map(keyId)).size!==this.#keys.size)throw new Error('DISTINCT_VERIFIER_KEYS_REQUIRED');
    this.#monitor=publicKey(monitorKey);
    if([...this.#keys.values()].some(k=>keyId(k)===keyId(this.#monitor)))throw new Error('DISTINCT_MONITOR_KEY_REQUIRED');
    this.#getEpoch=getCurrentEpoch;this.#sourceHash=sourceHash;this.#suiteHash=suiteHash;
    this.#db=new DatabaseSync(dbPath);
    this.#db.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS vepf_claims(claim_id TEXT PRIMARY KEY,receipt_id TEXT NOT NULL,evidence_hash TEXT NOT NULL,epoch INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('PROMOTED','RETIRED')),evidence BLOB NOT NULL,runs TEXT NOT NULL,retirement TEXT);
      CREATE TRIGGER IF NOT EXISTS vepf_no_unretire BEFORE UPDATE ON vepf_claims WHEN OLD.status='RETIRED'
        BEGIN SELECT RAISE(ABORT,'RETIRED_IMMUTABLE'); END;
      CREATE TRIGGER IF NOT EXISTS vepf_no_delete_retired BEFORE DELETE ON vepf_claims WHEN OLD.status='RETIRED'
        BEGIN SELECT RAISE(ABORT,'RETIRED_IMMUTABLE'); END;`);
  }
  #assertEnabled(){if(!this.#enabled)throw new Error('LIFECYCLE_GATE_DISABLED')}
  #txn(fn){this.#db.exec('BEGIN IMMEDIATE');try{const out=fn();this.#db.exec('COMMIT');return out}catch(e){try{this.#db.exec('ROLLBACK')}catch{}throw e}}
  #current(){let e;try{e=this.#getEpoch()}catch{return null}return epoch(e)?e:null}
  promote({claimId,receiptId,evidenceHash,evidenceBytes,verifiedRuns,authorityEpoch}={}){
    this.#assertEnabled();
    if(!text(claimId)||!text(receiptId)||!hex(evidenceHash)||!Buffer.isBuffer(evidenceBytes)||evidenceBytes.length===0||evidenceBytes.length>1048576||hash(evidenceBytes)!==evidenceHash)return deny('MISSING_OR_INVALID_EVIDENCE');
    if(!Array.isArray(verifiedRuns)||verifiedRuns.length!==2)return deny('INSUFFICIENT_VERIFIED_RUNS');
    const ids=new Set(),runs=new Set(),fixtures=new Set();
    for(const r of verifiedRuns){
      if(!r||r.claimId!==claimId||r.receiptId!==receiptId||r.evidenceHash!==evidenceHash||r.sourceHash!==this.#sourceHash||r.suiteHash!==this.#suiteHash||r.epoch!==authorityEpoch)return deny('CLAIM_BINDING_MISMATCH',409);
      if(!text(r.runId)||!text(r.verifierId)||!hex(r.fixtureHash)||!epoch(r.epoch)||r.pass!==true||
         !score(r.score)||r.score<.60||!score(r.regressionSafety)||r.regressionSafety<.85||
         !score(r.falsePositiveRate)||r.falsePositiveRate>.05)return deny('INVALID_RUN_METRICS');
      const k=this.#keys.get(r.verifierId);
      if(!k||!authentic(verificationBytes(r),r.signature,k))return deny('INVALID_VERIFIER_SIGNATURE',403);
      ids.add(r.verifierId);runs.add(r.runId);fixtures.add(r.fixtureHash);
    }
    if(ids.size!==2||runs.size!==2||fixtures.size!==2)return deny('NONINDEPENDENT_RUN_IDENTITIES');
    return this.#txn(()=>{
      const current=this.#current();
      if(!current||!epoch(authorityEpoch)||authorityEpoch!==current)return deny('STALE_OR_UNAVAILABLE_EPOCH',409);
      const row=this.#db.prepare('SELECT status,evidence_hash FROM vepf_claims WHERE claim_id=?').get(claimId);
      if(row?.status==='RETIRED')return deny('CLAIM_RETIRED',409);
      if(row)return deny('CLAIM_ALREADY_REGISTERED',409);
      this.#db.prepare("INSERT INTO vepf_claims VALUES(?,?,?,?,'PROMOTED',?,?,NULL)").run(claimId,receiptId,evidenceHash,current,evidenceBytes,JSON.stringify(verifiedRuns));
      return {ok:true,status:200,code:'PROMOTED',record:{claimId,receiptId,evidenceHash,epoch:current,status:'PROMOTED'},authorized:false};
    });
  }
  retire(feedback){
    this.#assertEnabled();
    if(!feedback||!text(feedback.claimId)||!hex(feedback.evidenceHash)||!text(feedback.reason)||!epoch(feedback.epoch)||
       !authentic(retirementBytes(feedback),feedback.signature,this.#monitor))return deny('INVALID_RETIREMENT_SIGNATURE',403);
    return this.#txn(()=>{
      const current=this.#current();
      if(!current||feedback.epoch!==current)return deny('STALE_OR_UNAVAILABLE_EPOCH',409);
      const row=this.#db.prepare('SELECT status,evidence_hash FROM vepf_claims WHERE claim_id=?').get(feedback.claimId);
      if(!row||row.evidence_hash!==feedback.evidenceHash)return deny('CLAIM_BINDING_MISMATCH',409);
      if(row.status==='RETIRED')return {ok:true,status:200,code:'RETIRED'};
      this.#db.prepare("UPDATE vepf_claims SET status='RETIRED',retirement=? WHERE claim_id=?").run(JSON.stringify(feedback),feedback.claimId);
      return {ok:true,status:200,code:'RETIRED'};
    });
  }
  eligibility(claimId){
    this.#assertEnabled();
    const row=this.#db.prepare('SELECT * FROM vepf_claims WHERE claim_id=?').get(claimId);
    if(row?.status==='RETIRED')return {...deny('CLAIM_RETIRED',403),eligible:false};
    if(!row)return {...deny('CLAIM_NOT_PROMOTED',403),eligible:false};
    const current=this.#current();
    if(!current||row.epoch!==current)return {...deny('STALE_OR_UNAVAILABLE_EPOCH',409),eligible:false};
    // Revalidate the durable evidence before reusing it; a promoted label alone is not proof.
    try {
      const raw=Buffer.from(row.evidence);
      const runs=JSON.parse(row.runs);
      if(hash(raw)!==row.evidence_hash||!Array.isArray(runs)||runs.length!==2)throw new Error('bad evidence');
      const keys=new Set(),runIds=new Set(),fixtures=new Set();
      for(const r of runs){
        const k=this.#keys.get(r.verifierId);
        if(!k||r.claimId!==claimId||r.receiptId!==row.receipt_id||r.evidenceHash!==row.evidence_hash||
          r.sourceHash!==this.#sourceHash||r.suiteHash!==this.#suiteHash||r.epoch!==current||
          !text(r.runId)||!hex(r.fixtureHash)||r.pass!==true||!score(r.score)||r.score<.60||
          !score(r.regressionSafety)||r.regressionSafety<.85||!score(r.falsePositiveRate)||r.falsePositiveRate>.05||
          !authentic(verificationBytes(r),r.signature,k))throw new Error('bad verified run');
        keys.add(r.verifierId);runIds.add(r.runId);fixtures.add(r.fixtureHash);
      }
      if(keys.size!==2||runIds.size!==2||fixtures.size!==2)throw new Error('nonindependent runs');
    }catch{return {...deny('DURABLE_EVIDENCE_INVALID',403),eligible:false}}
    return {ok:true,status:200,code:'ELIGIBLE_FOR_AUTHORIZATION',eligible:true,authorized:false};
  }
  // Preserve legacy call surface but never convert evidence into authority.
  canExecute(claimId){
    const r=this.eligibility(claimId);
    return r.eligible?{ok:false,status:403,code:'CAPPO_AUTHORITY_REQUIRED',eligible:true}:r;
  }
  close(){this.#db?.close()}
}
