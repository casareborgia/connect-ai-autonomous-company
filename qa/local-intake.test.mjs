// 비공개·로컬 전용 지시는 자동 배분에서도 로컬 AI 직원에게 가고, 여러 직원(클라우드 포함)에게 쪼개지지 않는다.
// 진짜 CLI 대신 가짜 에이전트, 진짜 LM Studio 대신 가짜 서버를 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUB = path.join(ROOT, 'qa', 'stub-agent.mjs');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

async function fakeLmStudio(seen = []) {
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/v1/chat/completions') seen.push(body);
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'fake-chat' }] }));
      if (req.url === '/v1/chat/completions') return res.end(JSON.stringify({ choices: [{ message: { content: '정리했습니다.' } }] }));
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return srv;
}

async function startServer(lmUrl, ramPct = 78, extraEnv = {}) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aihq-local-'));
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    env: {
      ...process.env, AIHQ_PORT: String(port), AIHQ_DATA_DIR: dir, AIHQ_WORKSPACES: path.join(dir, 'ws'), AIHQ_SEED: 'example', AIHQ_DISPATCH: '0',
      AIHQ_AUTOMATIONS: path.join(dir, 'none.json'), AIHQ_CLAUDE_BIN: STUB, AIHQ_CODEX_BIN: STUB, AIHQ_AGY_BIN: STUB, AIHQ_GEMINI_BIN: STUB, AIHQ_OPENCODE_BIN: STUB,
      AIHQ_OLLAMA_URL: 'http://127.0.0.1:9', AIHQ_LMSTUDIO_URL: lmUrl, AIHQ_TEST_RAM_PCT: String(ramPct), AIHQ_NO_NOTIFY: '1', AIHQ_NO_CAFFEINATE: '1', AIHQ_NO_BROWSER_PROBE: '1', ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${base}/api/state`); if (r.ok) break; } catch { /* 대기 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const secret = fs.readFileSync(path.join(dir, '.human-session'), 'utf8').trim();
  const token = fs.readFileSync(path.join(dir, '.intake-token'), 'utf8').trim();
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const stop = async () => {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('close', r));
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return {
    stop,
    intake: (method, p, body) => call(method, p, body, { 'X-AIHQ-Intake-Token': token }),
    ui: (method, p, body) => call(method, p, body, { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'X-HQ-UI': '1', Cookie: `hq_human=${secret}` }),
  };
}

test('비공개·로컬 전용 지시의 자동 배분', async (t) => {
  const lm = await fakeLmStudio();
  t.after(() => lm.close());
  const srv = await startServer(`http://127.0.0.1:${lm.address().port}`);
  t.after(srv.stop);

  const patched = await srv.ui('PATCH', '/api/ui/employees/gemma', { model: 'lmstudio:fake-chat', runMode: 'auto' });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  // 시험 서버는 자동 켜기를 하지 않으니 클라우드 직원도 켜 둔다 (실제 실행은 가짜 에이전트)
  for (const id of ['claude', 'codex']) assert.equal((await srv.ui('PATCH', `/api/ui/employees/${id}`, { runMode: 'auto' })).status, 200);
  const state = (await srv.ui('GET', '/api/state')).body.data;
  const locals = state.employees.filter((e) => e.engine === 'local').map((e) => e.id);
  const engineOf = (id) => state.employees.find((e) => e.id === id)?.engine;

  const delegate = async (text) => {
    const r = await srv.intake('POST', '/api/intake/delegate', { text });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data || r.body;
  };

  await t.test('"오프라인" 번역은 로컬 직원이 맡는다', async () => {
    const r = await delegate('오프라인으로 이 문장 영어로 번역해줘 이번 주 영상은 금요일에 올립니다');
    assert.ok(locals.includes(r.assignee), `담당: ${r.assignee}`);
  });

  await t.test('여러 절로 된 비공개 문서 지시도 쪼개지 않고 로컬 직원 한 명이 맡는다', async () => {
    const r = await delegate('비공개 문서 정리해줘: 예산은 줄이고 일정은 그대로 두기로 함, 다음 상담은 미정');
    assert.ok(locals.includes(r.assignee), `담당: ${r.assignee}`);
    const stepOwners = (r.steps || []).map((s) => s.assignee).filter(Boolean);
    assert.ok(stepOwners.every((id) => engineOf(id) === 'local'), `단계 담당: ${stepOwners.join(', ')}`);
  });

  await t.test('클라우드 일인 "유튜브 영상 비공개 전환"은 로컬로 묶지 않는다', async () => {
    const r = await delegate('유튜브 영상 비공개로 바꿔줘');
    assert.ok(!locals.includes(r.assignee), `담당: ${r.assignee}`);
  });
});

