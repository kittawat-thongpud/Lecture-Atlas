import ts from 'typescript'
import {limits} from '../capability-protocol/index.mjs'

// Strict trusted-bundle subset. The boundary is syntax plus lexical symbol resolution,
// never a sandbox for downloaded code. All loops require a host-provided bound.
const forbidden=new Set(('globalThis window self frames top parent opener document location history navigator Worker SharedWorker postMessage '+
 'eval Function constructor __proto__ prototype Reflect Proxy process require module exports Buffer WebAssembly importScripts fetch XMLHttpRequest '+
 'EventSource WebSocket BroadcastChannel MessageChannel Image Audio URL performance Date localStorage sessionStorage indexedDB caches '+
 'setTimeout clearTimeout setInterval clearInterval requestAnimationFrame requestIdleCallback queueMicrotask scheduler crypto console '+
 'getPrototypeOf setPrototypeOf defineProperty bind apply callAsync forEach map reduce reduceRight sort filter flatMap every some find '+
 'all allSettled race then catch finally repeat replaceAll').split(' '))
export function audit(text,name='plugin.ts'){
 if(typeof text!=='string'||Buffer.byteLength(text)>limits.maxManifestBytes||text.split('\n').length>401)return ['size']
 const options={target:ts.ScriptTarget.ESNext,noLib:true,noResolve:true,module:ts.ModuleKind.ESNext}
 const source=ts.createSourceFile(name,text,options.target,true,ts.ScriptKind.TS)
 const host=ts.createCompilerHost(options)
 host.getSourceFile=file=>file===name?source:undefined
 const program=ts.createProgram([name],options,host),checker=program.getTypeChecker()
 const errors=new Set(),aliases=new Map(),calls=[],links=new Map(),bounds=new Set(),functions=new Set()
 const bad=reason=>errors.add(reason)
 if(program.getSyntacticDiagnostics().length)bad('syntax')
 const sym=node=>checker.getSymbolAtLocation(node)
 const stack=[[source,null,0]]
 let count=0
 while(stack.length&&++count<=limits.maxGuestInstructions){
  let [n,owner,depth]=stack.pop()
  if(depth>limits.maxDescriptors){bad('depth');continue}
  if(ts.isNumericLiteral(n)||ts.isBigIntLiteral(n))bad('magic number')
  if(ts.isStringLiteralLike(n)&&/^#[0-9a-f]{3,8}$/i.test(n.text))bad('unregistered color')
  if(ts.isIdentifier(n)&&forbidden.has(n.text)||ts.isStringLiteralLike(n)&&forbidden.has(n.text))bad('forbidden binding')
  if(ts.isComputedPropertyName(n)||ts.isElementAccessExpression(n)||ts.isTaggedTemplateExpression(n)||
    ts.isImportTypeNode(n)||ts.isImportEqualsDeclaration(n)||ts.isMetaProperty(n)||ts.isNewExpression(n)||
    ts.isClassDeclaration(n)||ts.isClassExpression(n)||n.kind===ts.SyntaxKind.ThisKeyword)bad('indirect access')
  if(ts.isImportDeclaration(n)){
    const imports=n.importClause?.namedBindings
    if(n.moduleSpecifier.text!=='@lecture-atlas/plugin-sdk'||n.importClause?.name||!imports||!ts.isNamedImports(imports))bad('dependency')
    else for(const el of imports.elements){
      const label=(el.propertyName??el.name).text
      if(!['define','Plan','Lifecycle','ScopedApi','Settings','Call','bounded'].includes(label))bad('unknown export')
      if(label==='bounded')bounds.add(sym(el.name))
    }
  }
  if(ts.isExportDeclaration(n)||ts.isNamespaceExport(n)||ts.isModuleDeclaration(n))bad('reexport')
  if(ts.isVariableDeclaration(n)&&n.initializer){
    if(ts.isIdentifier(n.name)&&ts.isIdentifier(n.initializer))aliases.set(sym(n.name),sym(n.initializer))
    if(!ts.isIdentifier(n.name)&&!ts.isIdentifier(n.initializer))bad('destructuring')
    if(!(n.parent.flags&ts.NodeFlags.Const))bad('mutable')
  }
  if(ts.isFunctionLike(n)&&n.body){
    const id=n.name??(ts.isVariableDeclaration(n.parent)?n.parent.name:null)
    owner=id?sym(id):n
    if(owner)functions.add(owner)
  }
  if(ts.isIterationStatement(n,false)){
    if(!ts.isForOfStatement(n)||!ts.isCallExpression(n.expression)||!bounds.has(sym(n.expression.expression)))bad('unbounded')
  }
  if(ts.isBinaryExpression(n)&&n.operatorToken.kind>=ts.SyntaxKind.FirstAssignment&&n.operatorToken.kind<=ts.SyntaxKind.LastAssignment)bad('assignment')
  if(ts.isCallExpression(n)){
   const x=n.expression
   if(ts.isIdentifier(x))calls.push([owner,sym(x)])
   else if(!ts.isPropertyAccessExpression(x)||!['register','call','release','facts'].includes(x.name.text))bad('indirect call')
   if(x.kind===ts.SyntaxKind.ImportKeyword)bad('dependency')
  }
  const children=[]
  ts.forEachChild(n,child=>{children.push(child)})
  for(const child of children.reverse())stack.push([child,owner,depth+1])
 }
 if(stack.length)bad('ast limit')
 for(let [owner,id] of calls){
  const seen=new Set()
  while(id&&aliases.has(id)&&!seen.has(id)){seen.add(id);id=aliases.get(id)}
  if(!id||seen.has(id))bad('unknown call')
  if(functions.has(id)){
   if(!links.has(owner))links.set(owner,new Set())
   links.get(owner).add(id)
  }else if(!id?.declarations?.some(d=>ts.isImportSpecifier(d)))bad('unknown call')
 }
 for(const start of functions){
   const seen=new Set(),queue=[...(links.get(start)??[])]
   while(queue.length){
     const next=queue.pop()
     if(start===next)bad('recursion')
     if(!seen.has(next)){seen.add(next);queue.push(...(links.get(next)??[]))}
   }
 }
 return [...errors]
}
