// AI 직원이 결과 없이 끝났는데 "완료"로 기록되던 버그.
// 1) Antigravity 가 권한에 막혀 "no output produced" 만 남긴 경우
// 2) "조회하고 있습니다. 잠시 후 이어서 확인하겠습니다" 같은 진행 안내만 남기고 끝난 경우
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { verifyRunOutcome } from '../lib/harness.mjs';

const AGY_DENIED = 'jetski: no output produced — a tool required the "write_file" permission that headless mode cannot prompt for, so it was auto-denied. Add an allow-rule under permissions.allow in settings.json (e.g. write_file(<target>)). Alternatively, re-run with --dangerously-skip-permissions to auto-approve all tools.';
const PROGRESS_ONLY = [
  'ELDO 브라우저로 유튜브 벤치마킹 대상 채널들의 최신 영상 및 쇼츠 데이터를 조회하고 있습니다. 잠시 후 결과를 이어서 확인하겠습니다.',
  'X, 스레드 및 유튜브 검색 결과를 ELDO 브라우저로 추가 조회하고 있습니다. 완료되는 대로 분석을 이어가겠습니다.',
  '스레드와 유튜브(이번 주 조회수 순) 벤치마킹 대상 계정과 인기 콘텐츠 세부 정보를 조회하고 있습니다. 잠시 후 정리하겠습니다.',
].join('\n');
const REAL_REPORT = `[벤치마킹 비교 보고]
### 1. 벤치마킹 계정
- **1분역사** (https://www.youtube.com/@1min_history) — 빠른 컷 편집
### 2. 잘된 것
1. 스레드 편당 조회 19→50
### 3. 다음 주에 바꿀 것
1. 첫 3초에 질문 훅을 넣겠습니다.`;
const LOCAL_SUMMARY = `에헴! 소인 장영실, 바쁘신 대표님의 시간을 아껴드리겠습니다.

**핵심 세 줄 요약**
1. AI 자동화 스킬 공개에 반응이 컸습니다.
2. Claude Code 고급 노하우 공유가 늘었습니다.
3. 수익화 관점 글이 늘었습니다.`;

test('권한에 막혀 출력이 없다는 CLI 메시지는 막힘으로 본다', () => {
  const v = verifyRunOutcome({ output: AGY_DENIED, ok: true, code: 0 });
  assert.equal(v.passed, false);
  assert.equal(v.blocked, true);
});

test('진행 안내만 남기고 끝난 답은 "말로만 약속"으로 본다 (길어도)', () => {
  const v = verifyRunOutcome({ output: PROGRESS_ONLY, ok: true, code: 0 });
  assert.equal(v.passed, false);
  assert.ok(v.issues.some((i) => i.code === 'lazy_promise'), JSON.stringify(v.issues));
  assert.equal(v.retryable, true);
});

test('실제 결과가 있는 답은 그대로 통과한다 (끝 문장이 "~하겠습니다"여도)', () => {
  for (const out of [REAL_REPORT, LOCAL_SUMMARY, '변동 없음. 새 댓글 0건', '작업을 마쳤습니다. 결과는 /Users/me/out/report.md 에 저장했습니다.']) {
    const v = verifyRunOutcome({ output: out, ok: true, code: 0 });
    assert.equal(v.passed, true, `${out.slice(0, 30)} → ${JSON.stringify(v.issues)}`);
  }
});

// ---- 서버 흐름: 빈 결과로 끝나면 완료가 아니라 대체 직원에게 넘기거나 막힘으로 남긴다 ----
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aihq-hollow-'));
  const hollow = path.join(dir, 'hollow-agent.mjs');
  fs.writeFileSync(hollow, `#!/usr/bin/env node\nconsole.log(${JSON.stringify(PROGRESS_ONLY)});\n`);
  fs.chmodSync(hollow, 0o755);
  // 실행 중에 보고 도구로 할 일 전체를 먼저 "완료"로 바꾸고, 그다음 결과를 출력하는 직원 (실제 Claude Code 가 그렇게 했다)
  const selfDone = path.join(dir, 'self-done-agent.mjs');
  fs.writeFileSync(selfDone, `#!/usr/bin/env node
const prompt = process.argv[process.argv.length - 1] || '';
const id = (prompt.match(/할 일 (t\\d+):/) || [])[1];
await fetch(process.env.AIHQ_URL + '/api/agent/tasks/' + id + '/status', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ-Agent': '1', 'User-Agent': 'aihq-cli/1' }, body: JSON.stringify({ from: process.env.HQ_EMPLOYEE, status: 'done', note: '완료' }) });
console.log('## 비교 결과\\n- 잘된 것: 스레드 편당 조회 19→50');
`);
  fs.chmodSync(selfDone, 0o755);
  const bins = { AIHQ_CLAUDE_BIN: STUB, AIHQ_CODEX_BIN: STUB, AIHQ_AGY_BIN: STUB, AIHQ_GEMINI_BIN: STUB, AIHQ_OPENCODE_BIN: STUB };
  for (const [k, v] of Object.entries(env)) bins[k] = v === 'HOLLOW' ? hollow : v === 'SELF_DONE' ? selfDone : v;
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

