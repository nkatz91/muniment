import test from 'node:test';
import assert from 'node:assert/strict';
import { createInstaller,validateRelease } from '../src/qtr-update.mjs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const version='0.3.5';
const meta={name:'quittary',version,dist:{tarball:'https://registry.npmjs.org/quittary/-/quittary-0.3.5.tgz',integrity:'sha512-'+createHash('sha512').update('ok').digest('base64'),attestations:{url:'https://registry.npmjs.org/-/npm/v1/attestations/quittary@0.3.5'}}};
test('only the offered stable release at the exact registry URL can install',()=>{
  assert.equal(validateRelease(meta,version,'0.3.4'),meta.dist);
  for(const bad of ['0.3.6','../0.3.5','0.3.5-beta']) assert.throws(()=>validateRelease(meta,bad));
  assert.throws(()=>validateRelease(meta,version,'0.3.6'));
  assert.throws(()=>validateRelease({...meta,dist:{...meta.dist,tarball:'https://example.org/other'}},version));
});
test('a mismatched download or withdrawn owner permission never reaches extraction',async()=>{
  const home=join(tmpdir(),'qtr-unused-home'),desktop=join(tmpdir(),'qtr-unused-desktop');
  for(const content of ['bad','ok']) {
    let called=false,auth=0;
    const install=createInstaller({home,desktop,get:async url=>Buffer.from(url.endsWith('/latest')?JSON.stringify(meta):content),unpack:async()=>{called=true;}});
    await assert.rejects(install({version,authorize(){if(++auth===2)throw Error('revoked');}}));
    assert.equal(called,false);assert.equal(auth,content==='ok'?2:1);
  }
});
