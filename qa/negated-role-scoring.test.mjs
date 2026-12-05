// 역할 설명의 "~은 하지 않음" 같은 부정문은 그 일을 맡는다는 뜻이 아니다.
// 배정 점수를 매길 때 부정문 속 낱말("검색", "코딩")로 점수를 주지 않는다. 실행: node --test qa/negated-role-scoring.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { ruleAssign } from '../lib/assign.mjs';
import { affirmativeText } from '../lib/util.mjs';

const localRole = '이 맥 안의 LM Studio 모델로 일하는 무료 로컬 AI. 요약, 번역, 문서 정리, 자료와 기획의 1차 정리, 바깥 AI에 보내기 싫은 비공개 글 다루기. 인터넷 검색·파일 수정·코딩은 하지 않음';
const marketerSkill = { name: 'connect-ai-marketer', when: '댓글 답글, 리스닝, 벤치마크, 업로드 마무리', primary: true, doctorStatus: 'ready', published: true };
const employees = [
  { id: 'local', name: '로컬 비서', engine: 'local', role: localRole, manual: localRole, tools: [], skills: [] },
  { id: 'cc', name: 'Claude Code', engine: 'claude', role: '코딩, 코드 리뷰, 리팩터링, 웹페이지', skills: [marketerSkill] },
];

test('부정문 조각은 빼고 나머지는 남긴다', () => {
  const out = affirmativeText(localRole);
  assert.ok(out.includes('요약'));
  assert.ok(out.includes('번역'));
  assert.ok(!out.includes('검색'), out);
  assert.ok(!out.includes('코딩'), out);
  assert.equal(affirmativeText('요약은 하고, 코딩은 안 함'), '요약은 하고');
  assert.equal(affirmativeText('코딩, 버그 수정'), '코딩, 버그 수정');
  assert.equal(affirmativeText(''), '');
});

test('역할에 "검색은 하지 않음"이 있는 직원에게 조사 일을 주지 않는다', () => {
  const r = ruleAssign('경쟁 채널 벤치마크 정리해 줘', '', employees, []);
  assert.equal(r.assignee, 'cc', `${r.assignee} (${r.reason})`);
});

test('"코딩은 하지 않음" 직원은 코딩 직원으로 치지 않는다', () => {
  const onlyLocal = [employees[0]];
  const r = ruleAssign('스크립트 버그 고쳐 줘', '', onlyLocal, []);
  assert.notEqual(r.reason, '코딩', `${r.assignee} (${r.reason})`);
});

test('부정문이 아닌 원래 일은 그대로 로컬 비서가 받는다', () => {
  assert.equal(ruleAssign('아침에 볼 뉴스 요약해 줘', '', employees, []).assignee, 'local');
  assert.equal(ruleAssign('이 문서 영어로 번역해 줘', '', employees, []).assignee, 'local');
});
