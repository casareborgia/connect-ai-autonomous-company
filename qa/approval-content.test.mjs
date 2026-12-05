// 무엇을 승인하는지 내용이 없는 승인 요청(예: what "t108", 초안 없음)은 받지 않는다.
// 대표가 내용을 모른 채 승인하게 되고, 승인해도 실행할 것이 없다 (2026-12-05 a1).
// 실행: node --test qa/approval-content.test.mjs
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aihq-approval-'));
  const bins = { AIHQ_CLAUDE_BIN: STUB, AIHQ_CODEX_BIN: STUB, AIHQ_AGY_BIN: STUB, AIHQ_GEMINI_BIN: STUB, AIHQ_OPENCODE_BIN: STUB };
  for (const [k, v] of Object.entries(env)) bins[k] = v;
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
  const agent = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-HQ-Agent': '1', 'User-Agent': 'aihq-cli/1' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { ui, agent, stop };
}



test('할 일 아이디나 "승인 부탁"만 적은 요청은 거절하고 무엇을 적어야 하는지 알려 준다', async (t) => {
  const srv = await startServer({});
  t.after(srv.stop);
  const made = await srv.ui('POST', '/api/ui/tasks', { title: '서비스 홍보 시험', assignee: 'claude' });
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  for (const what of [id, `${id} 승인 요청`, '게시 승인 부탁드립니다', ' s1 ']) {
    const r = await srv.agent('POST', '/api/agent/approvals', { from: 'claude', what, kind: '기타' });
    assert.equal(r.status, 400, `${what} → ${r.status} ${JSON.stringify(r.body)}`);
    assert.match(JSON.stringify(r.body), /draft|초안/);
  }
  const st = (await srv.ui('GET', '/api/state')).body.data;
  assert.equal((st.approvals || []).length, 0);
});

test('내용이 있으면 받고, what 에 적힌 할 일 아이디로 할 일을 이어 준다', async (t) => {
  const srv = await startServer({});
  t.after(srv.stop);
  const made = await srv.ui('POST', '/api/ui/tasks', { title: '서비스 홍보 시험', assignee: 'claude' });
  const id = (made.body.data || made.body).id || (made.body.data || made.body).task?.id;
  const withDraft = await srv.agent('POST', '/api/agent/approvals', { from: 'claude', what: id, kind: '게시', draft: 'Threads 글 초안: 마음지기를 써 보세요' });
  assert.equal(withDraft.status, 200, JSON.stringify(withDraft.body));
  const a = withDraft.body.data || withDraft.body;
  assert.equal(a.taskId, id);
  const plain = await srv.agent('POST', '/api/agent/approvals', { from: 'claude', what: '클라우드 결제 1', kind: '결제', amount: 10000 });
  assert.equal(plain.status, 200, JSON.stringify(plain.body));
});
