import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateKeyPairSync} from 'node:crypto';
import {FileLockedN8nAdapter} from '../src/n8n-file-locked-adapter.mjs';
import {CappoRoute} from '../src/cappo-route.mjs';

test('CAPPO single dispatch, blocked local controls and unresolved restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'vb-ci-'));
  const adapter=new FileLockedN8nAdapter(dir);
  const ref={execution_id:'exec_1',mount_id:'m',token_id:'t',nonce:'n'};
  const body={capability_lease:ref};
  const request={...body,workspace_id:'w',action:'activation.marker.write'};
  const options={workspace:'w',privateKey:generateKeyPairSync('ed25519').privateKey,
    baseURL:'http://127.0.0.1:1/v1',authorize:()=>({}),resolve:()=>({request,epoch:1})};
  let route=new CappoRoute(adapter,options);
  const calls=[];
  const offline=async path=>{calls.push(path);throw Error('offline');};
  try{
    route.request=offline;
    assert.equal((await route.execute({claims:{}})).status,400);
    assert.equal((await route.execute({capability_lease:{...ref,nonce:'wrong'}})).status,403);
    adapter.setEstop(true);
    assert.equal((await route.execute(body)).status,423);
    adapter.setEstop(false);
    assert.deepEqual(calls,[]);
    const results=await Promise.all([route.execute(body),route.execute(body)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[409,503]);
    route.db.close();
    route=new CappoRoute(adapter,options);
    route.request=offline;
    await route.recover();
    assert.equal((await route.execute(body)).verdict,'RECOVERY_UNCERTAIN');
    assert.equal(calls.filter(p=>p==='/exec').length,1);
    assert.equal(route.receipt('exec_1'),null);
  }finally{route.db.close();rmSync(dir,{recursive:true,force:true});}
});