async function runAndWait(srv, assignee) {
  for (const id of ['claude', 'codex']) assert.equal((await srv.ui('PATCH', `/api/ui/employees/${id}`, { runMode: 'auto' })).status, 200);
  const made = await srv.ui('POST', '/api/ui/tasks', { title: '경쟁 채널 세 곳 정리', assignee });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  // 자동 실행 직원이면 만들자마자 시작될 수 있다 (그때는 409 "이미 실행 중")
  const run = await srv.ui('POST', `/api/ui/tasks/${id}/run`, {});
  assert.ok([200, 409].includes(run.status), JSON.stringify(run.body));
  let t = null;
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const st = (await srv.ui('GET', '/api/state')).body.data;
    t = st.tasks.find((x) => x.id === id);
    const busy = (st.working || []).some((w) => w.taskId === id);
    if (t && t.status !== '진행' && t.status !== '대기' && !busy) break;
  }
  return t;
}

test('진행 안내만 남긴 직원의 일은 완료가 아니라 대체 직원이 이어받는다', async (t) => {
  const srv = await startServer({ AIHQ_CLAUDE_BIN: 'HOLLOW' });
  t.after(srv.stop);
  const task = await runAndWait(srv, 'claude');
  assert.equal(task.status, '완료', JSON.stringify(task.history?.slice(-4)));
  assert.notEqual(task.completedBy, 'claude', '빈 결과를 낸 직원이 완료한 것으로 기록됨');
});

test('모두 빈 결과면 완료로 기록하지 않는다', async (t) => {
  const srv = await startServer({ AIHQ_CLAUDE_BIN: 'HOLLOW', AIHQ_CODEX_BIN: 'HOLLOW', AIHQ_AGY_BIN: 'HOLLOW', AIHQ_GEMINI_BIN: 'HOLLOW', AIHQ_OPENCODE_BIN: 'HOLLOW' });
  t.after(srv.stop);
  const task = await runAndWait(srv, 'claude');
  assert.notEqual(task.status, '완료', JSON.stringify(task.history?.slice(-4)));
});

test('여러 단계 일에서도 빈 결과를 낸 단계는 대체 직원이 그 단계를 이어받는다', async (t) => {
  const srv = await startServer({ AIHQ_CLAUDE_BIN: 'HOLLOW' });
  t.after(srv.stop);
  for (const id of ['claude', 'codex']) assert.equal((await srv.ui('PATCH', `/api/ui/employees/${id}`, { runMode: 'auto' })).status, 200);
  const made = await srv.ui('POST', '/api/ui/tasks', { title: '주간 벤치마킹 시험', assignee: 'jay' });
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '숫자 모으기', assignee: 'jay' })).status, 200);
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '비교 정리', assignee: 'claude' })).status, 200);
  assert.equal((await srv.ui('PATCH', `/api/ui/tasks/${id}/steps/s1`, { status: '완료', output: '숫자 모음' })).status, 200);
  const run = await srv.ui('POST', `/api/ui/tasks/${id}/run`, {});
  assert.ok([200, 409].includes(run.status), JSON.stringify(run.body));
  let task = null;
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const st = (await srv.ui('GET', '/api/state')).body.data;
    task = st.tasks.find((x) => x.id === id);
    const busy = (st.working || []).some((w) => w.taskId === id);
    if (task && task.status !== '진행' && task.status !== '대기' && !busy) break;
  }
  const s2 = task.steps.find((s) => s.id === 's2');
  assert.equal(task.status, '완료', JSON.stringify(task.history?.slice(-5)));
  assert.notEqual(s2.doneBy, 'claude', `2단계를 빈 결과 직원이 끝낸 것으로 기록됨: ${JSON.stringify(task.history?.slice(-5))}`);
});

test('직원이 실행 중에 할 일을 먼저 완료로 바꿔도, 그 직원이 맡은 단계는 결과와 함께 닫힌다', async (t) => {
  const srv = await startServer({ AIHQ_CLAUDE_BIN: 'SELF_DONE' });
  t.after(srv.stop);
  for (const id of ['claude', 'codex']) assert.equal((await srv.ui('PATCH', `/api/ui/employees/${id}`, { runMode: 'auto' })).status, 200);
  const made = await srv.ui('POST', '/api/ui/tasks', { title: '주간 벤치마킹 시험', assignee: 'jay' });
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '숫자 모으기', assignee: 'jay' })).status, 200);
  assert.equal((await srv.ui('POST', `/api/ui/tasks/${id}/steps`, { title: '비교 정리', assignee: 'claude' })).status, 200);
  assert.equal((await srv.ui('PATCH', `/api/ui/tasks/${id}/steps/s1`, { status: '완료', output: '숫자 모음' })).status, 200);
  const run = await srv.ui('POST', `/api/ui/tasks/${id}/run`, {});
  assert.ok([200, 409].includes(run.status), JSON.stringify(run.body));
  let task = null;
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const st = (await srv.ui('GET', '/api/state')).body.data;
    task = st.tasks.find((x) => x.id === id);
    const busy = (st.working || []).some((w) => w.taskId === id);
    if (task && task.status === '완료' && !busy && task.lastRunAt) break;
  }
  const s2 = task.steps.find((s) => s.id === 's2');
  assert.equal(task.status, '완료');
  assert.equal(s2.status, '완료', `2단계가 닫히지 않음: ${JSON.stringify(s2)}`);
  assert.equal(s2.doneBy, 'claude');
  assert.match(String(s2.output), /비교 결과/);
});
