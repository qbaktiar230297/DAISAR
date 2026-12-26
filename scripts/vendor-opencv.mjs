// Готовит OpenCV.js для сайта: node scripts/vendor-opencv.mjs ПУТЬ_К_opencv.js
// Исходный файл: https://docs.opencv.org/4.13.0/opencv.js. Официальная сборка создаёт обёртки через new Function,
// а Content-Security-Policy сайта это запрещает. Скрипт заменяет эти обёртки обычными функциями (так же собирает
// Emscripten с DYNAMIC_EXECUTION=0) и выносит WebAssembly в отдельный файл. Сами алгоритмы не меняются.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const VERSION = '4.13.0';
const SHA256 = '63366510248adf3a7eddf3e793dd825404efb7df3749f4d6f8557c7fa4ca8aa0';
const out = path.resolve(import.meta.dirname, '../public/vendor/opencv');

const REPLACEMENTS = {
  createNamedFunction: `function createNamedFunction(name,body){name=makeLegalFunctionName(name);return{[name]:function(){"use strict";return body.apply(this,arguments)}}[name]}`,
  makeDynCaller: `function makeDynCaller(dynCall){return function(){return dynCall.apply(null,[rawFunction].concat(Array.prototype.slice.call(arguments)))}}`,
  craftInvokerFunction: `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){
var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}
var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=false;
for(var i=1;i<argTypes.length;++i){if(argTypes[i]!==null&&argTypes[i].destructorFunction===undefined){needsDestructorStack=true;break}}
var returns=argTypes[0].name!=="void";
return createNamedFunction(humanName,function(){
if(arguments.length!==argCount-2){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+(argCount-2)+" args!")}
var destructors=needsDestructorStack?[]:null,wired=[];
if(isClassMethodFunc){wired.push(argTypes[1].toWireType(destructors,this))}
for(var i=0;i<argCount-2;++i){wired.push(argTypes[i+2].toWireType(destructors,arguments[i]))}
var rv=cppInvokerFunc.apply(null,[cppTargetFunc].concat(wired));
if(needsDestructorStack){runDestructors(destructors)}else{for(var i=isClassMethodFunc?1:2,j=0;i<argTypes.length;++i,++j){if(argTypes[i].destructorFunction!==null){argTypes[i].destructorFunction(wired[j])}}}
if(returns){return argTypes[0].fromWireType(rv)}})}`,
  __emval_get_method_caller: `function __emval_get_method_caller(argCount,argTypes){var types=__emval_lookupTypes(argCount,argTypes);var retType=types[0];
return __emval_addMethodCaller(function(handle,name,destructors,args){var values=[],offset=0;
for(var i=1;i<argCount;++i){values.push(types[i].readValueFromPointer(args+offset));offset+=types[i]["argPackAdvance"]}
var rv=handle[name].apply(handle,values);
for(var i=1;i<argCount;++i){if(types[i]["deleteObject"]){types[i].deleteObject(values[i-1])}}
if(!retType.isVoid){return retType.toWireType(destructors,rv)}})}`,
};

/** Границы объявления функции: от слова function до парной закрывающей скобки, с учётом строк. */
function bounds(source, name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0 || source.indexOf(`function ${name}(`, start + 1) >= 0) throw new Error(`Ожидалась одна функция ${name}`);
  let depth = 0, quote = null;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    const c = source[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return [start, i + 1];
  }
  throw new Error(`Не найден конец функции ${name}`);
}

const input = fs.readFileSync(process.argv[2]);
const hash = createHash('sha256').update(input).digest('hex');
if (hash !== SHA256) throw new Error(`Это не opencv.js ${VERSION}: SHA-256 ${hash}`);
let source = input.toString('utf8');

const marker = 'var wasmBinaryFile="data:application/octet-stream;base64,';
const from = source.indexOf(marker), to = source.indexOf('"', from + marker.length);
if (from < 0) throw new Error('В файле нет встроенного WebAssembly');
const wasm = Buffer.from(source.slice(from + marker.length, to), 'base64');
source = `${source.slice(0, from)}var wasmBinaryFile="opencv.wasm"${source.slice(to + 1)}`;
for (const [name, code] of Object.entries(REPLACEMENTS)) {
  const [start, end] = bounds(source, name);
  source = source.slice(0, start) + code + source.slice(end);
}
if (/new Function\(|new_\(Function/.test(source)) throw new Error('Остался вызов new Function');

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'opencv.wasm'), wasm);
fs.writeFileSync(path.join(out, 'opencv.js'), `/* OpenCV.js ${VERSION}, Apache-2.0, https://docs.opencv.org/${VERSION}/opencv.js
   Изменено для DAISAR скриптом scripts/vendor-opencv.mjs: без new Function, WebAssembly в opencv.wasm. */\n${source}`);
console.log(`Готово: ${out}, wasm ${(wasm.length / 1048576).toFixed(1)} МБ, js ${(source.length / 1024).toFixed(0)} КБ`);
