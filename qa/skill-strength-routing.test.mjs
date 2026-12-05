// 스킬 배정은 "몇 개가 걸렸나"가 아니라 "얼마나 정확히 걸렸나"로 정한다.
// 세부 스킬 이름의 낱말 하나("유튜브 분석"의 유튜브, "쇼츠 9:16 렌더링"의 쇼츠)만 겹친 약한 매칭이
// 여러 개라서, 발동 문구가 정확히 맞는 다른 직원의 스킬을 이기던 문제 (2026-12-05).
// 또 '기본 스킬' 버튼이 다른 직원에게 옮겨 둔 스킬을 원래 직원에게 다시 붙이던 문제.
// 실행: node --test qa/skill-strength-routing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ruleAssign } from '../lib/assign.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUB = path.join(ROOT, 'qa', 'stub-agent.mjs');

const weakSkills = [
  { name: 'connect-ai-marketer', when: '댓글 답글, 리스닝, 벤치마크', primary: true, doctorStatus: 'ready', subSkills: [{ name: '벤치마크', when: '벤치마크, 유튜브 분석' }] },
  { name: 'Remotion', when: '리모션, remotion, 인트로', primary: false, doctorStatus: 'ready', subSkills: [{ name: '쇼츠 9:16 렌더링', when: '' }] },
  { name: 'ffmpeg', when: '영상 자르기, ffmpeg', primary: false, doctorStatus: 'ready', subSkills: [{ name: '쇼츠 비율 변환', when: '' }] },
  { name: 'yt-dlp', when: '영상 다운, yt-dlp', primary: false, doctorStatus: 'ready', subSkills: [{ name: '유튜브 자막 추출', when: '' }] },
];
const imageSkill = { name: 'connect-ai-image', when: '이미지, 썸네일, 배너', primary: true, doctorStatus: 'ready', subSkills: [] };

test('약한 매칭 여러 개보다 발동 문구가 정확히 맞는 스킬 하나가 이긴다 (규칙 배정)', () => {
  const employees = [
    { id: 'cc', name: 'Claude Code', engine: 'claude', role: '코딩, 웹페이지', skills: weakSkills },
    { id: 'agy', name: 'Antigravity', engine: 'agy', role: '자료 조사, 검색', skills: [imageSkill] },
  ];
  const r = ruleAssign('유튜브 쇼츠 썸네일 만들어 줘', '', employees, []);
  assert.equal(r.assignee, 'agy', `${r.assignee} (${r.reason})`);
  // 정확히 맞는 문구가 있으면 그 직원이 받는다
  assert.equal(ruleAssign('리모션으로 인트로 만들어 줘', '', employees, []).assignee, 'cc');
  assert.equal(ruleAssign('경쟁 채널 벤치마크 정리해 줘', '', employees, []).assignee, 'cc');
});

async function startServer() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aihq-skillrank-'));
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


async function addSkill(srv, emp, body) {
  const r = await srv.ui('POST', `/api/ui/employees/${emp}/skills`, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

test('메인 AI 위임도 스킬 개수가 아니라 정확히 맞는 스킬로 고른다', async () => {
  const srv = await startServer();
  try {
    for (const s of weakSkills) await addSkill(srv, 'claude', { ...s, published: true });
    await addSkill(srv, 'codex', { ...imageSkill, published: true });
    const r = await srv.ui('POST', '/api/ui/coordinator/delegate', { title: '유튜브 쇼츠 썸네일 만들어 줘' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.assignee, 'codex', r.body.reason);
  } finally {
    await srv.close();
  }
});

test("'기본 스킬' 버튼은 다른 직원이 이미 가진 스킬을 다시 붙이지 않는다", async () => {
  const srv = await startServer();
  try {
    // 버튼은 마케터 스킬을 codex 에게 붙이게 되어 있다. 대표가 claude 에게 옮겨 둔 상태
    await addSkill(srv, 'claude', { presetKey: 'connect-ai-marketer' });
    const pack = await srv.ui('POST', '/api/ui/skills/connect-ai-pack', {});
    assert.equal(pack.status, 200, JSON.stringify(pack.body));
    const st = (await srv.ui('GET', '/api/state')).body;
    const data = st.data || st;
    const holders = data.employees.filter((e) => (e.skills || []).some((s) => (s.preset || s.name) === 'connect-ai-marketer')).map((e) => e.id);
    assert.deepEqual(holders, ['claude'], `마케터 스킬을 가진 직원: ${holders.join(', ')}`);
    // 아무도 갖고 있지 않던 스킬은 그대로 등록된다
    const anyWriter = data.employees.some((e) => (e.skills || []).some((s) => (s.preset || s.name) === 'connect-ai-writer'));
    assert.ok(anyWriter);
  } finally {
    await srv.close();
  }
});
