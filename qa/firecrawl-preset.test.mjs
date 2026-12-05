// Firecrawl 프리셋은 실행 파일이 있는 CLI 패키지(firecrawl-cli)를 가리켜야 한다.
// npm 의 'firecrawl' 패키지는 JS SDK 라서 `npx firecrawl` 은 실행할 명령이 없다. (2026-12-05)
// 실행: node --test qa/firecrawl-preset.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { OSS_CATALOG } from '../lib/tools.mjs';

test('Firecrawl 프리셋 명령은 firecrawl-cli 를 쓴다', () => {
  const fc = OSS_CATALOG.find((c) => c.key === 'firecrawl');
  assert.ok(fc, 'firecrawl 프리셋 없음');
  assert.match(fc.command, /\bfirecrawl-cli\b/, fc.command);
  assert.doesNotMatch(fc.command, /npx\s+firecrawl(\s|$)/, fc.command);
});
