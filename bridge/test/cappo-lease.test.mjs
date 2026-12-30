import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {makeEnv} from './helpers.mjs';
import {leaseFromMount} from '../src/receipt-bridge.mjs';
import {generateEd25519Keypair,verifyReceiptLedgerText} from '../../receipt-v2/src/receipt-v2.mjs';

const endpoint='/v1/n8n/execute';
const ref=leaseFromMount({decision:'allow',mount:{id:'mount'},token:{token_id:'test-token',nonce:'test-nonce',execution_id:'exec_test'}});
const body={capability_lease:ref};
async function fixture(t,change=()=>{}){
  const first=await makeEnv();
  t.after(()=>first.cleanup());
  const keys=generateEd25519Keypair(),stateDir=path.join(first.root,'receipts');
  const request={...body,action:'append',workspace_id:'ws'};
  const id=ref.execution_id,root={execution_id:id,run_id:'run'};
  const proof={...root,proof_state:'verified'};
  const responses={
    exec:{...root,capability_lease:{mount_id:'mount',execution_id:id,decision:'allow',receipt_id:'rcpt',nonce_consumed:true}},
    evidence:{...proof,authorization:{mount_id:'mount',action:'append',decision:'allow',receipt_id:'rcpt'}},
    measurements:{...proof,authorization_count:1,consequence:{operation_count:1,successful_count:1,failed_count:0,outcome_unknown_count:0}}
  };
  change(responses);
  const calls=[];
  const cappo={...keys,stateDir,workspace:'ws',initialize:true,resolve:()=>request,
    transport:async(op,data)=>{
      calls.push(op);
      assert.deepEqual(data,op==='exec'?request:id);
      return {status:200,body:responses[op]};
    }};
  async function open(){
    const env=await makeEnv({},{cappo});
    t.after(()=>env.cleanup());
    return (b=body)=>env.api('POST',endpoint,{body:b});
  }
  const post=await open();
  cappo.initialize=false;
  return {post,open,calls,keys,stateDir};
}
test('n8n requires CAPPO configuration and bearer',async t=>{
  const env=await makeEnv();t.after(()=>env.cleanup());
  assert.equal((await env.api('POST',endpoint,{body,role:null})).status,401);
  assert.equal((await env.api('POST',endpoint,{body})).status,503);
});
test('strict lease binding and single CAPPO dispatch across restart',async t=>{
  const f=await fixture(t);
  assert.equal((await f.post({claims:{token:'unsigned'}})).status,400);
  assert.equal((await f.post({capability_lease:{...ref,extra:true}})).status,400);
  for(const key of Object.keys(ref)){
    assert.equal((await f.post({capability_lease:{...ref,[key]:'other'}})).status,403);
  }
  assert.deepEqual(f.calls,[]);
  const other=await f.open();
  const both=await Promise.all([f.post(),other()]);
  assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);
  assert.equal((await (await f.open())()).status,409);
  assert.deepEqual(f.calls,['exec','evidence','measurements']);
  const read=n=>fs.readFileSync(path.join(f.stateDir,n),'utf8');
  const ledger=read('receipts.jsonl');
  assert.ok(!ledger.includes(ref.nonce)&&!ledger.includes(ref.token_id));
  const result=verifyReceiptLedgerText(ledger,f.keys.publicKeyPem,JSON.parse(read('checkpoint.json')));
  assert.ok(result.ok);assert.equal(result.count,3);
});
for(const [name,change] of Object.entries({
  identity:r=>r.exec.execution_id='different',
  nonce:r=>r.exec.capability_lease.nonce_consumed=false,
  correlation:r=>r.evidence.authorization.receipt_id='different',
  unresolved:r=>r.evidence.proof_state='verified_with_unresolved_refs',
  incomplete:r=>r.measurements.consequence.successful_count=0,
})){
  test('unconfirmed '+name+' is never retried',async t=>{
    const f=await fixture(t,change);
    assert.equal((await f.post()).status,503);
    assert.equal((await (await f.open())()).status,409);
    assert.equal(f.calls.filter(op=>op==='exec').length,1);
  });
}
