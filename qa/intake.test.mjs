// 텔레그램 입구(intake) 시험: 토큰 검사, 한 줄 지시 → 할 일, 반복 명령 → 꺼진 루틴, 루틴 켜기, 현황.
// 실행: node --test qa/intake.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

async function startServer() {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aihq-intake-'));
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    env: { ...process.env, AIHQ_PORT: String(port), AIHQ_DATA_DIR: dir, AIHQ_WORKSPACES: path.join(dir, 'ws'), AIHQ_SEED: 'example', AIHQ_DISPATCH: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${base}/api/state`); if (r.ok) break; } catch { /* 대기 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const secret = fs.readFileSync(path.join(dir, '.human-session'), 'utf8').trim();
  const tokenFile = path.join(dir, '.intake-token');
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  const stop = async () => {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('close', r));
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const call = async (method, p, body, headers = {}) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const intake = (method, p, body) => call(method, p, body, { 'X-AIHQ-Intake-Token': token });
  const ui = (method, p, body) => call(method, p, body, {
    Origin: base, 'Sec-Fetch-Site': 'same-origin', 'X-HQ-UI': '1', Cookie: `hq_human=${secret}`,
  });
  return { base, token, tokenFile, call, intake, ui, stop };
}

test('텔레그램 입구', async (t) => {
  const srv = await startServer();
  t.after(srv.stop);

  await t.test('토큰 파일은 본인만 읽을 수 있고 충분히 길다', () => {
    assert.ok(srv.token.length >= 32);
    assert.equal(fs.statSync(srv.tokenFile).mode & 0o777, 0o600);
  });

  await t.test('토큰이 없거나 틀리면 401', async () => {
    assert.equal((await srv.call('POST', '/api/intake/delegate', { text: '보고서 정리' })).status, 401);
    assert.equal((await srv.call('POST', '/api/intake/delegate', { text: '보고서 정리' }, { 'X-AIHQ-Intake-Token': 'x'.repeat(64) })).status, 401);
    assert.equal((await srv.call('GET', '/api/intake/status')).status, 401);
  });

  await t.test('브라우저(Origin) 요청과 AI 직원 요청은 토큰이 맞아도 막는다', async () => {
    const tok = { 'X-AIHQ-Intake-Token': srv.token };
    assert.equal((await srv.call('POST', '/api/intake/delegate', { text: '보고서 정리' }, { ...tok, Origin: srv.base })).status, 403);
    assert.equal((await srv.call('POST', '/api/intake/delegate', { text: '보고서 정리' }, { ...tok, 'X-HQ-Agent': '1' })).status, 403);
  });

  await t.test('빈 지시는 400', async () => {
    assert.equal((await srv.intake('POST', '/api/intake/delegate', { text: '  ' })).status, 400);
  });

  await t.test('한 줄 지시는 할 일이 된다', async () => {
    const r = await srv.intake('POST', '/api/intake/delegate', { text: '경쟁 채널 영상 제목 정리해 줘' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.delegated, true);
    assert.ok(!r.body.isRecurring);
    const st = await srv.ui('GET', '/api/state');
    assert.ok(st.body.data.tasks.some((x) => x.id === r.body.id));
  });

  let telegramRoutine;
  await t.test('반복 명령은 꺼진 루틴으로 만든다', async () => {
    const r = await srv.intake('POST', '/api/intake/delegate', { text: '매일 9시 AI 뉴스 요약해 줘', requireRecurring: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.isRecurring, true);
    assert.equal(r.body.enabled, false);
    assert.equal(r.body.intake, 'telegram');
    telegramRoutine = r.body.id;
    const st = await srv.ui('GET', '/api/state');
    const routine = st.body.data.routines.find((x) => x.id === telegramRoutine);
    assert.equal(routine.enabled, false);
    assert.ok(!st.body.data.tasks.some((x) => x.routineId === telegramRoutine), '꺼진 루틴은 오늘 할 일을 만들지 않는다');
  });

  await t.test('/routine 은 반복 일정이 없으면 400', async () => {
    const r = await srv.intake('POST', '/api/intake/delegate', { text: '보고서 정리해 줘', requireRecurring: true });
    assert.equal(r.status, 400);
  });

  await t.test('현황에 꺼진 텔레그램 루틴이 보인다', async () => {
    const r = await srv.intake('GET', '/api/intake/status');
    assert.equal(r.status, 200);
    assert.equal(typeof r.body.approvals, 'number');
    assert.ok(r.body.routinesOff.some((x) => x.id === telegramRoutine));
    assert.deepEqual(Object.keys(r.body.tasks), ['대기', '진행', '막힘', '완료']);
  });

  await t.test('텔레그램 루틴은 켤 수 있다', async () => {
    const r = await srv.intake('POST', `/api/intake/routines/${telegramRoutine}/enable`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.enabled, true);
    const st = await srv.ui('GET', '/api/state');
    assert.equal(st.body.data.routines.find((x) => x.id === telegramRoutine).enabled, true);
  });

  await t.test('화면에서 만든 루틴은 텔레그램 입구로 켤 수 없다', async () => {
    const made = await srv.ui('POST', '/api/ui/routines', { title: '화면 루틴', days: [1], time: '09:00' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    await srv.ui('PATCH', `/api/ui/routines/${made.body.id}`, { enabled: false });
    const r = await srv.intake('POST', `/api/intake/routines/${made.body.id}/enable`);
    assert.equal(r.status, 403);
    assert.equal((await srv.intake('POST', '/api/intake/routines/r-none/enable')).status, 404);
  });

  await t.test('화면의 자동 배분 반복 명령은 예전처럼 켜진 채로 만든다', async () => {
    const r = await srv.ui('POST', '/api/ui/coordinator/delegate', { title: '매일 10시 메일 정리해 줘' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.isRecurring, true);
    assert.equal(r.body.enabled, true);
    assert.ok(!r.body.intake);
  });

  await t.test('승인은 텔레그램 입구로 할 수 없다', async () => {
    const r = await srv.call('POST', '/api/ui/approvals/a1/decide', { decision: '승인' }, { 'X-AIHQ-Intake-Token': srv.token });
    assert.equal(r.status, 403);
  });
});
