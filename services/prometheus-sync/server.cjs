'use strict';
// Standalone Prometheus service. Adapted from the Lecture Atlas v0.4.49 sync protocol.
const {format}=require('../../generated/headers.json').sync;
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,randomBytes,createHash,timingSafeEqual} = require('node:crypto');
const MAX_BYTES = 100 * 1024 * 1024;
const kinds = new Set(['canvas','map','pdf','note','html','folder']);
const keyOf = ({kind,id}) => JSON.stringify([kind,id]);
const hash = data => createHash('sha256').update(data).digest('hex');
function error(status,message) { return Object.assign(Error(message),{status}); }
function equal(a,b) { return timingSafeEqual(Buffer.from(hash(a),'hex'),Buffer.from(hash(b),'hex')); }
async function body(req) {
  const chunks=[]; let size=0;
  for await (const chunk of req) {
    size += chunk.length; if (size>MAX_BYTES) throw error(413,'Document is too large for this server.');
    chunks.push(chunk);
  }
  try {return JSON.parse(Buffer.concat(chunks).toString('utf8'));} catch {throw error(400,'Invalid request data.');}
}
function createServer({directory,token,tls}) {
  if (!token || token.length<24) throw Error('Set ATLAS_SYNC_TOKEN to at least 24 characters.');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const indexPath=path.join(directory,'workspace.json');
  let state=fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath)) : {docs:{},shares:{},comments:{},sequence:0};
  const payloadPath=hash => path.join(directory,hash+'.json');
  function commit(next) {
    const temp=indexPath+'.tmp';
    fs.writeFileSync(temp,JSON.stringify(next),{mode:0o600});fs.renameSync(temp,indexPath);state=next;
  }
  function write(next,ref,value) {
    const raw=value && JSON.stringify(value), digest=raw && hash(raw);
    if (digest && !fs.existsSync(payloadPath(digest))) {
      const dest=payloadPath(digest);
      fs.writeFileSync(dest+'.tmp',raw,{mode:0o600});fs.renameSync(dest+'.tmp',dest);
    }
    const head={kind:ref.kind,id:ref.id,rev:++next.sequence,digest,...(ref.kind==='folder'?{parentId:value?.data?.parentId}: {})};
    next.docs[keyOf(ref)]=head;return head;
  }
  const read=head => head?.digest ? JSON.parse(fs.readFileSync(payloadPath(head.digest),'utf8')) : null;
  function apply({ref,base,value,operation}) {
    if (!ref || !kinds.has(ref.kind) || typeof ref.id!=='string' || !ref.id.length || ref.id.length>300
      || !Number.isSafeInteger(base) || base<0 || typeof operation!=='string' || !/^[\w-]{12,96}$/.test(operation)) throw error(400,'Invalid revision.');
    if (value!==null && (!value?.data || value.kind!==ref.kind || value.id!==ref.id || typeof value.title!=='string')) throw error(400,'Invalid document.');
    const key=keyOf(ref), head=state.docs[key];
    // Replays after a lost response return exactly the previously committed receipt.
    const receiptKey=hash(key+operation);
    if (state.receipts?.[receiptKey]) return state.receipts[receiptKey];
    const next=structuredClone(state); let result,conflict;
    if (!head || head.rev===base) result=write(next,ref,value);
    else if ((head?.digest || null)===(value ? hash(JSON.stringify(value)):null)) result=head;
    else {
      const keep=value || read(head);
      if (keep) {
        const id=randomUUID();
        const copy={...keep,id,title:keep.title+' (conflict copy)'};
        conflict=write(next,copy,copy);
      }
      result=value ? head : write(next,ref,null);
    }
    // Record the receipt in the same atomic index update as both document versions.
    next.receipts ||= {};
    const receipt={head:result,conflict}; next.receipts[receiptKey]=receipt;
    commit(next);return receipt;
  }
  function json(res,status,value) {const body=Buffer.from(JSON.stringify(value));res.writeHead(status,{'Content-Type':'application/json','Content-Length':body.length});res.end(body);}
  async function handler(req,res) {
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    const url=new URL(req.url,'http://localhost'), route=url.pathname;
    if (req.method==='OPTIONS') {res.writeHead(204);res.end();return;}
    if (req.method==='GET' && ['/share','/viewer.js'].includes(route)) {
      res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      res.setHeader('Content-Type',route==='/share'?'text/html;charset=utf-8':'text/javascript;charset=utf-8');
      res.end(fs.readFileSync(path.join(__dirname,route==='/share'?'viewer.html':'viewer.js')));return;
    }
    if(req.method==='POST' && route.startsWith('/guest/')) {
      const ticket=String(req.headers.authorization || '').replace(/^Bearer /,'');
      const data=await body(req);
      const grant=state.shares[hash(ticket)];
      if (!grant) throw error(403,'This link is unavailable.');
      const head=state.docs[grant.key], doc=read(head);
      if (!doc) throw error(404,'This document is unavailable.');
      if (route==='/guest/comment') {
        if (!['comment','edit'].includes(grant.mode)) throw error(403,'Comment permission required.');
        const message=String(data.message || '').trim();
        if (!message || message.length>4000) throw error(400,'Enter a comment of up to 4,000 characters.');
        const next=structuredClone(state);
        (next.comments[grant.key] ||= []).push({id:randomUUID(),message,time:Date.now()});commit(next);
      } else if (route==='/guest/edit') {
        if(grant.mode!=='edit' || !['note','html'].includes(doc.kind)) throw error(403,'Editing is unavailable for this link.');
        if(!Number.isSafeInteger(data.base) || data.base<1) throw error(400,'Missing document revision.');
        if (typeof data.text!=='string') throw error(400,'Invalid text.');
        const changed={...doc,data:{...doc.data,body:data.text,updatedAt:Date.now(),previewRevision:randomUUID()}};
        const receipt=apply({ref:{id:doc.id,kind:doc.kind},base:data.base,value:changed,operation:randomUUID()});
        if(receipt.conflict) throw error(409,'Another editor saved first. A conflict copy of your draft was saved in the owner’s Library.');
      } else if(route!=='/guest/read') throw error(404,'Unavailable.');
      const current=state.docs[grant.key], shown=read(current);
      json(res,200,{kind:shown.kind,title:shown.title,text:['note','html'].includes(shown.kind)?shown.data.body:undefined,previews:shown.data.pages.map(p=>shown.media['preview/'+p.id]||''),rev:current.rev,mode:grant.mode,comments:state.comments[grant.key] || []});return;
    }
    if (!equal(req.headers.authorization || '','Bearer '+token)) throw error(401,'Check your pairing key.');
    if (route==='/prometheus' && req.method==='GET') {json(res,200,{format,service:'prometheus'});return;}
    if (route==='/heads' && req.method==='GET') {json(res,200,Object.values(state.docs));return;}
    if (route==='/document' && req.method==='GET') {const head=state.docs[url.searchParams.get('key')];json(res,200,{head,value:read(head)});return;}
    if (req.method!=='POST') throw error(404,'Unavailable.');
    const data=await body(req);
    if (route==='/write') {
      if(data.value?.format!==format||!Array.isArray(data.value.data?.pages)||!data.value.media)throw error(400,'Prometheus documents only.');
      json(res,200,apply(data));return;
    }
    if (['/revoke','/share','/comments','/comment'].includes(route)) {
      const key=keyOf(data), head=state.docs[key];
      if (!head?.digest) throw error(404,'Sync the document before sharing.');
      if (route==='/comments') {json(res,200,state.comments[key] || []);return;}
      const next=structuredClone(state);
      if (route==='/comment') {
        const message=String(data.message || '').trim();
        if (!message || message.length>4000) throw error(400,'Enter a comment of up to 4,000 characters.');
        (next.comments[key] ||= []).push({id:randomUUID(),message,time:Date.now()});commit(next);json(res,200,{});return;
      }
      if (route==='/revoke') {
        for(const [hash,grant] of Object.entries(next.shares)) if(grant.key===key) delete next.shares[hash];
        commit(next);json(res,200,{});return;
      }
      if (!['view','comment','edit'].includes(data.mode) || (data.mode==='edit' && !['note','html'].includes(data.kind))) throw error(400,'Invalid link permission.');
      const capability=randomBytes(32).toString('base64url');
      next.shares[hash(capability)]={key,mode:data.mode};commit(next);json(res,200,{capability});return;
    }
    throw error(404,'Unavailable.');
  }
  const serve=(req,res) => handler(req,res).catch(e => json(res,e.status || 500,{error:e.status ? e.message : 'The server could not complete the request.'}));
  return tls ? https.createServer(tls,serve) : http.createServer(serve);
}
module.exports={createServer};
if(require.main===module) {
  const env=process.env;
  const tls=env.ATLAS_TLS_CERT && env.ATLAS_TLS_KEY ? {cert:fs.readFileSync(env.ATLAS_TLS_CERT),key:fs.readFileSync(env.ATLAS_TLS_KEY)} : undefined;
  createServer({token:env.ATLAS_SYNC_TOKEN,directory:env.ATLAS_SYNC_DIR || 'prometheus-sync-data',tls})
    .listen(Number(env.PORT || 8757),env.ATLAS_SYNC_HOST || '127.0.0.1');
}
