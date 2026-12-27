import {type Values, ZERO, ONE, STRIDE, RGBA, DOUBLE_BUFFER, HOT_LIMIT_MS, MIN_BRUSH,
  FIRST_CHANNEL, SECOND_CHANNEL, THIRD_CHANNEL, HEX_END, HEX_RADIX, MAX_CHANNEL,
  GAMMA_BREAK, LINEAR_SCALE, GAMMA_ADD, GAMMA_FACTOR, GAMMA, LUMA_RED, LUMA_GREEN,
  LUMA_BLUE, CONTRAST_OFFSET, TEXT_RATIO} from './generated/registry.js'

export type Fault='SCOPE_DENIED'|'BUDGET_INVALID'|'GEOMETRY_INVALID'|'TILE_NOT_POWER_OF_TWO'|
  'MEDIA_BUDGET'|'WAL_WAIT_ORDER'|'WAL_CAPACITY'|'CHUNK_CAPACITY'|'WORKER_LIMIT'|'CAPABILITY'
export function requireValue(ok:boolean,code:Fault,detail=''):asserts ok{
  if(!ok)throw Object.assign(Error(code+' '+detail),{code})
}
export interface Capabilities {
  readonly pen:boolean
  readonly barrel:boolean
  readonly backend:Values['render.pipeline.backend']
  readonly leaseLimit:number
  readonly ipcBytes:number
  readonly headerBytes:number
  readonly workers:number
}
function channel(hex:string):number{
  const n=Number.parseInt(hex,HEX_RADIX)/MAX_CHANNEL
  return n<=GAMMA_BREAK?n/LINEAR_SCALE:((n+GAMMA_ADD)/GAMMA_FACTOR)**GAMMA
}
function luminance(hex:string):number{
  return channel(hex.slice(FIRST_CHANNEL,SECOND_CHANNEL))*LUMA_RED+
    channel(hex.slice(SECOND_CHANNEL,THIRD_CHANNEL))*LUMA_GREEN+channel(hex.slice(THIRD_CHANNEL,HEX_END))*LUMA_BLUE
}
function contrast(a:string,b:string):number{
  const x=luminance(a),y=luminance(b)
  return (Math.max(x,y)+CONTRAST_OFFSET)/(Math.min(x,y)+CONTRAST_OFFSET)
}
export function pointChunk(v:Values,c:Capabilities,credit:number,points:number):number{
  const bytes=Math.min(v['storage.persistence.strokeChunkBytes'],credit-c.headerBytes,
    Math.min(c.ipcBytes,v['runtime.limits.maxIpcBytes'])-c.headerBytes)
  return Math.max(ZERO,Math.min(points,Math.floor(bytes/STRIDE)))*STRIDE
}
export function semantic(v:Values,c:Capabilities):void{
  const budget=v['runtime.limits.maxFrameBudgetMs'],hot=v['runtime.limits.hotSliceMs']
  const tile=v['render.pipeline.tileSizePx'],bytes=v['runtime.limits.maxQueueBytes']
  const leases=v['render.media.maxConcurrentAnimatedGifsInViewport'],depth=v['runtime.limits.maxQueueDepth']
  const cache=v['runtime.limits.maxCacheBytes'],payload=v['storage.persistence.maxStrokePayloadBytes']
  const points=v['runtime.limits.maxPointsPerStroke']
  requireValue(Number.isSafeInteger(c.workers)&&c.workers>v['runtime.limits.reservedStorageWorkers']&&
    Number.isSafeInteger(c.leaseLimit)&&c.leaseLimit>=ZERO&&Number.isSafeInteger(c.ipcBytes)&&c.ipcBytes>ZERO&&
    Number.isSafeInteger(c.headerBytes)&&c.headerBytes>=ZERO&&typeof c.pen==='boolean'&&typeof c.barrel==='boolean','CAPABILITY')
  requireValue(v['render.pipeline.recoveryRatio']<v['render.pipeline.softRatio']&&v['render.pipeline.softRatio']<ONE&&
    hot<HOT_LIMIT_MS&&hot+v['runtime.limits.warmSliceMs']<=budget&&v['runtime.limits.workerChunkMs']<=budget,'BUDGET_INVALID')
  requireValue(v['input.gestures.zoomMinPct']<v['input.gestures.zoomMaxPct']&&
    v['input.gestures.zoomStepPct']<=v['input.gestures.zoomMaxPct']-v['input.gestures.zoomMinPct']&&
    v['input.gestures.pinchSlopPx']>=v['input.gestures.dragSlopPx']&&v['tools.ink.brushWidth']>=MIN_BRUSH,'GEOMETRY_INVALID')
  requireValue(Number.isSafeInteger(tile)&&tile>ZERO&&(tile&(tile-ONE))===ZERO,'TILE_NOT_POWER_OF_TWO')
  requireValue(v['render.pipeline.maxDirtyTilesPerTick']<=depth&&leases<=v['render.media.maxMediaPlanes']&&
    leases+ONE<=v['render.pipeline.maxStaticInkRuns']&&v['render.media.maxDecodedBytes']<=cache&&
    tile*tile*RGBA*(DOUBLE_BUFFER+ONE)<=cache,'MEDIA_BUDGET')
  requireValue(v['storage.persistence.journalMaxWaitMs']>=v['storage.persistence.journalFlushDebounceMs'],'WAL_WAIT_ORDER')
  requireValue(v['storage.persistence.journalMaxDirtyBytes']<=bytes&&v['storage.persistence.journalMaxDirtyOps']<=depth&&
    v['storage.persistence.compactionThresholdOps']+v['storage.persistence.journalMaxDirtyOps']<=v['storage.persistence.maxJournalRecoveryOps']&&
    v['storage.persistence.longStrokeCheckpointMaxPoints']<=points&&v['storage.persistence.strokeChunkBytes']<=payload&&
    points*STRIDE<=payload,'WAL_CAPACITY')
  requireValue(pointChunk(v,c,bytes,points)>=STRIDE,'CHUNK_CAPACITY')
  requireValue(v['workers.ai.concurrency']<=v['runtime.limits.maxWorkers']-v['runtime.limits.reservedStorageWorkers']&&
    v['runtime.limits.retryBaseMs']<=v['runtime.limits.retryCeilingMs'],'WORKER_LIMIT')
  requireValue(contrast(v['ui.theme.inkLight'],v['ui.theme.paperLight'])>=TEXT_RATIO&&
    contrast(v['ui.theme.inkDark'],v['ui.theme.paperDark'])>=TEXT_RATIO,'CAPABILITY','contrast')
}
