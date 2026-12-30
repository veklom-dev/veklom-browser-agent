import fs from 'node:fs';
import {createPublicKey} from 'node:crypto';
import {PersistentAuthorityStore,verifyReceiptLedgerText,GENESIS_HASH} from '../../receipt-v2/src/receipt-v2.mjs';

export class BridgeStore extends PersistentAuthorityStore {
  // Check a consistent snapshot after receipt-v2 acquires its process lock.
  _withExclusiveLock(fn,timeout,reload=true) {
    return super._withExclusiveLock(()=>{
      if(reload) {
        const cp=this.getCheckpoint(), st=this.state;
        const ledger=fs.existsSync(this.ledgerPath)?fs.readFileSync(this.ledgerPath,'utf8'):'';
        if(cp.keyId!==this.keyId || cp.seq!==st.seq || cp.chainHead!==st.prevHash ||
           (st.seq===0 ? ledger!=='' || st.prevHash!==GENESIS_HASH :
            !verifyReceiptLedgerText(ledger,this.publicKeyPem,cp).ok)) throw Error('EVIDENCE_MISMATCH');
        const seen=new Set(st.usedNonces), committed=new Set(st.committedExecutionIds);
        for(const line of ledger.split('\n').filter(Boolean)){
          const rec=JSON.parse(line);
          if(rec.authorizationDecision==='ALLOW' && (!seen.has(rec.permitNonce)||!committed.has(rec.executionId)))
            throw Error('REPLAY_STATE_MISMATCH');
        }
        for(const intent of Object.values(st.pendingIntents))
          if(!seen.has(intent.permitNonce)) throw Error('INTENT_STATE_MISMATCH');
      }
      return fn();
    },timeout,reload);
  }
}

import {digestObject} from '../../receipt-v2/src/receipt-v2.mjs';

export function leaseFromMount(m) {
  if (m?.decision !== 'allow') throw Error('MOUNT_DENIED');
  const {token_id,nonce,execution_id}=m.token;
  const ref={mount_id:m.mount.id,token_id,nonce,execution_id};
  if (!valid(ref)) throw Error('INVALID_MOUNT');
  return ref;
}
function valid(ref) {
  return ref && Object.keys(ref).length===4 &&
    ['mount_id','token_id','nonce','execution_id'].every(k=>typeof ref[k]==='string' && ref[k].trim());
}

// Only the configured, authenticated CAPPO transport may perform an effect.
// resolve() returns the trusted full request bound to this workspace and mount.
export class CappoBridge {
  constructor({stateDir,initialize=false,publicKeyPem,privateKeyPem,workspace,resolve,transport}) {
    const pub=k=>createPublicKey(k).export({format:'der',type:'spki'});
    if (!workspace || typeof resolve!=='function'||typeof transport!=='function'||
        createPublicKey(publicKeyPem).asymmetricKeyType!=='ed25519'||!pub(privateKeyPem).equals(pub(publicKeyPem)))
      throw Error('CAPPO_CONFIGURATION_REQUIRED');
    this.workspace=workspace;
    this.resolve=resolve;
    this.transport=transport;
    this.store=new BridgeStore({stateDir,initialize,publicKeyPem,privateKeyPem,allowedDomains:['cappo']});
    this.store._withExclusiveLock(()=>{});
  }
  async execute(body) {
    const ref=body?.capability_lease;
    if (!valid(ref) || Object.keys(body).length!==1) return {status:400,verdict:'INVALID_LEASE_REF'};
    const request=structuredClone(await this.resolve(ref.mount_id,this.workspace));
    if (!request || request.workspace_id!==this.workspace || !request.action ||
        !valid(request.capability_lease) || digestObject(request.capability_lease)!==digestObject(ref))
      return {status:403,verdict:'LEASE_BINDING_MISMATCH'};
    const id=ref.execution_id;
    const input={executionId:id,domain:'cappo',capabilityId:request.action,
      permitNonce:digestObject({nonce:ref.nonce}),expectedEpoch:this.store.state.worldStateEpoch,
      actionPayload:request,stateSnapshot:{workspace:this.workspace,mount:ref.mount_id}};
    const seal=(status,verdict,decision,result)=>({
      status,verdict,receipt:this.store.commitAndSeal({...input,httpStatus:status,ruleId:verdict,
        decision,executionResult:result})
    });
    const admission=this.store.authorizeAndPersistIntent(input);
    if(!admission.allowed){
      const replay=['DENY_REPLAY','DENY_NONCE_REPLAY'].includes(admission.decision);
      return seal(replay?409:admission.httpStatus,admission.decision,admission.decision,{status:'NOT_DISPATCHED'});
    }
    let result;
    try {
      const res=await this.transport('exec',request);
      const reply=res.body, lease=reply?.capability_lease;
      if(res.status!==200 || reply.execution_id!==id || lease?.mount_id!==ref.mount_id ||
          lease.execution_id!==id || lease.decision!=='allow'||lease.nonce_consumed!==true||
          typeof lease.receipt_id!=='string'||!lease.receipt_id) throw Error('UNCONFIRMED');
      const ev=await this.transport('evidence',id), me=await this.transport('measurements',id);
      const e=ev.body,m=me.body,a=e?.authorization,c=m?.consequence;
      if(ev.status!==200||me.status!==200||e.execution_id!==id||m.execution_id!==id||
          e.proof_state!=='verified'||m.proof_state!=='verified'||!reply.run_id||
          e.run_id!==reply.run_id||m.run_id!==reply.run_id||a?.receipt_id!==lease.receipt_id||
          a.mount_id!==ref.mount_id||a.action!==request.action||a.decision!=='allow'||
          m.authorization_count!==1||c?.operation_count!==1||c.successful_count!==1||
          c.failed_count!==0||c.outcome_unknown_count!==0||
          (request.action==='activation.marker.write' && m.target_observation?.receipt_id!==lease.receipt_id))
        throw Error('UNCONFIRMED');
      result={status:'EXECUTED',receiptId:lease.receipt_id,evidenceDigest:digestObject(e),
        measurementsDigest:digestObject(m)};
    } catch {
      this.store.markIntentUncertain(id,'CAPPO_UNCONFIRMED');
      return seal(503,'OUTCOME_UNKNOWN','DENY_UNCERTAIN',{status:'UNKNOWN'});
    }
    return seal(200,'SATISFIED','ALLOW',result);
  }
}
