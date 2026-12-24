import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(path.join(root,'packages/electron/package.json'));
const electronDir=path.dirname(require.resolve('electron/package.json'));
const target=path.join(root,'release','CraftSphere-win32-x64');
if(fs.existsSync(target))throw Error('Use fresh CI checkout for staging');
fs.mkdirSync(target,{recursive:true});
fs.cpSync(path.join(electronDir,'dist'),target,{recursive:true});
fs.renameSync(path.join(target,'electron.exe'),path.join(target,'CraftSphere.exe'));
const asar=path.join(target,'resources/default_app.asar');if(fs.existsSync(asar))fs.unlinkSync(asar);
const app=path.join(target,'resources/app');
for(const n of ['backend','frontend','electron']){
 const dest=path.join(app,n);fs.mkdirSync(dest,{recursive:true});fs.cpSync(path.join(root,'packages',n,'dist'),path.join(dest,'dist'),{recursive:true});fs.copyFileSync(path.join(root,'packages',n,'package.json'),path.join(dest,'package.json'));
}
fs.cpSync(path.join(root,'assets'),path.join(app,'assets'),{recursive:true});
const core=path.join(root,'packages/rust-core/target/release');
const cli=path.join(core,'craft-sphere-cli.exe'),dll=path.join(core,'craft_sphere_rust.dll');
for(const f of [cli,dll])if(!fs.existsSync(f))throw Error('Missing built Rust core: '+f);
fs.mkdirSync(path.join(app,'backend/bin'),{recursive:true});fs.copyFileSync(cli,path.join(app,'backend/bin/craft-sphere-cli.exe'));fs.copyFileSync(cli,path.join(app,'assets/bin/craft-sphere-cli.exe'));fs.copyFileSync(dll,path.join(app,'backend/dist/craft-sphere-rust.node'));
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({name:'craft-sphere',productName:'CraftSphere',version:'1.4.1',main:'electron/dist/main.js'},null,2));
const seen=new Set();
function resolveModule(name,from){let p=from;while(p.startsWith(root)){const c=path.join(p,'node_modules',name);if(fs.existsSync(path.join(c,'package.json')))return c;if(p===root)break;p=path.dirname(p);}return null;}
function stageModule(name,from,optional=false){
 if(name==='@craft-sphere/shared'){
  const dest=path.join(app,'node_modules/@craft-sphere/shared');if(!fs.existsSync(dest)){fs.mkdirSync(dest,{recursive:true});fs.copyFileSync(path.join(root,'packages/shared/package.json'),path.join(dest,'package.json'));fs.cpSync(path.join(root,'packages/shared/dist'),path.join(dest,'dist'),{recursive:true});}return;
 }
 const source=resolveModule(name,from);
 if(!source){if(optional)return;throw Error('Missing required runtime dependency: '+name);}
 const rel=path.relative(root,source).replace(/^packages[\\/](backend|electron)[\\/]/,'$1'+path.sep);
 if(seen.has(rel))return;seen.add(rel);
 const dest=path.join(app,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});
 fs.cpSync(source,dest,{recursive:true,dereference:true,filter:(f)=>!path.relative(source,f).split(path.sep).includes('node_modules')});
 const meta=JSON.parse(fs.readFileSync(path.join(source,'package.json'),'utf8'));
 for(const dep of Object.keys(meta.dependencies||{}))stageModule(dep,source,false);
 for(const dep of Object.keys(meta.optionalDependencies||{}))stageModule(dep,source,true);
 for(const dep of Object.keys(meta.peerDependencies||{}))stageModule(dep,source,meta.peerDependenciesMeta?.[dep]?.optional===true);
}
const backend=path.join(root,'packages/backend');
const pkg=JSON.parse(fs.readFileSync(path.join(backend,'package.json'),'utf8'));
for(const dep of Object.keys(pkg.dependencies||{}))stageModule(dep,backend);
console.log('Packaged',seen.size,'runtime dependency directories');