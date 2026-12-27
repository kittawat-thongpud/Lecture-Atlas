import ts from 'typescript'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {outputs,verify} from './generate.mjs'
const timer=/^(setInterval|setTimeout|requestAnimationFrame|requestIdleCallback|setImmediate|queueMicrotask|MessageChannel|postTask|nextTick)$/
const legacy=/:shared|sqlite|ArchiveActivity|Previous workspace library|lectureboard\.workspace/i
const globalName=/^(globalThis|window|self|global|frames|top|parent|document)$/
const norm=p=>path.posix.normalize(p.replaceAll('\\','/'))
function literal(node,known){
 if(!node)return
 if(ts.isStringLiteralLike(node))return node.text
 if(ts.isIdentifier(node))return known.get(node.text)
 if(ts.isParenthesizedExpression(node))return literal(node.expression,known)
 if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken){
   const a=literal(node.left,known),b=literal(node.right,known)
   if(a!==undefined&&b!==undefined)return a+b
 }
}
export function lint(files,generated={}){
 const errors=[],edges=new Map(),calls=new Map()
 const loop=ts.isIterationStatement
 for(const [file,body] of Object.entries(files)){
   edges.set(file,new Set())
   function fail(code,n){errors.push(file+':'+(n?source.getLineAndCharacterOfPosition(n.getStart(source)).line+1:0)+' '+code)}
   const source=ts.createSourceFile(file,body,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
   if(Object.hasOwn(generated,file)&&body===generated[file])continue
   if(!/^src\/L[0-5]\/.+\.ts$/.test(file)||/generated|vendor|\.d\.ts/i.test(file)||Object.hasOwn(generated,file))fail('untrusted')
   if(body.replace(/\r?\n$/,'').split(/\r?\n/).length>400)fail('LOC')
   if(legacy.test(body))fail('legacy')
   const known=new Map(),globals=new Set(),alias=new Map(),bounds=new Set()
   const scheduler=file==='src/L1/scheduler.ts',storage=file==='src/L0/config-storage.worker.ts'
   function addImport(n,expr){
     const spec=literal(expr,known)
     if(!spec||(!spec.startsWith('.')&&!spec.startsWith('#L'))){fail('dependency',n);return}
     const target=norm((spec.startsWith('#L')?'src/'+spec.slice(1):path.posix.dirname(file)+'/'+spec).replace(/\.js$/,'.ts'))
     if(!Object.hasOwn(files,target)||!target.startsWith('src/L'))fail('dependency',n)
     else{
       edges.get(file).add(target)
       if(target[5]>file[5])fail('upward',n)
       const feature=x=>x.match(/^src\/L4\/(?:features\/)?([^/]+)\//)?.[1]
       if(feature(file)&&feature(target)&&feature(file)!==feature(target))fail('feature',n)
     }
   }
   function nameOf(n){
     return n.name?.getText(source)??(ts.isVariableDeclaration(n.parent)?n.parent.name.getText(source):undefined)
   }
   function walk(n,owner){
     if(ts.isVariableDeclaration(n)&&n.initializer&&ts.isCallExpression(n.initializer)&&n.initializer.expression.getText(source)==='validationSlice')bounds.add(n.name.getText(source))
     if(ts.isParameter(n)&&n.type?.getText(source)==='Bound')bounds.add(n.name.getText(source))
     if(ts.isVariableDeclaration(n)&&n.initializer&&ts.isNewExpression(n.initializer)&&n.initializer.expression.getText(source)==='Bound')bounds.add(n.name.getText(source))
     if(ts.isNumericLiteral(n)||ts.isBigIntLiteral(n))fail('number',n)
     if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer){
       const v=literal(n.initializer,known)
       if(v!==undefined)known.set(n.name.text,v)
       const from=n.initializer.getText(source)
       if(globalName.test(from)||globals.has(from))globals.add(n.name.text)
       if(ts.isIdentifier(n.initializer))alias.set(n.name.text,from)
     }
     if(ts.isIdentifier(n)||ts.isStringLiteralLike(n)||ts.isBinaryExpression(n)||ts.isComputedPropertyName(n)){
       const value=ts.isIdentifier(n)?n.text:literal(ts.isComputedPropertyName(n)?n.expression:n,known)
       if(value!==undefined){
         if(timer.test(value)&&!scheduler)fail('timer',n)
         if(value==='localStorage'&&!storage)fail('storage',n)
         if(/^lecture/i.test(value)&&ts.isIdentifier(n))fail('global',n)
         if(['eval','Function','require','importScripts','Atomics','SharedArrayBuffer'].includes(value))fail('escape',n)
       }
     }
     if(ts.isElementAccessExpression(n)||ts.isPropertyAccessExpression(n)){
       const base=n.expression.getText(source)
       const name=ts.isPropertyAccessExpression(n)?n.name.text:literal(n.argumentExpression,known)
       if(name==='all'||name==='allSettled')fail('unbounded',n)
       if(name==='requestIdleCallback'||name==='scheduler'&&globalName.test(base)){if(!scheduler)fail('timer',n)}
       if(globalName.test(base)||globals.has(base)){
         if(name===undefined||/^lecture/i.test(name))fail('global',n)
         if(ts.isBinaryExpression(n.parent)&&n.parent.left===n)fail('global',n)
       }
       if(storage&&name==='localStorage'&&/document|hotPath|canvas|ink/i.test(body))fail('hot-storage',n)
       if(['push','unshift','splice','forEach','map','filter','reduce','reduceRight','flatMap','some','every','find','sort','while'].includes(name))fail('unbounded',n)
     }
     if(storage&&ts.isIdentifier(n)&&n.text==='localStorage'&&/document|hotPath|canvas|ink/i.test(body))fail('hot-storage',n)
     if(ts.isImportDeclaration(n)||ts.isExportDeclaration(n)&&n.moduleSpecifier)addImport(n,n.moduleSpecifier)
     if(ts.isImportTypeNode(n))addImport(n,n.argument.literal)
     if(ts.isImportEqualsDeclaration(n))fail('dependency',n)
     if(ts.isFunctionLike(n)&&n.body)owner=nameOf(n)??owner
     if(ts.isCallExpression(n)){
       if(n.expression.kind===ts.SyntaxKind.ImportKeyword)addImport(n,n.arguments[0])
       if(ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='then'&&n.arguments.some(a=>ts.isIdentifier(a)&&a.text===owner))fail('recursion',n)
       if(/^Promise\.all(Settled)?$/.test(n.expression.getText(source)))fail('unbounded',n)
       const callee=ts.isIdentifier(n.expression)?n.expression.text:ts.isPropertyAccessExpression(n.expression)&&n.expression.expression.kind===ts.SyntaxKind.ThisKeyword?n.expression.name.text:undefined
       if(owner&&callee){
         const v=alias.get(callee)??callee
         if(!calls.has(file+':'+owner))calls.set(file+':'+owner,new Set())
         calls.get(file+':'+owner).add(file+':'+v)
       }
     }
     if(loop(n,false)){
       const c=n.condition
       const receiver=c?.getText(source).match(/(\w+)\.take\(\)$/)?.[1]
       if(!bounds.has(receiver)||c?.getText(source).includes('Infinity'))fail('loop',n)
       if(!ts.isForStatement(n)||!c||!n.incrementor||!ts.isPostfixUnaryExpression(n.incrementor)||n.incrementor.operator!==ts.SyntaxKind.PlusPlusToken||
         !new RegExp('^'+n.incrementor.operand.getText(source)+'\\s*<\\s*[\\w.]+\\s*&&\\s*\\w+\\.take\\(\\)$').test(c.getText(source)))fail('loop',n)
     }
     if(n.parent===source){
       if(ts.isExpressionStatement(n)||ts.isImportDeclaration(n)&&!n.importClause)fail('effect',n)
       if(ts.isVariableStatement(n)){
         if(!(n.declarationList.flags&ts.NodeFlags.Const))fail('mutable',n)
         for(const d of n.declarationList.declarations){
           const v=d.initializer
           if(v&&!(ts.isIdentifier(v)||ts.isStringLiteralLike(v)||ts.isArrowFunction(v)||ts.isFunctionExpression(v)))fail('effect',n)
         }
       }
     }
     if(ts.isPropertyDeclaration(n)&&n.modifiers?.some(m=>m.kind===ts.SyntaxKind.StaticKeyword))fail('mutable',n)
     if(ts.isClassStaticBlockDeclaration(n))fail('effect',n)
     ts.forEachChild(n,x=>walk(x,owner))
   }
   walk(source)
 }
 function cycles(graph,key){
   const seen=new Set(),stack=new Set()
   function check(id){
      if(stack.has(id)){errors.push(id+' '+key);return}
      if(seen.has(id))return
      stack.add(id);seen.add(id)
      for(const next of graph.get(id)??[])check(next)
      stack.delete(id)
   }
   for(const id of graph.keys())check(id)
 }
 cycles(edges,'cycle');cycles(calls,'recursion')
 return errors
}
export async function check(){
 const generated=await outputs()
 verify(generated)
 const files={}
 for(const name of fs.readdirSync('src',{recursive:true})){
   const file=norm('src/'+name)
   if(fs.statSync(file).isFile())files[file]=fs.readFileSync(file,'utf8')
 }
 const failures=lint(files,generated)
 if(failures.length)throw Error(failures.join('\n'))
 console.log('AST verified',Object.keys(files).length,'source files')
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)await check()
