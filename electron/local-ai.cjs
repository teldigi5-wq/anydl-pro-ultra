'use strict';
const http = require('node:http');

const PROVIDERS = Object.freeze({
  ollama: Object.freeze({ port:11434, list:'/api/tags', chat:'/api/chat' }),
  lmstudio: Object.freeze({ port:1234, list:'/v1/models', chat:'/v1/chat/completions' })
});
const isLocalProvider = id => Object.prototype.hasOwnProperty.call(PROVIDERS, id);
const safeModel = name => typeof name === 'string' && name.length > 0 && name.length <= 256 &&
  /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(name) && !/(?:^|[-:/])cloud(?:$|[-:/])/i.test(name);
const MAX_RESPONSE = 2 * 1024 * 1024;

function createLocalClient(request = http.request) {
  let generating = false;
  function json(provider, endpoint, body, timeoutMs) {
    if (!isLocalProvider(provider)) return Promise.reject(new Error('Unsupported local AI provider.'));
    const config = PROVIDERS[provider];
    if (endpoint !== config.list && endpoint !== config.chat) return Promise.reject(new Error('Unsupported local AI operation.'));
    return new Promise((resolve,reject) => {
      const encoded = body === undefined ? null : JSON.stringify(body);
      // Literal IPv4 loopback only: no user-supplied host, proxy, redirects or cloud credentials.
      const req = request({ hostname:'127.0.0.1', family:4, port:config.port, path:endpoint,
        method:encoded === null ? 'GET' : 'POST', agent:false,
        headers: encoded === null ? {Accept:'application/json'} : {
          Accept:'application/json','Content-Type':'application/json','Content-Length':Buffer.byteLength(encoded)
        } }, res => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error('Local AI server returned HTTP ' + res.statusCode + '. Check the selected model and local server settings.'));
          return;
        }
        let size = 0;
        const chunks = [];
        res.on('data', chunk => {
          size += chunk.length;
          if (size > MAX_RESPONSE) { req.destroy(new Error('Local AI response exceeds 2 MiB.')); return; }
          chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('aborted', () => reject(new Error('Local AI response was interrupted.')));
        res.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
          catch { reject(new Error('Local AI returned invalid JSON.')); }
        });
      });
      const timer = setTimeout(() => req.destroy(new Error('Local AI request timed out. Try a smaller model or check the local server.')), timeoutMs);
      timer.unref?.();
      req.on('error', error => {
        reject(error.code === 'ECONNREFUSED' ? new Error('Local AI server is not running at 127.0.0.1:' + config.port + '.') : error);
      });
      req.on('close', () => clearTimeout(timer));
      req.end(encoded === null ? undefined : encoded);
    });
  }
  async function listModels(provider) {
    if (!isLocalProvider(provider)) throw new Error('Select a local AI provider.');
    const parsed = await json(provider, PROVIDERS[provider].list, undefined, 5000);
    const rows = provider === 'ollama' ? parsed.models : parsed.data;
    if (!Array.isArray(rows)) throw new Error('Invalid local model list.');
    return [...new Set(rows.filter(row => row && !row.remote_host && !row.remote_model)
      .map(row => provider === 'ollama' ? row.name || row.model : row.id).filter(safeModel))].slice(0, 200);
  }
  async function chat(provider, model, system, userMessage, maxTokens, structured = false) {
    if (!isLocalProvider(provider) || !safeModel(model)) throw new Error('Select an installed local model (cloud models are not supported here).');
    if (generating) throw new Error('Local AI is already generating a response. Please wait.');
    if (typeof userMessage !== 'string' || userMessage.length > 20000) throw new Error('Local AI input exceeds the permitted size.');
    generating = true;
    try {
      const models = await listModels(provider);
      if (!models.includes(model)) throw new Error('Selected model is not available locally. Refresh models in Settings.');
      const messages = [{role:'system',content:system},{role:'user',content:userMessage}];
      const limit = Math.max(1, Math.min(4096, Math.floor(maxTokens) || 500));
      const body = provider === 'ollama' ? {
        model, messages, stream:false, options:{num_predict:limit,temperature:0.1}, ...(structured ? {format:'json'} : {})
      } : {model,messages,stream:false,max_tokens:limit,temperature:0.1,...(structured ? {response_format:{type:'json_object'}} : {})};
      const parsed = await json(provider, PROVIDERS[provider].chat, body, 180000);
      const value = provider === 'ollama' ? parsed.message?.content : parsed.choices?.[0]?.message?.content;
      if (typeof value !== 'string' || !value.trim()) throw new Error('Local model returned no text.');
      return value.trim();
    } finally { generating = false; }
  }
  return {listModels,chat};
}
module.exports = { isLocalProvider, safeModel, createLocalClient, localClient:createLocalClient() };
