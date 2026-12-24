import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import * as update from '../packages/backend/src/trusted-update.ts';
const bytes=Buffer.from('fixture (not EXE)');
const name='CraftSphere-Setup-1.4.2.exe',url='https://github.com/kotpers67-spec/craft-sphere/releases/download/v1.4.2/'+name,digest='sha256:'+crypto.createHash('sha256').update(bytes).digest('hex');
const asset={name,browser_download_url:url,digest,size:bytes.length}, release={tag_name:'v1.4.2',assets:[asset]};
test('exact official release only',()=>{assert.equal(update.trustedAsset(release).asset.url,url);for(const wrong of [{...asset,browser_download_url:'https://example.invalid/'+name},{...asset,browser_download_url:url.replace('kotpers67-spec','other')},{...asset,browser_download_url:url.replace('v1.4.2','v2.0.0')},{...asset,name:'other.exe'},{...asset,digest:null},{...asset,size:-1}])assert.equal(update.trustedAsset({...release,assets:[wrong]}).asset,null);assert.throws(()=>update.trustedAsset({...release,prerelease:true}));});
test('confirmation and single use token',()=>{let token=update.issueToken(update.trustedAsset(release).asset);assert.equal(update.consumeToken({token,confirmed:false}),null);assert.ok(update.consumeToken({token,confirmed:true}));assert.equal(update.consumeToken({token,confirmed:true}),null);assert.equal(update.consumeToken({downloadUrl:url,confirmed:true}),null);});
test('no external redirect or invalid digest/size',async()=>{const a=update.trustedAsset(release).asset;await assert.rejects(update.downloadVerified(a,async()=>new Response(null,{status:302,headers:{location:'https://example.invalid/test'}})),/Untrusted/);await assert.rejects(update.downloadVerified({...a,digest:'0'.repeat(64)},async()=>new Response(bytes)),/SHA-256/);await assert.rejects(update.downloadVerified({...a,size:1},async()=>new Response(bytes)),/size/);let i=0;const p=await update.downloadVerified(a,async()=>++i===1?new Response(null,{status:302,headers:{location:'https://release-assets.githubusercontent.com/fixture'}}):new Response(bytes));assert.deepEqual(fs.readFileSync(p),bytes);fs.unlinkSync(p);fs.rmdirSync(path.dirname(p));});
test('no configured telemetry endpoint in native file-origin source',()=>{const h=fs.readFileSync(new URL('../packages/frontend/index.html',import.meta.url),'utf8');const tag=h.match(/<script id="hdb-telemetry-client"[^>]+>/)?.[0];assert.ok(tag?.includes('data-version="1.4.1"'));assert.ok(!tag.includes('data-endpoint'));assert.ok(!tag.includes('data-origin'));assert.ok(h.includes('data-hdb-telemetry'));});

import fsp from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

import { pathToFileURL } from 'node:url';
import { NativeDiagnostics, trustedRendererUrl, NATIVE_DIAGNOSTICS_URL } from '../packages/electron/src/native-diagnostics.ts';
async function fixture(fn){const dir=mkdtempSync(path.join(tmpdir(),'craft-diagnostics-test-'));try{await fn(dir);}finally{await fsp.rm(dir,{recursive:true,force:true});}}
test('native diagnostics exact packaged file only; no external file, query, host or HTTP',()=>{
 const file=path.resolve('resources/app/frontend/dist/index.html'),url=pathToFileURL(file).href;
 assert.equal(trustedRendererUrl(url,file),true);
 assert.equal(trustedRendererUrl(url+'#/settings',file),true);
 for(const wrong of [url+'?x=1',url.replace('index.html','other.html'),'https://example.invalid/index.html','file:///C:/other/index.html'])assert.equal(trustedRendererUrl(wrong,file),false);
});
test('default/decline and native confirmation refusal create no install id or traffic',()=>fixture(async dir=>{
 let calls=0;const m=new NativeDiagnostics(dir,'1.4.1',async()=>{calls++;return new Response();});
 assert.deepEqual(m.status(),{available:true,allowed:null,saved:true});
 assert.equal(await m.event('startup'),false);assert.equal(calls,0);
 assert.equal((await m.choose(true,async()=>false)).allowed,false);
 assert.equal(await m.event('startup'),false);
 const p=path.join(dir,'optional-diagnostics-v1.json'),r=JSON.parse(await fsp.readFile(p,'utf8'));
 assert.equal(r.allowed,false);assert.equal('id' in r,false);assert.equal('last' in r,false);assert.equal(calls,0);
}));
test('consent is explicit; fixed endpoint and schema, persistent throttles, no raw info',()=>fixture(async dir=>{
 const calls=[];let now=1700000000000;
 const send=async(url,opts)=>{calls.push({url,opts});return new Response(null,{status:202});};
 const m=new NativeDiagnostics(dir,'1.4.1',send,()=>now);
 assert.equal((await m.choose(true,async()=>true)).allowed,true);
 assert.equal(await m.event('startup'),true);
 assert.equal(await m.event('startup'),false);
 assert.equal(await m.event('heartbeat'),true);
 assert.equal(await m.event('heartbeat'),false);
 assert.equal(await m.event('error','RAW PRIVATE TEXT'),false);
 assert.equal(await m.event('https://other.invalid'),false);
 assert.equal(await m.event('error','UNHANDLED_EXCEPTION'),true);
 assert.equal(await m.event('error','UNHANDLED_EXCEPTION'),false);
 for(const c of calls){
  assert.equal(c.url,NATIVE_DIAGNOSTICS_URL);assert.equal(c.opts.redirect,'error');assert.equal(c.opts.credentials,'omit');
  assert.deepEqual(c.opts.headers,{'Content-Type':'application/json'});
  const data=JSON.parse(c.opts.body);assert.equal(data.os,'windows');assert.equal(data.project,'craft-sphere');assert.equal(data.version,'1.4.1');assert.equal(data.consent,true);
  assert.match(data.install_id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.deepEqual(Object.keys(data).sort(),['project','version','install_id','event','consent','os',...(data.event==='error'?['error_code']:[])].sort());
 }
 assert.equal(calls.length,3);assert.equal(new Set(calls.map(c=>JSON.parse(c.opts.body).install_id)).size,1);
 const later=new NativeDiagnostics(dir,'1.4.1',send,()=>now);
 assert.equal(later.status().allowed,true);assert.equal(await later.event('startup'),false);
 now+=21600000;assert.equal(await later.event('heartbeat'),true);
 await later.choose(false,async()=>{throw Error('decline must not prompt');});
 assert.equal(await later.event('startup'),false);
 const r=JSON.parse(await fsp.readFile(path.join(dir,'optional-diagnostics-v1.json'),'utf8'));assert.equal('id' in r,false);assert.equal('last' in r,false);
 const off=new NativeDiagnostics(dir,'1.4.1',send,()=>now);assert.equal(off.status().allowed,false);assert.equal(await off.event('heartbeat'),false);
}));
test('opt-out aborts an in-flight request immediately',()=>fixture(async dir=>{
 let signal;
 const m=new NativeDiagnostics(dir,'1.4.1',async(_url,opts)=>{signal=opts.signal;return await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));});
 await m.choose(true,async()=>true);
 const pending=m.event('startup');assert.ok(signal);await m.choose(false,async()=>false);
 assert.equal(signal.aborted,true);assert.equal(await pending,false);assert.equal(await m.event('heartbeat'),false);
}));
test('tampered consent with arbitrary endpoint is ignored',()=>fixture(async dir=>{
 const file=path.join(dir,'optional-diagnostics-v1.json');
 await fsp.writeFile(file,JSON.stringify({schema:1,endpoint:'https://example.invalid',allowed:true,id:'12345678-1234-4234-8234-123456789abc'}));
 const m=new NativeDiagnostics(dir,'1.4.1',async()=>{throw Error('must not fetch')});
 assert.equal(m.status().allowed,null);assert.equal(await m.event('startup'),false);
}));

