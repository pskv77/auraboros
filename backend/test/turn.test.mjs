import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {parseResult,runTurn} from '../turn.mjs';

test('invalid plans and invalid quiz answers are rejected',()=>{
  assert.throws(()=>parseResult('{"title":"x","lessons":[]}','plan'));
  assert.throws(()=>parseResult(JSON.stringify({text:'x',quiz:{question:'x',options:['a','b'],correct:8,explanation:'x'}}),'lesson'));
  assert.equal(parseResult('Обычный ответ','lesson').text,'Обычный ответ');
});

test('real Pi SDK streams from a local fixture and has no coding tools',async()=>{
  let requestBody;
  let calls=0;
  const response=JSON.stringify({title:'Шаг',text:'Настоящий поток через Pi SDK.',complete:false,quiz:{question:'Что проверяем?',options:['Поток','Файлы'],correct:0,explanation:'Проверяем транспорт.'}});
  const server=createServer((req,res)=>{
    let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{
      requestBody=JSON.parse(body);
      calls++;
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      for(const part of [response.slice(0,60),response.slice(60)]) res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',choices:[{index:0,delta:{content:part},finish_reason:null}]})+'\n\n');
      res.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\n');
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const cwd=await mkdtemp(join(resolve('..','smoke-output'),'pi-test-'));
  try {
    const credentials={async read(){},async list(){return []},async modify(){},async delete(){}};
    const runtime=await ModelRuntime.create({credentials,refreshOnCreate:false,modelsPath:null});
    runtime.registerProvider('fixture',{baseUrl:`http://127.0.0.1:${server.address().port}/v1`,api:'openai-completions',apiKey:'fixture-not-a-real-key',models:[{id:'fixture',name:'Local fixture',api:'openai-completions',reasoning:false,input:['text'],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:32000,maxTokens:3000}]});
    const deltas=[];
    const result=await runTurn({runtime,model:runtime.getModel('fixture','fixture'),kind:'lesson',prompt:'Проверка',system:'Верни JSON.',cwd,onDelta:text=>deltas.push(text),onSession:session=>assert.deepEqual(session.getActiveToolNames(),[])});
    assert.equal(result.text,'Настоящий поток через Pi SDK.');
    assert.equal(result.quiz.correct,0);
    assert.ok(deltas.some(text=>text.includes('Поток')||text.includes('поток')));
    assert.ok(!requestBody.tools || requestBody.tools.length===0);
    await assert.rejects(runTurn({runtime,model:runtime.getModel('fixture','fixture'),kind:'lesson',prompt:'Cancelled',system:'Test',cwd,isCancelled:()=>true}),/остановлен/);
    assert.equal(calls,1,'Cancellation before inference must not send a request');
  }finally{
    await new Promise(resolve=>server.close(resolve));
    assert.ok(cwd.startsWith(resolve('..','smoke-output')+ '\\'));
    await rm(cwd,{recursive:true,force:true});
  }
});
