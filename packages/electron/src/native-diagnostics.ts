import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const NATIVE_DIAGNOSTICS_URL = 'https://hdb-telemetry.kotpers67.workers.dev/v1/events';
const PROJECT = 'craft-sphere';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const INTERVAL = {startup:3600000, heartbeat:21600000, error:600000};
type EventKind = keyof typeof INTERVAL;
type Record = {schema:1; endpoint:string; allowed:boolean; id?:string; last?:Partial<{[K in EventKind]:number}>};
export type ChoiceStatus = { available:boolean; allowed:boolean|null; saved:boolean };

export function trustedRendererUrl(actual:string, expectedFile:string):boolean {
  try {
    const url=new URL(actual);
    if(url.protocol!=='file:' || url.search || url.username || url.password) return false;
    url.hash='';
    return url.href===pathToFileURL(expectedFile).href;
  }catch{return false;}
}
function parseRecord(value:unknown):Record|null {
  if(!value || typeof value!=='object' || Array.isArray(value))return null;
  const r=value as Record;
  if(r.schema!==1 || r.endpoint!==NATIVE_DIAGNOSTICS_URL || typeof r.allowed!=='boolean')return null;
  if(Object.keys(r).some(k=>!['schema','endpoint','allowed','id','last'].includes(k)))return null;
  if(!r.allowed)return !Object.hasOwn(r,'id') && !Object.hasOwn(r,'last') ? r : null;
  if(typeof r.id!=='string' || !UUID.test(r.id))return null;
  if(r.last!==undefined && (!r.last || typeof r.last!=='object' || Array.isArray(r.last) || Object.entries(r.last).some(([k,v])=>!Object.hasOwn(INTERVAL,k) || typeof v!=='number' || !Number.isFinite(v) || v<0)))return null;
  return r;
}
export class NativeDiagnostics {
  private record:Record|null;
  private active:AbortController|null=null;
  private saved=true;
  private choosing=false;
  private readonly file:string;
  private readonly enabled:boolean;
  private readonly version:string;
  private readonly transport:typeof fetch;
  private readonly now:()=>number;
  constructor(dir:string,version:string,transport:typeof fetch=fetch,now:()=>number=Date.now) {
    this.version=version;this.transport=transport;this.now=now;
    this.file=path.join(dir,'optional-diagnostics-v1.json');
    this.enabled=/^\d+(?:\.\d+)*(?:-[a-zA-Z0-9.-]+)?$/.test(version) && version.length<=40;
    try{ this.record=parseRecord(JSON.parse(fs.readFileSync(this.file,'utf8'))); }catch{this.record=null;}
  }
  status():ChoiceStatus{return {available:this.enabled,allowed:this.record?.allowed??null,saved:this.saved};}
  stop():void{this.active?.abort();this.active=null;}
  private store(record:Record):boolean {
    const tmp=this.file+'.'+randomUUID()+'.tmp';
    try{fs.mkdirSync(path.dirname(this.file),{recursive:true});fs.writeFileSync(tmp,JSON.stringify(record),{encoding:'utf8',flag:'wx',mode:0o600});fs.renameSync(tmp,this.file);this.record=record;this.saved=true;return true;}
    catch{try{fs.unlinkSync(tmp);}catch{}this.saved=false;return false;}
  }
  async choose(allowed:unknown,confirm:()=>Promise<boolean>):Promise<ChoiceStatus>{
    if(!this.enabled || typeof allowed!=='boolean')return this.status();
    if(!allowed){
      this.stop();
      const declined:Record={schema:1,endpoint:NATIVE_DIAGNOSTICS_URL,allowed:false};
      if(!this.store(declined)){this.record=declined;try{fs.unlinkSync(this.file);this.saved=true;}catch{}}
      return this.status();
    }
    if(this.record?.allowed || this.choosing)return this.status();
    this.choosing=true;
    const before=this.record;
    try {
      const approved=await confirm();
      if(this.record!==before)return this.status();
      if(!approved){this.store({schema:1,endpoint:NATIVE_DIAGNOSTICS_URL,allowed:false});return this.status();}
      // ID created only after the native confirmation and never returned to the renderer.
      this.store({schema:1,endpoint:NATIVE_DIAGNOSTICS_URL,allowed:true,id:randomUUID(),last:{}});
    }finally{this.choosing=false;}
    return this.status();
  }
  async event(kind:unknown,code?:unknown):Promise<boolean>{
    const r=this.record;
    if(!this.enabled || !r?.allowed || !r.id || !this.saved || this.active || typeof kind!=='string' || !Object.hasOwn(INTERVAL,kind))return false;
    const e=kind as EventKind;
    if(e==='error' ? code!=='UNHANDLED_EXCEPTION' : code!==undefined)return false;
    const now=this.now(),last=r.last?.[e];
    if(typeof last==='number' && now-last<INTERVAL[e])return false;
    if(!this.store({...r,last:{...r.last,[e]:now}}))return false;
    const body={project:PROJECT,version:this.version,install_id:r.id,event:e,consent:true,os:'windows',...(e==='error'?{error_code:'UNHANDLED_EXCEPTION'}:{})};
    const controller=new AbortController();this.active=controller;
    const timeout=setTimeout(()=>controller.abort(),4000);
    try{
      const res=await this.transport(NATIVE_DIAGNOSTICS_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),credentials:'omit',redirect:'error',signal:controller.signal});
      try{await res.body?.cancel();}catch{}
      return res.ok && !controller.signal.aborted;
    }catch{return false;}
    finally{clearTimeout(timeout);if(this.active===controller)this.active=null;}
  }
}