test('맥 과부하(RAM 90%)에서 첫 단계가 로컬 직원인 여러 문장 지시도 바로 답한다', async (t) => {
  const lm = await fakeLmStudio();
  t.after(() => lm.close());
  const srv = await startServer(`http://127.0.0.1:${lm.address().port}`, 90);
  t.after(srv.stop);
  assert.equal((await srv.ui('PATCH', '/api/ui/employees/gemma', { model: 'lmstudio:fake-chat', runMode: 'auto' })).status, 200);
  for (const id of ['claude', 'codex']) assert.equal((await srv.ui('PATCH', `/api/ui/employees/${id}`, { runMode: 'auto' })).status, 200);
  const state = (await srv.ui('GET', '/api/state')).body.data;
  const engineOf = (id) => state.employees.find((e) => e.id === id)?.engine;

  const started = Date.now();
  const r = await srv.intake('POST', '/api/intake/delegate', { text: '경쟁 채널 세 곳 정리하고, 다음 주 영상 주제 다섯 개 뽑아줘' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(Date.now() - started < 5000, `응답까지 ${Date.now() - started}ms`);

  // 과부하라 첫 단계의 로컬 직원 몫은 클라우드 직원이 넘겨받는다 (단계 담당도 함께 바뀐다)
  const task = (await srv.ui('GET', '/api/state')).body.data.tasks.find((x) => x.id === (r.body.data || r.body).id);
  const first = (task.steps || [])[0];
  assert.ok(first, '단계가 있어야 함');
  assert.notEqual(engineOf(first.assignee), 'local', `첫 단계 담당: ${first.assignee}`);
});

test('로컬 직원 단계는 앞 단계가 남긴 보고서 파일 내용을 받아서 일한다', async (t) => {
  const seen = [];
  const lm = await fakeLmStudio(seen);
  t.after(() => lm.close());
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aihq-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const report = path.join(home, 'listen-2026-12-05.md');
  fs.writeFileSync(report, '# Listening report\n- 보고서에만 있는 문장: 픽셀아트 사무실 글이 반응 좋음\n');
  const srv = await startServer(`http://127.0.0.1:${lm.address().port}`, 60, { HOME: home });
  t.after(srv.stop);
  assert.equal((await srv.ui('PATCH', '/api/ui/employees/gemma', { model: 'lmstudio:fake-chat', runMode: 'auto' })).status, 200);

  const made = await srv.ui('POST', '/api/ui/tasks', { title: '리스닝 요약 시험', assignee: 'jay' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '리스닝 수집', assignee: 'jay' })).status, 200);
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '세 줄 요약', assignee: 'gemma' })).status, 200);
  const done1 = await srv.ui('PATCH', `/api/ui/tasks/${id}/steps/s1`, { status: '완료', output: `X 25건을 모았습니다. 리포트: ${report} / 내 X: 조회 501회` });
  assert.equal(done1.status, 200, JSON.stringify(done1.body));

  const run = await srv.ui('POST', `/api/ui/tasks/${id}/run`, {});
  assert.equal(run.status, 200, JSON.stringify(run.body));
  for (let i = 0; i < 50 && !seen.some((b) => b.includes('픽셀아트 사무실')); i++) await new Promise((r) => setTimeout(r, 100));
  const prompt = seen.find((b) => b.includes('세 줄 요약')) || seen.join('\n');
  assert.match(prompt, /픽셀아트 사무실 글이 반응 좋음/, '보고서 내용이 로컬 모델 요청에 없음');
  assert.match(prompt, /report_data/);
});
