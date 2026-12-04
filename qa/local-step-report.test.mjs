// 로컬 직원은 파일을 못 읽는다. 앞 단계(자동화 스크립트 등)가 결과에 적어 둔 보고서 파일 내용을 HQ가 대신 붙여 준다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { prevStepReports } from '../lib/steps.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aihq-report-'));
const outDir = path.join(home, '.connect-ai-marketer', 'out');
fs.mkdirSync(outDir, { recursive: true });
const report = path.join(outDir, 'listen-2026-12-05.md');
fs.writeFileSync(report, '# Listening report 2026-12-05\n\n## Top posts\n- Claude Code 꿀팁 정리\n');
const outside = path.join(os.tmpdir(), `aihq-outside-${process.pid}.md`);
fs.writeFileSync(outside, '바깥 파일');
test.after(() => { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(outside, { force: true }); });

const task = (output, extra = {}) => ({
  steps: [
    { id: 's1', title: '리스닝 수집', assignee: 'e2', status: '완료', output, ...extra },
    { id: 's2', title: '요약', assignee: 'e14', status: '대기' },
  ],
});

test('앞 단계 결과에 적힌 홈 폴더 안 .md 보고서 내용을 붙인다', () => {
  const out = prevStepReports(task(`X 25건을 모았습니다. 리포트: ${report} / 내 X: 조회 501회`), { home });
  assert.equal(out.length, 1);
  assert.equal(out[0].path, report);
  assert.match(out[0].text, /Claude Code 꿀팁 정리/);
});

test('홈 폴더 밖, 없는 파일, 보고서가 아닌 확장자는 붙이지 않는다', () => {
  assert.deepEqual(prevStepReports(task(`리포트: ${outside}`), { home }), []);
  assert.deepEqual(prevStepReports(task(`리포트: ${path.join(outDir, 'nope.md')}`), { home }), []);
  const secret = path.join(home, '.env');
  fs.writeFileSync(secret, 'KEY=1');
  const json = path.join(outDir, 'raw.json');
  fs.writeFileSync(json, '{}');
  assert.deepEqual(prevStepReports(task(`파일: ${secret} ${json}`), { home }), []);
});

test('../ 로 홈 폴더 밖을 가리키는 경로도 막는다', () => {
  const sneaky = path.join(home, '..', path.basename(outside));
  assert.deepEqual(prevStepReports(task(`리포트: ${sneaky}`), { home }), []);
});

test('끝나지 않은 단계의 결과는 쓰지 않는다', () => {
  assert.deepEqual(prevStepReports(task(`리포트: ${report}`, { status: '진행' }), { home }), []);
});

test('길면 자르고, 같은 파일은 한 번만 붙인다', () => {
  const big = path.join(outDir, 'big.md');
  fs.writeFileSync(big, '가'.repeat(20000));
  const out = prevStepReports(task(`${big} 그리고 다시 ${big}`), { home, maxChars: 3000 });
  assert.equal(out.length, 1);
  assert.ok(out[0].text.length <= 3000 + 40, `길이 ${out[0].text.length}`);
  assert.match(out[0].text, /잘림/);
});

test('키·인증 폴더(.ssh 등) 안 파일은 붙이지 않는다', () => {
  const sshDir = path.join(home, '.ssh');
  fs.mkdirSync(sshDir, { recursive: true });
  const note = path.join(sshDir, 'notes.md');
  fs.writeFileSync(note, '비밀');
  assert.deepEqual(prevStepReports(task(`메모: ${note}`), { home }), []);
});

test('폴더 이름에 띄어쓰기가 있어도 백틱으로 감싼 경로는 붙인다', () => {
  const vault = path.join(home, 'coding', 'LLM 위키작업', '04_아카이브', '일지');
  fs.mkdirSync(vault, { recursive: true });
  const diary = path.join(vault, '2026-12-05.md');
  fs.writeFileSync(diary, '# 2026-12-05 일지\n- HQ 빈 결과 버그를 고쳤다\n');
  const out = prevStepReports(task(`후보 1개 / 대조 ok 0\n일지: \`${diary}\``), { home });
  assert.equal(out.length, 1);
  assert.equal(out[0].path, diary);
  assert.match(out[0].text, /빈 결과 버그/);
  // 백틱 없이 띄어쓰기 경로를 적으면 잘린 경로라 붙지 않는다
  assert.deepEqual(prevStepReports(task(`일지: ${diary}`), { home }), []);
});
