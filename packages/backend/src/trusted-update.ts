import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const APP_VERSION = '1.4.1';
export const UPDATE_REPO = 'kotpers67-spec/craft-sphere';
const API = 'https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest';
const MAX_BYTES = 1024 * 1024 * 1024;
type Asset = { name: string; url: string; digest: string; size: number };
export function compareVersions(a: string, b: string): number {
  const x = a.replace(/^v/, '').split('.').map(Number);
  const y = b.replace(/^v/, '').split('.').map(Number);
  for (let i=0;i<3;i++) if (x[i]!==y[i]) return x[i]>y[i]?1:-1;
  return 0;
}
export function trustedAsset(data: any): {version:string; asset:Asset|null} {
  const tag = data?.tag_name;
  if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag) || data.draft || data.prerelease) throw Error('Invalid release');
  const version=tag.slice(1);
  const name='CraftSphere-Setup-'+version+'.exe';
  const url='https://github.com/'+UPDATE_REPO+'/releases/download/'+tag+'/'+name;
  const found=(Array.isArray(data.assets)?data.assets:[]).filter((a:any)=>a?.name===name && a?.browser_download_url===url && typeof a.digest==='string' && /^sha256:[a-f0-9]{64}$/i.test(a.digest) && Number.isSafeInteger(a.size) && a.size>0 && a.size<=MAX_BYTES);
  return {version,asset:found.length===1?{name,url,digest:found[0].digest.slice(7).toLowerCase(),size:found[0].size}:null};
}
export function validDeliveryUrl(raw:string):boolean {
  try {const u=new URL(raw);return u.protocol==='https:' && !u.username && !u.password && !u.port && (u.hostname==='release-assets.githubusercontent.com'||u.hostname==='objects.githubusercontent.com'||u.hostname==='github-releases.githubusercontent.com');} catch{return false;}
}
const headers={'User-Agent':'CraftSphere/'+APP_VERSION, Accept:'application/vnd.github+json'};
export async function inspectLatest(fetcher:typeof fetch=fetch) {
  const res=await fetcher(API,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!res.ok) throw Error('GitHub HTTP '+res.status);
  const json=await res.json();
  return trustedAsset(json);
}
const tokens=new Map<string,{asset:Asset;expires:number}>();
export function issueToken(asset:Asset):string{
  for(const [key,value] of tokens) if(Date.now()>value.expires) tokens.delete(key);
  while(tokens.size>=32) tokens.delete(tokens.keys().next().value!);
  const key=randomBytes(32).toString('hex');tokens.set(key,{asset,expires:Date.now()+5*60*1000});return key;
}
export function consumeToken(body:any):Asset|null{
  if(body?.confirmed!==true||typeof body.token!=='string') return null;
  const value=tokens.get(body.token);tokens.delete(body.token);
  return value && value.expires>=Date.now()?value.asset:null;
}
export async function downloadVerified(asset:Asset, fetcher:typeof fetch=fetch):Promise<string>{
  let url=asset.url;
  let res:Response|undefined;
  const signal=AbortSignal.timeout(600000);
  for (let n=0;n<6;n++) {
    res=await fetcher(url,{headers:{'User-Agent':'CraftSphere/'+APP_VERSION},redirect:'manual',signal});
    if(![301,302,303,307,308].includes(res.status)) break;
    const loc=res.headers.get('location');await res.body?.cancel();
    if(!loc) throw Error('Missing redirect');
    url=new URL(loc,url).href;
    if(!validDeliveryUrl(url)) throw Error('Untrusted asset redirect');
    res=undefined;
  }
  if(!res?.ok || !res.body) throw Error('GitHub asset unavailable');
  const dir=await mkdtemp(join(tmpdir(),'craftsphere-update-'));
  const out=join(dir,asset.name);
  let bytes=0;const digest=createHash('sha256');
  const check=new Transform({transform(chunk,_,cb){bytes+=chunk.length;if(bytes>asset.size){cb(Error('Asset size exceeded'));return;}digest.update(chunk);cb(null,chunk);}});
  try{
    await pipeline(Readable.fromWeb(res.body as any),check,createWriteStream(out,{flags:'wx'}));
    if(bytes!==asset.size || digest.digest('hex')!==asset.digest) throw Error('Asset SHA-256 or size mismatch');
    return out;
  }catch(e){await rm(out,{force:true});try{await rm(dir,{recursive:false});}catch{}throw e;}
}
