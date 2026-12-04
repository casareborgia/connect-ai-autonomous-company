// LM Studio 목록에 음성(TTS)·임베딩 모델이 먼저 나와도 HQ 가 글로 답하는 모델을 고르는지
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { isChatModelId, pickLmStudioModel } from '../lib/util.mjs';

const IDS = [
  'qwen3-tts-12hz-1.7b-voicedesign',
  'qwen3-tts-12hz-0.6b-base',
  'qwen3.5-4b-uncensored-hauhaucs-aggressive',
  'google/gemma-4-e4b',
  'text-embedding-nomic-embed-text-v1.5',
];
const localEmp = { id: 'e14', engine: 'local', model: 'lmstudio:google/gemma-4-e4b' };

test('음성·받아쓰기·임베딩 모델은 대화 모델이 아니다', () => {
  for (const id of ['qwen3-tts-12hz-0.6b-base', 'whisper-large-v3', 'text-embedding-nomic-embed-text-v1.5', 'bge-reranker-v2']) assert.equal(isChatModelId(id), false, id);
  for (const id of ['google/gemma-4-e4b', 'qwen3.5-4b-uncensored-hauhaucs-aggressive', 'llama-3.1-8b-instruct']) assert.equal(isChatModelId(id), true, id);
  assert.equal(isChatModelId(''), false);
});

test('고르는 순서: 환경변수 > 로컬 직원 모델 > 첫 대화 모델', () => {
  assert.equal(pickLmStudioModel(IDS, [localEmp], 'qwen3.5-4b-uncensored-hauhaucs-aggressive'), 'qwen3.5-4b-uncensored-hauhaucs-aggressive');
  assert.equal(pickLmStudioModel(IDS, [localEmp], ''), 'google/gemma-4-e4b');
  assert.equal(pickLmStudioModel(IDS, [], ''), 'qwen3.5-4b-uncensored-hauhaucs-aggressive');
});

test('없는 모델 지정이나 음성 모델 지정은 무시한다', () => {
  assert.equal(pickLmStudioModel(IDS, [localEmp], 'no-such-model'), 'google/gemma-4-e4b');
  assert.equal(pickLmStudioModel(IDS, [], 'qwen3-tts-12hz-0.6b-base'), 'qwen3.5-4b-uncensored-hauhaucs-aggressive');
  assert.equal(pickLmStudioModel(IDS, [{ engine: 'local', model: 'lmstudio:qwen3-tts-12hz-0.6b-base' }], ''), 'qwen3.5-4b-uncensored-hauhaucs-aggressive');
  assert.equal(pickLmStudioModel(IDS, [{ engine: 'claude', model: 'lmstudio:google/gemma-4-e4b' }], ''), 'qwen3.5-4b-uncensored-hauhaucs-aggressive');
});

test('대화 모델이 하나도 없으면 null', () => {
  assert.equal(pickLmStudioModel(['qwen3-tts-12hz-0.6b-base', 'text-embedding-x'], [localEmp], ''), null);
  assert.equal(pickLmStudioModel(undefined, undefined, ''), null);
});

// 가짜 LM Studio 서버로 실제 경로(말로 적기 · 모델 목록)를 확인한다. Ollama 는 닫힌 포트.
let server;
const asked = [];
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: IDS.map((id) => ({ id })) }));
      if (req.url === '/v1/chat/completions') {
        const model = JSON.parse(body).model;
        asked.push(model);
        if (!isChatModelId(model)) { res.statusCode = 400; return res.end(JSON.stringify({ error: 'not a chat model' })); }
        return res.end(JSON.stringify({ choices: [{ message: { content: '{"human":[],"ai":[{"title":"자료 요약","time":null,"employee":"e14","needsApproval":false}]}' } }] }));
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.AIHQ_LMSTUDIO_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.AIHQ_OLLAMA_URL = 'http://127.0.0.1:9';
  delete process.env.AIHQ_LMSTUDIO_MODEL;
});
after(() => server?.close());

test('말로 적기는 음성 모델이 아니라 로컬 직원의 모델로 LM Studio 에 묻는다', async () => {
  const { splitUtterance } = await import('../lib/llm.mjs');
  const out = await splitUtterance('자료 요약해줘', [localEmp], '2026-12-04');
  assert.deepEqual(asked, ['google/gemma-4-e4b']);
  assert.equal(out.engine, '로컬 AI · LM Studio google/gemma-4-e4b');
  assert.equal(out.ai[0].employee, 'e14');
});

test('직원 모델 고르기 목록에 음성·임베딩 모델이 나오지 않는다', async () => {
  const { listLocalModels } = await import('../lib/agents.mjs');
  const ids = (await listLocalModels()).map((m) => m.id);
  assert.deepEqual(ids, ['lmstudio:qwen3.5-4b-uncensored-hauhaucs-aggressive', 'lmstudio:google/gemma-4-e4b']);
});
