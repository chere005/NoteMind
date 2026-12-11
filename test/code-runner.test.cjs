const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const runner=require('../src/main/code-runner.cjs');
const scratch=async t=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-code-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;};
const programs={
 c:['hello.c','#include <stdio.h>\n#include <math.h>\nint main(void){printf("c %d\\n",(int)sqrt(49.0));return 0;}\n','c 7'],
 cpp:['hello.cpp','#include <iostream>\n#include <vector>\nint main(){std::vector<int> v{1,2,3};int s=0;for(int x:v)s+=x;std::cout<<"cpp "<<s<<"\\n";}\n','cpp 6'],
 rust:['hello.rs','fn main(){let v:Vec<i32>=vec![4,5];println!("rust {}",v.iter().sum::<i32>());}\n','rust 9'],
 python:['hello.py','print("python", 2+3)\n','python 5'],
};
for(const [id,[name,source,expected]] of Object.entries(programs))test(id+' runs a saved file in its own folder',async t=>{
 const dir=await scratch(t),file=path.join(dir,name);await fs.writeFile(file,source);const seen=[];
 const result=await runner.runCode(file,{userData:dir,onOutput:text=>seen.push(text)});
 if(result.code===null)return t.skip(result.output);
 assert.equal(result.code,0,result.output);assert.match(result.output,new RegExp(expected));assert.match(seen.join(''),new RegExp(expected),'output streams while it runs');
 assert.deepEqual((await fs.readdir(dir)).sort(),[name],'the build stays out of the file\'s folder');
});
test('a build error is reported and nothing runs',async t=>{
 const dir=await scratch(t),file=path.join(dir,'broken.c');await fs.writeFile(file,'int main(void){ return nope; }\n');
 const result=await runner.runCode(file,{userData:dir});if(result.code===null)return t.skip(result.output);
 assert.notEqual(result.code,0);assert.match(result.output,/Build failed/);
});
test('only code files run; headers open but do not run',async()=>{
 await assert.rejects(runner.runCode('/tmp/x.md'),/\.py, \.c, \.cpp or \.rs/);await assert.rejects(runner.runCode('/tmp/x.h'),/\.py, \.c/);
 for(const [file,id] of [['a.py','python'],['a.c','c'],['a.CPP','cpp'],['a.cc','cpp'],['a.rs','rust'],['a.h',null]])assert.equal(runner.languageOf(file)?.id??null,id,file);
 for(const ext of ['.c','.h','.cpp','.hpp','.rs'])assert.ok(runner.CODE_EXTENSIONS.includes(ext));
});
test('environments: a chosen command is kept, the old python.json is read, Default removes it',async t=>{
 const dir=await scratch(t);await fs.writeFile(path.join(dir,'python.json'),JSON.stringify({executable:'/opt/py/bin/python3'}));
 assert.deepEqual(await runner.readEnvironments(dir),{python:'/opt/py/bin/python3'});
 await runner.writeEnvironment(dir,'rust','/x/rustc');assert.equal((await runner.readEnvironments(dir)).rust,'/x/rustc');
 await runner.writeEnvironment(dir,'rust',null);assert.equal((await runner.readEnvironments(dir)).rust,undefined);
 await assert.rejects(runner.writeEnvironment(dir,'cobol','/x'),/Unknown language/);
});
test('detect lists every language with its command and an install route',async t=>{
 const dir=await scratch(t),found=await runner.detect(dir);
 assert.deepEqual(found.map(e=>e.id),['python','c','cpp','rust']);
 for(const env of found){assert.equal(typeof env.command,'string');assert.ok(env.install.url||env.install.xcode,env.id);}
});
