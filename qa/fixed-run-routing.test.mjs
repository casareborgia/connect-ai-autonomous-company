// 정해진 명령만 돌리는 직원(자동화·보고 전용)은 이름 전체를 불렀을 때만 일을 받는다.
// 이름 첫 단어("루나", "마케팅", "채널")·스킬·키워드로는 받지 않는다. 실행: node --test qa/fixed-run-routing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ruleAssign, isFixedRunEmployee } from '../lib/assign.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUB = path.join(ROOT, 'qa', 'stub-agent.mjs');

const marketerSkill = { name: 'connect-ai-marketer', when: '댓글 답글, 리스닝, 벤치마크, 업로드 마무리', primary: true, doctorStatus: 'ready', published: true };
const employees = [
  { id: 'cc', name: 'Claude Code', engine: 'claude', role: '코딩, 글쓰기, 자료 조사, 분석', general: true, skills: [] },
  { id: 'luna', name: '루나 지표 수집', engine: 'script', role: '루나 채널 숫자 수집', skills: [] },
  { id: 'listen', name: '마케팅 리스닝', engine: 'script', role: 'X와 Threads 리스닝 리포트', skills: [marketerSkill] },
  { id: 'weekly', name: '채널 주간 보고', engine: 'script', role: '채널 주간 숫자 리포트', skills: [] },
  { id: 'sns', name: 'SNS 자동화', engine: 'web', runMode: 'off', role: 'SNS 초안 준비 (기존 자동화가 직접 실행하고 결과만 보고)', skills: [] },
];

test('자동화 직원과 보고 전용 직원을 정해진 명령만 돌리는 직원으로 본다', () => {
  assert.equal(isFixedRunEmployee(employees[1]), true);
  assert.equal(isFixedRunEmployee(employees[4]), true);
  assert.equal(isFixedRunEmployee(employees[0]), false);
  assert.equal(isFixedRunEmployee({ engine: 'local', role: '요약' }), false);
});

test('이름 첫 단어나 스킬만으로는 자동화 직원에게 가지 않는다', () => {
  for (const title of ['루나 채널 썸네일 만들어 줘', '마케팅 문구 다섯 개 써 줘', '경쟁 채널 벤치마크 정리해 줘', '댓글 답글 초안 써 줘', 'SNS 글 세 개 써 줘']) {
    const r = ruleAssign(title, '', employees, []);
    assert.ok(!['luna', 'listen', 'weekly', 'sns'].includes(r.assignee), `${title} → ${r.assignee} (${r.reason})`);
  }
});

test('이름 전체를 부르면 자동화 직원이 받는다', () => {
  assert.equal(ruleAssign('채널 주간 보고 다시 돌려 줘', '', employees, []).assignee, 'weekly');
  assert.equal(ruleAssign('마케팅 리스닝 지금 돌려 줘', '', employees, []).assignee, 'listen');
  assert.equal(ruleAssign('루나 지표 수집 다시', '', employees, []).assignee, 'luna');
});

test('AI 직원은 지금처럼 이름 첫 단어로 부를 수 있다', () => {
  assert.equal(ruleAssign('Claude 한테 README 정리 맡겨', '', employees, []).assignee, 'cc');
});

async function startServer() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aihq-fixedrun-'));
  const port = 19900 + Math.floor(Math.random() * 90);
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      AIHQ_PORT: String(port), AIHQ_DATA_DIR: path.join(dir, 'data'), AIHQ_WORKSPACES: path.join(dir, 'ws'),
      AIHQ_SEED: 'example', AIHQ_NO_OPEN: '1', AIHQ_DISPATCH: '0', AIHQ_AUTO_ENABLE: '1', AIHQ_NO_NOTIFY: '1',
      AIHQ_NO_CAFFEINATE: '1', AIHQ_NO_BROWSER_PROBE: '1', AIHQ_TEST_RAM_PCT: '40', AIHQ_LLM_MODEL: '',
      AIHQ_CLAUDE_BIN: STUB, AIHQ_CODEX_BIN: STUB,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const origin = `http://127.0.0.1:${port}`;
  const dataDir = path.join(dir, 'data');
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${origin}/api/state`);
      if (r.ok) {
        const cookie = `hq_human=${(await fs.readFile(path.join(dataDir, '.human-session'), 'utf8')).trim()}`;
        return {
          async ui(method, p, body) {
            const res = await fetch(`${origin}${p}`, {
              method,
              headers: { 'Content-Type': 'application/json', 'X-HQ-UI': '1', 'Sec-Fetch-Site': 'same-origin', Origin: origin, Cookie: cookie },
              body: body === undefined ? undefined : JSON.stringify(body),
            });
            return { status: res.status, body: await res.json().catch(() => null) };
          },
          async close() {
            child.kill('SIGTERM');
            await new Promise((res) => child.once('exit', res));
            await fs.rm(dir, { recursive: true, force: true });
          },
        };
      }
    } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 80));
  }
  child.kill('SIGKILL');
  throw new Error('테스트 서버 기동 시간 초과');
}

test('메인 AI 위임도 보고 전용 직원을 이름 첫 단어·스킬로 고르지 않는다', async () => {
  const srv = await startServer();
  try {
    const add = await srv.ui('POST', '/api/ui/employees', {
      name: '루나 지표 수집', engine: 'web', role: '루나 채널 숫자 수집 (기존 자동화가 직접 실행하고 결과만 보고)',
      skills: [{ name: 'connect-ai-image', when: '썸네일, 이미지, 배너', primary: true }],
    });
    assert.equal(add.status, 200, JSON.stringify(add.body));
    const id = add.body.id;

    const thumb = await srv.ui('POST', '/api/ui/coordinator/delegate', { title: '루나 채널 썸네일 만들어 줘' });
    assert.equal(thumb.status, 200, JSON.stringify(thumb.body));
    assert.notEqual(thumb.body.assignee, id, `첫 단어·스킬로 보고 전용 직원에게 감: ${thumb.body.reason}`);

    const called = await srv.ui('POST', '/api/ui/coordinator/delegate', { title: '루나 지표 수집 결과 다시 보여 줘' });
    assert.equal(called.status, 200, JSON.stringify(called.body));
    assert.equal(called.body.assignee, id, '이름 전체를 부르면 그 직원이 받아야 함');
  } finally {
    await srv.close();
  }
});
