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

test('SQLite rollback after process exit and startup reconciliation with fixture proofs',async()=>{
  const {spawnSync}=await import('node:child_process');
  const dir=mkdtempSync(join(tmpdir(),'vb-crash-'));
  const key=generateKeyPairSync('ed25519').privateKey.export({format:'pem',type:'pkcs8'});
  const worker=`
    import {CappoRoute} from '${new URL('../src/cappo-route.mjs',import.meta.url)}';
    import {FileLockedN8nAdapter} from '${new URL('../src/n8n-file-locked-adapter.mjs',import.meta.url)}';
    import {readFileSync} from 'node:fs';
    import assert from 'node:assert/strict';
    const {dir,key,step}=JSON.parse(readFileSync(0,'utf8'));
    const ref={execution_id:'exec_1',mount_id:'m',token_id:'t',nonce:'n'};
    const request={capability_lease:ref,workspace_id:'w',action:'activation.marker.write'};
    const route=new CappoRoute(new FileLockedN8nAdapter(dir),{
      baseURL:'http://127.0.0.1:1/v1',workspace:'w',privateKey:key,
      resolve:()=>({request,epoch:1}),authorize:()=>({})
    });
    const auth={execution_id:'exec_1',mount_id:'m',receipt_id:'r',decision:'allow',action:request.action};
    const proof={execution_id:'exec_1',run_id:'run',proof_state:'verified'};
    const calls=[];
    route.request=async path=>{
      calls.push(path);
      if(path==='/exec'){
        assert.equal(step,'crash');
        return {...proof,capability_lease:{...auth,nonce_consumed:true}};
      }
      if(path.endsWith('/evidence'))return {...proof,authorization:auth};
      return {...proof,authorization_count:1,consequence:{
        operation_count:1,successful_count:1,failed_count:0,outcome_unknown_count:0,
        events:[{completion_proof_type:'durable_target_row',completion_proof_ref:'hash'}]
      },target_observation:{...auth,workspace_id:step==='mismatch'?'other':'w',consequence_count:1,content_hash:'hash'}};
    };
    if(step==='crash'){
      const exec=route.db.exec.bind(route.db);
      route.db.exec=sql=>{
        if(sql==='COMMIT'){
          assert.ok(route.receipt('exec_1'));
          process.exit(87);
        }
        return exec(sql);
      };
      await route.execute({capability_lease:ref});
      assert.fail('expected abrupt exit');
    }
    assert.equal(route.receipt('exec_1'),null);
    await route.recover();
    if(step==='mismatch')assert.equal(route.receipt('exec_1'),null);
    else {
      assert.equal(route.receipt('exec_1').payload.recovered,true);
      assert.equal((await route.execute({capability_lease:ref})).status,409);
    }
    assert.deepEqual(calls,['/executions/exec_1/evidence','/executions/exec_1/measurements']);
    route.db.close();
  `;
  try{
    for(const step of ['crash','mismatch','restart']){
      const result=spawnSync(process.execPath,['--input-type=module','-e',worker],{
        input:JSON.stringify({dir,key,step}),encoding:'utf8',timeout:30000
      });
      assert.equal(result.status,step==='crash'?87:0,result.stderr);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
