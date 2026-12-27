import fs from 'node:fs'
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
export function registry(m){
 const data=read('docs/vnext-architecture/config-schema.example.json').examples[0]
 const {schemaVersion,knobs,scopeOrder}=data
 if(schemaVersion!==m.formats.config||scopeOrder.length!==7||new Set(scopeOrder).size!==7)throw Error('schema')
 const types=[],handles=[],defs=[],seen=new Set()
 let total=0,flags=0
 for(const k of knobs){
  const {id,type,options,min,max,step,category,rationale,unit,inheritableScopes,default:d}=k
  if(!/^[a-zA-Z]\w*(\.[a-zA-Z]\w*)+$/.test(id)||seen.has(id)||!id.startsWith(category+'.')||!unit||!rationale||
    !inheritableScopes.every(s=>scopeOrder.includes(s))||!inheritableScopes.includes(scopeOrder[0])||!k.jitterImpact)throw Error('metadata '+id)
  seen.add(id)
  const bool=type==='boolean',numeric=['integer','number'].includes(type)
  if(numeric?(![min,max,step,d].every(Number.isFinite)||min>d||d>max||step<=0):[min,max,step].some(n=>n!==null))throw Error('bounds '+id)
  if(type==='enum'&&(!options.includes(d)||new Set(options).size!==options.length||options.length>knobs.find(k=>k.id==='runtime.limits.maxOptions').default))throw Error('options')
  if(bool&&typeof d!=='boolean'||type==='color'&&!/^#[0-9a-f]{6}$/i.test(d))throw Error(id)
  const scale=numeric?10**Math.max(...[min,max,step].map(n=>(String(n).split('.')[1]??'').length)):1
  const kind=numeric?'number':bool?'flag':'text'
  const slot=bool?flags++:total++
  const key=JSON.stringify(id),t=numeric?'number':bool?'boolean':options?options.map(s=>JSON.stringify(s)).join('|'):'string'
  types.push(key+':'+t)
  handles.push(key+':Object.freeze({key:'+key+', kind:"'+kind+'",slot:'+slot+'})')
  defs.push({...k,scale,options:options??[]})
 }
 const {knobs:_,...presets}=data
 const constants={
   TIP_MIN_PX:3,MARKER_TIP_RATIO:1/3,NIB_TIP_RATIO:.58,MARKER_TIP_DEG:78,POINT_MIN:6,POINT_MAX:64,
   SYNC_TOKEN_MIN:24,TURN_DEG:360,RIGHT_DEG:90,PCT:100,REFERENCE_HZ:120,INK_CHUNK:128,EDGE_CELL:16,SEGMENT_RUN:16,BRANCHES:16,
   SPEED_SCALE:1,NIB_MIN:.22,BRUSH_MIN:.08,LEAD_DENSITY:.68,GRAIN_STEP:1664525,GRAIN_BIAS:1013904223,UINT_LEVELS:4294967296,
   SIDES_TRIANGLE:3,SIDES_PENTAGON:5,SIDES_HEXAGON:6,SIDES_HEPTAGON:7,SIDES_OCTAGON:8,LEGACY_COORD:4096,LEGACY_SAMPLE:3,PDF_PRINT:4,PDF_PRECISION:4,HASH_SEED:2166136261,HASH_MUL:16777619,FPS_GIF:30,DEFAULT_WIDTH:1920,DEFAULT_HEIGHT:1080,DEFAULT_HZ:60,HEADER_BYTES:64,MEGAPIXEL:1000000,PIXEL_EPSILON:.001,TOUCH_ANDROID:48,DECODER_SIDE:512,PNG_MAGIC:0x89504e47,PNG_MAGIC_END:0x0d0a1a0a,IHDR:0x49484452,IDAT:0x49444154,IEND:0x49454e44,IHDR_SIZE:13,U32:4,PNG_DEPTH:8,PNG_RGBA:6,RGB:3,CHUNK_OVERHEAD:12,INFLATE_WINDOW:65536,DEFLATE_FEED:64,PNG_FILTER_BLOCK:16,POSTER_WIDTH:128,ARCHIVE_HEADER_LIMIT:128,DIGEST_HEX:64,HEX_OCTET:2,PNG_SIZE_OFFSET:16,GIF_SIZE_OFFSET:6,SNAPSHOT_DIGITS:8,ODD_BYTES:0xff00ff00,EVEN_BYTES:0x00ff00ff,ZERO:0,ONE:1,TWO:2,MS:1000,HALF:0.5,HOT_LIMIT_MS:4,STRIDE:24,RGBA:4,DOUBLE_BUFFER:2,
   RECENT_COLOR_LIMIT:10,HUE_SECTORS:6,
   MIN_BRUSH:0.1,MAX_CHANNEL:255,GAMMA_BREAK:.04045,GAMMA_ADD:.055,GAMMA_FACTOR:1.055,LINEAR_SCALE:12.92,GAMMA:2.4,
   LUMA_RED:.2126,LUMA_GREEN:.7152,LUMA_BLUE:.0722,CONTRAST_OFFSET:.05,TEXT_RATIO:4.5,HEX_RADIX:16,
   FIRST_CHANNEL:1,SECOND_CHANNEL:3,THIRD_CHANNEL:5,HEX_END:7,NUMBER_SLOTS:total,FLAG_SLOTS:flags,SCHEMA:schemaVersion}
 const frozen=x=>typeof x==='object'&&x!==null?Array.isArray(x)?'Object.freeze(['+x.map(frozen).join(',')+'] as const)':'Object.freeze({'+Object.entries(x).map(([k,v])=>JSON.stringify(k)+':'+frozen(v)).join(',')+'} as const)':JSON.stringify(x)
 const lines=[
 'export interface Values {',...types,'}',
 'export type Id = keyof Values',
 'export type Primitive = Values[Id]',
 'export type Handle<T extends Primitive> = Readonly<{key:Id,kind:"flag"|"number"|"text",slot:number, valueType?:T}>',
 'export const handles:{readonly [P in Id]:Handle<Values[P]>}=Object.freeze({',handles.join(',\n'), '})',
 'export const ids=Object.freeze(Object.keys(handles) as Id[])',
 'export const spec='+frozen(presets),
 'export const paperSizes='+frozen({A3:[3508,4961],A4:[2480,3508],A5:[1748,2480],Letter:[2550,3300],Legal:[2550,4200],Screen:[1080,1920]}),
 'export type ScopeName=typeof spec.scopeOrder[number]',
 'export interface Def {id:Id;type:string;default:Primitive;scale:number;min:number|null;max:number|null;step:number|null;options:readonly string[];inheritableScopes:readonly ScopeName[];hotReloadable:boolean;affectsJitter:boolean;jitterImpact:string;[key:string]:unknown}',
 'export const defs:Readonly<Record<Id,Readonly<Def>>>=Object.freeze({',
 ...defs.map(k=>JSON.stringify(k.id)+':'+frozen(k)+','),
 '})',
 'export const defaults=Object.freeze('+JSON.stringify(Object.fromEntries(defs.map(k=>[k.id,k.default])))+' as const)',
 ...Object.entries(constants).map(([k,v])=>'export const '+k+'='+v),
 'export function accepts(id:Id,x:unknown):x is Primitive{',
 'const k=defs[id]; if(!k)return false',
 'switch(k.type){case "color":return typeof x==="string"&&/^#[0-9A-Fa-f]{6}$/.test(x)',
 'case "boolean":return typeof x==="boolean";case "enum":return typeof x==="string"&&k.options.includes(x)}',
 'if(typeof x!=="number"||!Number.isFinite(x)||x<k.min!||x>k.max!||k.type==="integer"&&!Number.isSafeInteger(x))return false',
 'const scaled=Math.round(x*k.scale);return Number.isSafeInteger(scaled)&&scaled/k.scale===x&&(scaled-Math.round(k.min!*k.scale))%Math.round(k.step!*k.scale)===ZERO',
 '}']
 const extension=read('docs/vnext-architecture/plugin-platform/plugin-manifest.schema.example.json')
 const budgets=extension['x-atlas-registry']
 if(!m.formats.extensions||new Set(budgets.map(x=>x.key)).size!==budgets.length)throw Error('extension definitions')
 const wire=extension.$defs.plugin.properties
 const ext=[
  'export const limits='+frozen(Object.fromEntries(budgets.map(k=>[k.key,k.default]))),
  'export const policies='+frozen(budgets),
  'export const capabilities='+frozen(wire.capabilities.items.enum),
  'export const widgetCaps='+frozen(extension.$defs.html.properties.capabilities.items.enum),
  'export const zones='+frozen(extension.$defs.contribution.oneOf[0].properties.zone.enum),
  'export const wire='+frozen({version:m.formats.extensions,baseBackup:2,header:4,tokenBytes:16,minuteMs:60000,webpHeader:30,webpWidth:24,webpHeight:27,bitByte:8,p95:0.95,p99:0.99,traceSourceHtml:3,storageLane:5,traceFields:22,traceVersion:1})
 ]
 return {'src/L1/generated/registry.ts':lines.join('\n')+'\n','src/L1/generated/extensions.ts':ext.join('\n')+'\n'}
}
