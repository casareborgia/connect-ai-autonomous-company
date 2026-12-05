// Whisper 스킬을 Apple Silicon 용 mlx_whisper 로 쓸 때의 설치 점검.
// 1) 점검 명령 mlx_whisper 를 실행할 수 있어야 한다.
// 2) 스킬 명령에 적힌 절대 경로(예: 외장 SSD 의 모델 폴더)가 없으면 "missing" 으로 알려야 한다.
// (2026-12-05 Whisper 모델을 /Volumes/AI-Models 에 둠) 실행: node --test qa/skill-doctor-mlx-whisper.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSkillDoctor } from '../lib/tools.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-mlxw-'));
const binDir = path.join(tmp, 'bin');
fs.mkdirSync(binDir);
const fake = path.join(binDir, 'mlx_whisper');
fs.writeFileSync(fake, '#!/bin/sh\necho "usage: mlx_whisper [-h] [--model MODEL]"\n');
fs.chmodSync(fake, 0o755);
process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH || ''}`;
delete process.env.AIHQ_NO_DOCTOR_EXEC;

const modelDir = path.join(tmp, 'whisper-large-v3-turbo');
fs.mkdirSync(modelDir);

const skill = (command) => ({
  name: 'Whisper', published: true, doctorStatus: 'unchecked',
  command, doctorCmd: 'mlx_whisper --help', doctorExpect: 'usage',
});
const opts = { home: tmp, cwd: tmp };

test('mlx_whisper 점검 명령을 실행한다', async () => {
  const r = await runSkillDoctor(skill(`mlx_whisper --model ${modelDir}`), opts);
  assert.equal(r.status, 'ready', r.output);
  assert.match(r.output, /usage/i);
});

test('스킬 명령의 모델 폴더가 없으면 missing 으로 알린다', async () => {
  const gone = path.join(tmp, 'unplugged-ssd', 'model');
  const r = await runSkillDoctor(skill(`mlx_whisper --model ${gone}`), opts);
  assert.equal(r.status, 'missing', r.output);
  assert.ok(r.output.includes(gone), r.output);
});

test('절대 경로가 없는 명령은 경로 검사를 하지 않는다', async () => {
  const r = await runSkillDoctor(skill('mlx_whisper'), opts);
  assert.equal(r.status, 'ready', r.output);
});
