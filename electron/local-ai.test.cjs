'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createLocalClient, safeModel, isLocalProvider } = require('./local-ai.cjs');
const { normalizeIntent } = require('./aiAgent.cjs');

async function fixture(t, handler) {
  const seen = [];
  const server = http.createServer((req,res) => {
    let raw='';
    req.on('data', data=>raw+=data);
    req.on('end',()=>handler(req,res,raw && JSON.parse(raw)));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  // Redirect only the test transport to an ephemeral fixture, checking the
  // production client's original endpoint and headers before doing so.
  const client = createLocalClient((options,cb)=>{
    seen.push(options);
    assert.equal(options.hostname,'127.0.0.1');
    assert.ok([11434,1234].includes(options.port));
    assert.equal(options.headers.Authorization,undefined);
    return http.request({...options,port:server.address().port},cb);
  });
  return {client,seen};
}
const reply = (res,json) => res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(json));
test('Ollama discovers installed non-cloud models and uses native nonstreaming structured chat',async t=>{
  const {client,seen} = await fixture(t,(req,res,body)=>{
    if(req.url==='/api/tags') return reply(res,{models:[{name:'tiny:latest'},{name:'big:cloud'},{name:'alias:latest',remote_host:'https://example.com'}]});
    assert.equal(req.url,'/api/chat');assert.equal(body.model,'tiny:latest');assert.equal(body.stream,false);assert.equal(body.format,'json');assert.equal(body.messages[1].content,'test');
    reply(res,{message:{content:'{"ok":true}'}});
  });
  assert.deepEqual(await client.listModels('ollama'),['tiny:latest']);
  assert.equal(await client.chat('ollama','tiny:latest','system','test',80,true),'{"ok":true}');
  assert.ok(seen.every(x=>x.port===11434));
});
test('LM Studio uses OpenAI-compatible model listing and chat',async t=>{
  const {client,seen}=await fixture(t,(req,res,body)=>{
    if(req.url==='/v1/models')return reply(res,{data:[{id:'local/model'},{id:'local/model'}]});
    assert.equal(req.url,'/v1/chat/completions');assert.equal(body.model,'local/model');assert.equal(body.max_tokens,100);assert.equal(body.stream,false);
    reply(res,{choices:[{message:{content:'Response'}}]});
  });
  assert.deepEqual(await client.listModels('lmstudio'),['local/model']);
  assert.equal(await client.chat('lmstudio','local/model','system','test',100),'Response');
  assert.ok(seen.every(x=>x.port===1234));
});
test('rejects cloud providers, unknown models and redirects without sending prompts',async t=>{
  const {client,seen}=await fixture(t,(req,res)=>{
    if(req.url==='/api/tags') return reply(res,{models:[{name:'tiny:latest'}]});
    res.writeHead(302,{Location:'https://example.com/'}).end();
  });
  assert.equal(isLocalProvider('constructor'),false);assert.equal(safeModel('gpt-oss:120b-cloud'),false);
  await assert.rejects(client.chat('ollama','foo:cloud','system','private',20),/cloud/);
  await assert.rejects(client.chat('ollama','not-installed','system','private',20),/not available/);
  await assert.rejects(client.chat('ollama','tiny:latest','system','private',20),/302/);
  assert.deepEqual(seen.map(x=>x.path),['/api/tags','/api/tags','/api/chat']);
});
test('AI output cannot invent a URL or inject arbitrary download flags',()=>{
  const instruction='Download https://example.com/video in 720p';
  const result=normalizeIntent({url:'https://elsewhere.example/',resolutionHint:'--help',crf:200,audioOnly:'true',subtitleLanguages:['en','--help','en','si'],reasoning:'ok'},instruction);
  assert.equal(result.url,null);assert.equal(result.resolutionHint,null);assert.equal(result.crf,32);assert.equal(result.audioOnly,false);
  assert.deepEqual(result.subtitleLanguages,['en','si']);
  assert.equal(normalizeIntent({url:'https://example.com/video'},instruction).url,'https://example.com/video');
});
