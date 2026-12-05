// 직원이 실행 중에 자기 단계를 먼저 "완료"로 닫은 뒤 실행이 끝나면,
// 그 결과가 다음 직원의 단계에 들어가고 그 단계까지 닫히던 버그 (2026-12-05 t108: Claude Code 결과가 Codex 단계를 닫음).
// 실행: node --test qa/stale-step-run-end.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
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

async function startServer(env) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aihq-stale-step-'));
  // 실행 중에 보고 도구로 자기 단계(s1)를 결과 없이 먼저 "완료"로 닫고, 잠시 뒤 실제 결과를 출력하고 끝나는 직원 (t108 의 Claude Code)
  const early = path.join(dir, 'early-step-agent.mjs');
  fs.writeFileSync(early, `#!/usr/bin/env node
const prompt = process.argv[process.argv.length - 1] || '';
const id = (prompt.match(/할 일 (t\\d+)/) || [])[1];
const r = await fetch(process.env.AIHQ_URL + '/api/agent/tasks/' + id + '/steps/s1/status', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ-Agent': '1', 'User-Agent': 'aihq-cli/1' }, body: JSON.stringify({ from: process.env.HQ_EMPLOYEE, status: 'done' }) });
console.error('step report', r.status);
await new Promise((res) => setTimeout(res, 800));
console.log('## 홍보 계획\\n- 4주 계획과 채널별 초안을 만들었습니다.');
`);
  fs.chmodSync(early, 0o755);
  const bins = { AIHQ_CLAUDE_BIN: STUB, AIHQ_CODEX_BIN: STUB, AIHQ_AGY_BIN: STUB, AIHQ_GEMINI_BIN: STUB, AIHQ_OPENCODE_BIN: STUB };
  for (const [k, v] of Object.entries(env)) bins[k] = v === 'EARLY' ? early : v;
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    env: {
      ...process.env, AIHQ_PORT: String(port), AIHQ_DATA_DIR: dir, AIHQ_WORKSPACES: path.join(dir, 'ws'), AIHQ_SEED: 'example', AIHQ_DISPATCH: '0',
      AIHQ_AUTOMATIONS: path.join(dir, 'none.json'), ...bins,
      AIHQ_OLLAMA_URL: 'http://127.0.0.1:9', AIHQ_LMSTUDIO_URL: 'http://127.0.0.1:9', AIHQ_TEST_RAM_PCT: '50', AIHQ_NO_NOTIFY: '1', AIHQ_NO_CAFFEINATE: '1', AIHQ_NO_BROWSER_PROBE: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${base}/api/state`); if (r.ok) break; } catch { /* 대기 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const secret = fs.readFileSync(path.join(dir, '.human-session'), 'utf8').trim();
  const ui = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Origin: base, 'Sec-Fetch-Site': 'same-origin', 'X-HQ-UI': '1', Cookie: `hq_human=${secret}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const stop = async () => {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('close', r));
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { ui, stop };
}


test('먼저 닫힌 단계의 실행 결과는 자기 단계에만 붙고, 다음 직원의 단계는 건드리지 않는다', async (t) => {
  const srv = await startServer({ AIHQ_CLAUDE_BIN: 'EARLY' });
  t.after(srv.stop);
  assert.equal((await srv.ui('PATCH', '/api/ui/employees/claude', { runMode: 'auto' })).status, 200);
  // 다음 단계 직원은 자동 실행을 꺼 둔다: 이번 확인은 앞 직원의 실행 끝 처리만 본다
  assert.equal((await srv.ui('PATCH', '/api/ui/employees/codex', { runMode: 'off' })).status, 200);
  const made = await srv.ui('POST', '/api/ui/tasks', { title: '서비스 홍보 시험', assignee: 'jay' });
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '홍보 계획', assignee: 'claude' })).status, 200);
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '초안 검수', assignee: 'codex' })).status, 200);
  const run = await srv.ui('POST', `/api/ui/tasks/${id}/run`, {});
  assert.ok([200, 409].includes(run.status), JSON.stringify(run.body));
  let task = null;
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const st = (await srv.ui('GET', '/api/state')).body.data;
    task = st.tasks.find((x) => x.id === id);
    const busy = (st.working || []).some((w) => w.taskId === id && w.emp === 'claude');
    if (task?.steps?.[0]?.status === '완료' && task.lastRunAt && !busy && i > 3) break;
  }
  const [s1, s2] = task.steps;
  assert.equal(s1.status, '완료', JSON.stringify(task.history?.slice(-5)));
  assert.match(String(s1.output), /홍보 계획/, `1단계에 결과가 붙지 않음: ${JSON.stringify(s1)}`);
  assert.notEqual(s2.status, '완료', `다음 직원의 단계가 앞 직원 결과로 닫힘: ${JSON.stringify(s2)}`);
  assert.doesNotMatch(String(s2.output || ''), /홍보 계획/);
  assert.notEqual(task.status, '완료');
});

test('다음 직원이 이미 일하는 중이어도 그 단계는 그 직원의 결과로 닫힌다', async (t) => {
  const srv = await startServer({ AIHQ_CLAUDE_BIN: 'EARLY' });
  t.after(srv.stop);
  for (const id of ['claude', 'codex']) assert.equal((await srv.ui('PATCH', `/api/ui/employees/${id}`, { runMode: 'auto' })).status, 200);
  const made = await srv.ui('POST', '/api/ui/tasks', { title: '서비스 홍보 시험', assignee: 'jay' });
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '홍보 계획', assignee: 'claude' })).status, 200);
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '초안 검수', assignee: 'codex' })).status, 200);
  const run = await srv.ui('POST', `/api/ui/tasks/${id}/run`, {});
  assert.ok([200, 409].includes(run.status), JSON.stringify(run.body));
  let task = null;
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const st = (await srv.ui('GET', '/api/state')).body.data;
    task = st.tasks.find((x) => x.id === id);
    const busy = (st.working || []).some((w) => w.taskId === id);
    if (task?.status === '완료' && !busy && i > 3) break;
  }
  const [s1, s2] = task.steps;
  assert.match(String(s1.output), /홍보 계획/, JSON.stringify(s1));
  assert.equal(s2.status, '완료', JSON.stringify(task.history?.slice(-6)));
  assert.equal(s2.doneBy, 'codex', `다음 단계를 앞 직원이 닫음: ${JSON.stringify(s2)}`);
  assert.doesNotMatch(String(s2.output || ''), /홍보 계획/);
});
