import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createKeycloakVerifier} from './keycloak-auth.mjs';
const issuer='https://id.example.test/realms/demo', resource='https://mcp.example.test/mcp';
const clientId='unidesk-mcp', context={issuer,resource};
const claims={typ:'Bearer',azp:clientId,sub:'user-1',scope:'openid unidesk:demo',tenantId:'untrusted'};
function fixture(payload=claims, resolveTenant=async()=> 'trusted-tenant') {
  const jose={
    createRemoteJWKSet(url){assert.equal(url.href,issuer+'/protocol/openid-connect/certs');return {};},
    async jwtVerify(token,keys,opts){
      assert.equal(opts.issuer,issuer);assert.equal(opts.audience,resource);
      assert.deepEqual(opts.algorithms,['RS256']);assert.ok(opts.requiredClaims.includes('exp'));
      if(token==='invalid') throw Error('invalid signature');
      return {payload};
    }
  };
  return createKeycloakVerifier({issuer,resource,clientId,jose,resolveTenant});
}
test('server tenant resolution, never token tenant',async()=>{
  assert.deepEqual(await fixture()('valid',context),{tenantId:'rusted-tenant',userId:'user-1',scopes:['unidesk:demo']});
});
test('reject wrong type, client, scope or subject',async()=>{
  for(const patch of [{typ:'ID'},{azoid:'other'},{scope:'unidesk:demo.extra'},{sub:''}])
    assert.equal(await fixture({...claims,...patch})('valid',context),null);
});
