// HQ가 돌리는 Codex(codex exec)는 승인 정책이 never 라서, 승인이 필요한 MCP 도구는 모두 거절된다.
// 그래서 Codex 가 본사 도구(whoami, list_my_tasks, handoff)를 못 썼다 (2026-12-05 t108).
// 본사(aihq) 도구만 자동 승인하고, 다른 권한(샌드박스·셸 승인)은 넓히지 않는다. 실행: node --test qa/codex-hq-tools.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { runnerInfo } from '../lib/agents.mjs';

test('HQ 의 Codex 실행은 본사(aihq) 도구만 자동 승인한다', () => {
  const args = runnerInfo('codex').args('지시문');
  const i = args.indexOf('mcp_servers.aihq.default_tools_approval_mode="approve"');
  assert.ok(i > 0 && args[i - 1] === '-c', JSON.stringify(args));
  assert.equal(args.at(-1), '지시문');
  const joined = args.join(' ');
  assert.doesNotMatch(joined, /dangerously|bypass|full-auto|approval_policy|sandbox_mode|--sandbox|danger-full-access/);
});
