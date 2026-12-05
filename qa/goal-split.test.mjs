// 한 줄 목표를 단계로 나눌 때, "이용자를 모아야 함" · "~하기 위해" 같은 목적·조건 절은 따로 떼지 않는다.
// (2026-12-05 t108: "마케팅 진행, 이용자를 모아야 함" 이 두 단계로 갈려 목적 절이 코드 검수 직원에게 감)
// 실행: node --test qa/goal-split.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitGoalClauses } from '../lib/steps.mjs';

test('목적·필요를 말하는 절은 앞 일에 붙인다', () => {
  const goal = 'https://i-ching-ai-consultant.vercel.app/ 이 서비스의 마케팅 진행, 이용자를 모아야 함';
  assert.deepEqual(splitGoalClauses(goal), [goal]);
  assert.equal(splitGoalClauses('신규 랜딩 페이지 홍보 진행, 가입자를 늘리는 게 목표').length, 1);
  assert.equal(splitGoalClauses('채널 운영 계획 세워 줘, 구독자 확보가 필요함').length, 1);
});

test('앞에 온 목적 절은 다음 일에 붙인다', () => {
  const out = splitGoalClauses('구독자를 늘리기 위해, 쇼츠 대본 쓰고 썸네일 만들어 줘');
  assert.equal(out.length, 2, JSON.stringify(out));
  assert.match(out[0], /위해/);
  assert.match(out[0], /대본/);
  assert.match(out[1], /썸네일/);
});

test('실제로 다른 일이면 그대로 나눈다', () => {
  assert.deepEqual(splitGoalClauses('블로그 글 쓰고 썸네일 만들어 줘'), ['블로그 글 쓰고', '썸네일 만들어 줘']);
  assert.equal(splitGoalClauses('대본 써 줘, 썸네일도 만들어야 해').length, 2);
  assert.equal(splitGoalClauses('경쟁 채널 조사 -> 보고서 작성 -> 슬랙 공유 문구').length, 3);
  assert.deepEqual(splitGoalClauses('아침 뉴스 요약해 줘'), ['아침 뉴스 요약해 줘']);
});
