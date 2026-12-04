// 로컬 AI 직원 배분: 비공개·로컬 전용 일은 클라우드로 넘기지 않고, 로컬 글 작업은 RAM 상한 전까지 이 맥에서 돈다
import test from 'node:test';
import assert from 'node:assert/strict';

import { isSensitiveLocalTask, isHeavyTask, pickFallbackEmployee, pickOptimalMachine } from '../lib/optimizer.mjs';
import { seedData } from '../lib/seed.mjs';

const localEmp = { id: 'loc', engine: 'local', model: 'lmstudio:google/gemma-4-e4b', fallbackTo: 'claude' };
const cloudEmp = { id: 'claude', engine: 'claude' };

const makeLocal = (ramPct) => ({
  cpus: 8, load: [2.0, 1.8, 1.5],
  memory: { total: 24 * 1024 ** 3, available: Math.round(24 * 1024 ** 3 * ((100 - ramPct) / 100)) },
  disk: { total: 500 * 1024 ** 3, free: 200 * 1024 ** 3 },
});

test('로컬 직원이 맡은 비공개·로컬 전용 일은 민감한 일로 본다', () => {
  for (const title of ['비공개 문서 정리해줘', '로컬 AI로 요약해줘', '오프라인으로 번역', '외부 전송 금지: 상담 메모 정리', '로컬에서만 처리해줘']) {
    assert.equal(isSensitiveLocalTask({ title }, localEmp), true, title);
  }
  assert.equal(isSensitiveLocalTask({ title: '이 문장 한 줄로 요약해줘' }, localEmp), false);
});

test('클라우드 직원의 "비공개" 일(예: 영상 비공개 전환)은 로컬 전용으로 묶지 않는다', () => {
  assert.equal(isSensitiveLocalTask({ title: '유튜브 영상 비공개로 바꿔줘' }, cloudEmp), false);
});

test('비공개 일은 로컬 직원이 막혀도 클라우드 직원에게 넘기지 않는다', () => {
  const d = seedData();
  d.employees.push({ ...localEmp, runMode: 'auto' });
  const canRun = () => true;
  const fb = pickFallbackEmployee(d, 'loc', { task: { title: '비공개 문서 정리해줘' }, canRunFn: canRun, requireRunnable: true });
  assert.ok(!fb || fb.emp.engine === 'local', `클라우드로 넘어감: ${fb?.emp?.id}`);
  // 평범한 일은 지금처럼 대체 직원(Claude)에게 넘길 수 있다
  const fbPlain = pickFallbackEmployee(d, 'loc', { task: { title: '이 문장 한 줄로 요약해줘' }, canRunFn: canRun, requireRunnable: true });
  assert.equal(fbPlain?.emp?.id, 'claude');
});

test('로컬 모델의 글 작업은 무거운 일이 아니다 (렌더 같은 일은 그대로 무겁다)', () => {
  assert.equal(isHeavyTask({ title: '이 문장 한 줄로 요약해줘' }, localEmp), false);
  assert.equal(isHeavyTask({ title: '블렌더 3D 렌더' }, localEmp), true);
});

test('RAM 78%(혼잡)에서도 로컬 글 작업은 이 맥에서 바로 돈다, 85% 넘으면 막는다', () => {
  const d = seedData();
  const busy = pickOptimalMachine(d, { title: '이 문장 한 줄로 요약해줘' }, localEmp, { localStat: makeLocal(78), requireRunnableHost: true });
  assert.equal(busy.resource?.id, 'mbp');
  assert.equal(busy.queued, false);
  assert.equal(busy.rerouted, false);

  const over = pickOptimalMachine(d, { title: '이 문장 한 줄로 요약해줘' }, localEmp, { localStat: makeLocal(89), requireRunnableHost: true });
  assert.notEqual(over.resource?.id === 'mbp' && !over.queued && !over.rerouted, true, '과부하인데 이 맥에서 그대로 돌림');
});
