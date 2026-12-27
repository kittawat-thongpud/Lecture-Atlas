import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
export const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
export const digest=s=>createHash('sha256').update(s).digest('hex')
export const pretty=x=>JSON.stringify(x,null,2)+'\n'
export function release(m,tag,stable=false,previous=55){
 const v=/^(1)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:dev|rc)\.([1-9]\d*))?$/.exec(m.version)
 if(!v||m.codename!=='Prometheus'||m.product!=='Lecture Atlas'||m.buildSerial<=previous||
    ![...v.slice(1,4).map(Number),m.buildSerial].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=65535))throw Error('Generation or version range')
 if(tag!==undefined&&(tag!=='v'+m.version||stable&&v[4]))throw Error('Release tag')
 const {identity:id,version,buildSerial,formats}=m
 if(Object.keys(formats).sort().join()!=='backup,config,extensions,host,storage,sync'||Object.values(formats).some(x=>!Number.isSafeInteger(x)||x<=0))throw Error('Formats')
 if(!/^com\.lectureatlas\.prometheus$/.test(id.android)||id.windows!=='LectureAtlas.'+m.codename||
    id.windowsProfile!=='LECTURE_ATLAS_PROMETHEUS_DATA_DIR'||id.windowsEvent!=='LectureAtlas-'+m.codename+'-'||id.origin!==m.codename.toLowerCase()+'.lecture.local')throw Error('Identity')
 const manifestSha256=digest(pretty(m)),producer={product:m.product,codename:m.codename,version,buildSerial,manifestSha256}
 return {
 'src/L0/generated/release.ts':'export const release = Object.freeze({ ...'+JSON.stringify(producer)+', formats: Object.freeze('+JSON.stringify(formats)+'), identity: Object.freeze('+JSON.stringify(id)+') } as const)\n',
 'generated/android.json':pretty({versionName:version,versionCode:buildSerial,applicationId:id.android,authority:id.android+'.clipboard',manifestSha256}),
 'generated/windows.json':pretty({informationalVersion:version,fileVersion:v.slice(1,4).concat(buildSerial).join('.'),identity:id.windows,profile:id.windowsProfile,event:id.windowsEvent,origin:id.origin,manifestSha256}),
 'generated/headers.json':pretty(Object.fromEntries(['backup','sync','storage','host','config','extensions'].map(k=>[k,{producer,format:formats[k]}]))),
 'generated/ci.json':pretty({...producer,tag:'v'+version,prerelease:!!v[4]})}
}
export async function outputs(){
 const m=read('atlas-release.json')
 const files=release(m,process.argv.find(x=>x.startsWith('--tag='))?.slice(6),process.argv.includes('--stable'))
 if(fs.existsSync('tools/registry.mjs'))Object.assign(files,(await import('./registry.mjs')).registry(m))
 files['generated/integrity.json']=pretty(Object.fromEntries(Object.entries(files).map(([p,s])=>[p,digest(s)])))
 return files
}
export function verify(files){
 for(const [p,s] of Object.entries(files))if(!fs.existsSync(p)||fs.readFileSync(p,'utf8')!==s)throw Error('Generated drift '+p)
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const files=await outputs()
 if(!process.argv.includes('--check'))for(const [p,s] of Object.entries(files)){
   fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,s)
 }
 verify(files)
 console.log('Verified outputs',Object.keys(files).length)
}
