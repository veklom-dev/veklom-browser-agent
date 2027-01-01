import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync,createHash,sign } from 'node:crypto';
import { mkdtempSync,rmSync } from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EvidenceLifecycleGate,verificationBytes,retirementBytes } from '../src/evidence-lifecycle-gate.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const pair=()=>{const p=generateKeyPairSync('ed25519');return {priv:p.privateKey,pub:p.publicKey.export({type:'spki',format:'pem'})}};
function fixture(fn){
 const dir=mkdtempSync(join(tmpdir(),'vepf-gate-v2-'));const dbPath=join(dir,'claims.db');const a=pair(),b=pair(),monitor=pair();
 let current=2;const sourceHash=hash('source fixture'),suiteHash=hash('suite fixture'),evidenceBytes=Buffer.from('exact synthetic test evidence');
 const cfg={enabled:true,dbPath,verifierKeys:{A:a.pub,B:b.pub},monitorKey:monitor.pub,getCurrentEpoch:()=>current,sourceHash,suiteHash};
 const evidenceHash=hash(evidenceBytes);
 const signed=(id,key,changes={})=>{const r={verifierId:id,runId:'run-'+id,claimId:'C1',receiptId:'R1',evidenceHash,sourceHash,suiteHash,fixtureHash:hash('fixture '+id),epoch:2,pass:true,score:.9,regressionSafety:.9,falsePositiveRate:0,...changes};return {...r,signature:sign(null,verificationBytes(r),key.priv).toString('base64')}};
 const req={claimId:'C1',receiptId:'R1',evidenceHash,evidenceBytes,authorityEpoch:2,verifiedRuns:[signed('A',a),signed('B',b)]};
 const feedback=()=>{const r={claimId:'C1',evidenceHash,reason:'synthetic integrity failure',epoch:current};return {...r,signature:sign(null,retirementBytes(r),monitor.priv).toString('base64')}};
 let gate=new EvidenceLifecycleGate(cfg);try{fn({gate,req,cfg,signed,a,b,monitor,feedback,setEpoch:e=>current=e,reopen:()=>{gate.close();gate=new EvidenceLifecycleGate(cfg);return gate}})}finally{gate.close();rmSync(dir,{recursive:true,force:true})}
}
test('disabled default denies; enabled without trust config fails closed',()=>{
 const g=new EvidenceLifecycleGate({enabled:false});assert.throws(()=>g.promote(),/LIFECYCLE_GATE_DISABLED/);
 assert.throws(()=>new EvidenceLifecycleGate({enabled:true}),/LIFECYCLE_GATE_CONFIG_REQUIRED/);
});
test('unsigned duplicated packet cannot constitute two independent verifications',()=>fixture(({gate,req})=>{
 const r={...req.verifiedRuns[0]};delete r.signature;
 assert.equal(gate.promote({...req,verifiedRuns:[r,r]}).code,'INVALID_VERIFIER_SIGNATURE');
 assert.equal(gate.promote({...req,verifiedRuns:[req.verifiedRuns[0],req.verifiedRuns[0]]}).code,'NONINDEPENDENT_RUN_IDENTITIES');
}));
test('actual evidence bytes and signed claim/receipt/source/suite binding required',()=>fixture(({gate,req,signed,a})=>{
 assert.equal(gate.promote({...req,evidenceBytes:Buffer.from('different')}).code,'MISSING_OR_INVALID_EVIDENCE');
 for(const k of ['claimId','receiptId','sourceHash','suiteHash','evidenceHash']){
  assert.equal(gate.promote({...req,verifiedRuns:[signed('A',a,{[k]:'different'}),req.verifiedRuns[1]]}).code,'CLAIM_BINDING_MISMATCH');
 }
 const bad={...req.verifiedRuns[0],score:.99};assert.equal(gate.promote({...req,verifiedRuns:[bad,req.verifiedRuns[1]]}).code,'INVALID_VERIFIER_SIGNATURE');
}));
test('finite thresholds, independent fixtures and explicit trusted epoch enforced',()=>fixture(({gate,req,signed,a,b,setEpoch})=>{
 for(const changes of [{score:NaN},{score:.59},{regressionSafety:.84},{falsePositiveRate:.051}]){
  assert.equal(gate.promote({...req,verifiedRuns:[signed('A',a,changes),req.verifiedRuns[1]]}).code,'INVALID_RUN_METRICS');
 }
 assert.equal(gate.promote({...req,verifiedRuns:[req.verifiedRuns[0],signed('B',b,{fixtureHash:req.verifiedRuns[0].fixtureHash})]}).code,'NONINDEPENDENT_RUN_IDENTITIES');
 assert.equal(gate.promote({...req,authorityEpoch:undefined}).ok,false);
 setEpoch(3);assert.equal(gate.promote(req).code,'STALE_OR_UNAVAILABLE_EPOCH');
}));
test('valid signatures promote, but never authorize execution; eligibility survives restart',()=>fixture(({gate,req,reopen,setEpoch})=>{
 assert.equal(gate.promote(req).authorized,false);assert.equal(gate.eligibility('C1').eligible,true);
 assert.equal(gate.canExecute('C1').code,'CAPPO_AUTHORITY_REQUIRED');assert.equal(gate.canExecute('C1').ok,false);
 const g=reopen();assert.equal(g.eligibility('C1').eligible,true);setEpoch(3);assert.equal(g.eligibility('C1').eligible,false);
}));
test('retirement requires signed bound feedback, persists on reopening, cannot re-promote',()=>fixture(({gate,req,feedback,reopen})=>{
 assert.equal(gate.promote(req).ok,true);
 const f=feedback();assert.equal(gate.retire({...f,signature:'wrong'}).ok,false);
 assert.equal(gate.retire(f).code,'RETIRED');
 const g=reopen();assert.equal(g.eligibility('C1').code,'CLAIM_RETIRED');assert.equal(g.promote(req).code,'CLAIM_RETIRED');
}));

test('stored evidence tampering denies eligibility on reread',()=>fixture(({gate,req,cfg})=>{
 assert.equal(gate.promote(req).ok,true);
 const db=new DatabaseSync(cfg.dbPath);
 db.prepare('UPDATE vepf_claims SET evidence=? WHERE claim_id=?').run(Buffer.from('changed'),req.claimId);
 db.close();assert.equal(gate.eligibility(req.claimId).code,'DURABLE_EVIDENCE_INVALID');
}));