import vm from 'node:vm';
test('renderer uses native bridge only after explicit trusted choice; no file:// fetch or fake localStorage consent',async()=>{
 const html=fs.readFileSync(new URL('../packages/frontend/index.html',import.meta.url),'utf8');
 const code=html.match(/<script id="hdb-telemetry-client"[^>]+>([\s\S]*?)<\/script>/)[1];
 class E{constructor(){this.nodeType=1;this.dataset={};this.attributes={};this.children=[];this.events={};this.checked=false;}setAttribute(k,v){this.attributes[k]=v;}append(...xs){for(const x of xs){x.parent=this;this.children.push(x);}}remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);}addEventListener(k,v){this.events[k]=v;}querySelectorAll(sel){const k=sel.slice(1,-1);return this.children.flatMap(c=>[...(k in c.attributes?[c]:[]),...c.querySelectorAll(sel)]);}matches(sel){return sel.slice(1,-1) in this.attributes;}}
 const body=new E(),mount=new E();mount.setAttribute('data-hdb-telemetry','');body.append(mount);
 const doc={currentScript:{dataset:{project:'craft-sphere',version:'1.4.1'}},querySelector:()=>null,querySelectorAll:s=>body.querySelectorAll(s),createElement:()=>new E(),documentElement:{lang:'ru'},visibilityState:'visible',body};
 const calls=[],listeners={},timers=new Map();let allowed=null,counter=0;
 const bridge={status:async()=>({available:true,allowed,saved:true}),choose:async next=>{calls.push(['choose',next]);allowed=next;return {available:true,allowed,saved:true};},event:async(kind,code)=>{calls.push(['event',kind,code]);return true;}};
 const ctx=vm.createContext({URL,Promise,JSON,AbortController,document:doc,location:{protocol:'file:',hostname:'',origin:'null'},window:{craftSphere:{diagnostics:bridge}},fetch:()=>{throw Error('browser fetch forbidden')},localStorage:{getItem(){throw Error('native localStorage read forbidden')},setItem(){throw Error('native localStorage write forbidden')}},crypto:{randomUUID(){throw Error('renderer UUID forbidden')}},setInterval:(f)=>{timers.set(++counter,f);return counter;},clearInterval:n=>timers.delete(n),setTimeout,clearTimeout,addEventListener:(k,fn)=>{(listeners[k]??=[]).push(fn)}});
 const flush=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
 vm.runInContext(code,ctx);await flush();
 const field=doc.querySelectorAll('[data-hdb-telemetry-toggle]')[0];
 const button=kind=>doc.querySelectorAll('[data-hdb-telemetry-'+kind+']')[0];
 assert.ok(button('allow'));assert.equal(button('allow').className,button('deny').className);
 assert.equal(field.checked,false);assert.equal(calls.length,0);
 button('allow').events.click({isTrusted:false});await flush();assert.equal(calls.length,0);
 button('allow').events.click({isTrusted:true});await flush();
 assert.deepEqual(calls,[['choose',true],['event','startup',undefined]]);assert.equal(field.checked,true);
 for(const fn of listeners.error||[])fn({message:'private'});await flush();assert.deepEqual(calls.at(-1),['event','error','UNHANDLED_EXCEPTION']);
 field.checked=false;field.events.change({isTrusted:true});await flush();assert.deepEqual(calls.at(-1),['choose',false]);assert.equal(field.checked,false);assert.equal(timers.size,0);
 const total=calls.length;for(const fn of listeners.error||[])fn({message:'private'});await flush();assert.equal(calls.length,total);
});
