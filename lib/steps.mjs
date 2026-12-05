// 큰 할 일·매일 루틴 하나를 여러 AI 직원과 사무실(HQ, Office 1, Office 2)이 나눠 협업하는 단계 워크플로우.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STATUSES, nowIso, text } from './util.mjs';
import { ruleAssign } from './assign.mjs';

export const STEP_MODES = ['serial', 'parallel'];
export const STEP_MODE_LABELS = { serial: '순서대로 (릴레이)', parallel: '동시에 함께 (병렬)' };

export const STEP_TEMPLATES = [
  {
    key: 'video-edit',
    label: '영상 편집 4단계',
    mode: 'serial',
    steps: [
      { title: '자막 추출 · 컷 포인트 정리', note: '영상 원본에서 자막을 뽑고 편집할 핵심 구간 타임코드 정리', officeSlot: 0, estCost: 300 },
      { title: '블렌더 3D 모델링', note: '필요한 3D 씬 제작 및 렌더 결과를 공유 폴더에 저장', officeSlot: 1, estCost: 1500 },
      { title: '모션 그래픽 만들기 (Hyperframes / Remotion)', note: '자막·포인트에 맞춘 모션 그래픽 클립 생성 후 공유 폴더 저장', officeSlot: 2, estCost: 1200 },
      { title: '최종 확인 · 유튜브 비공개 등록', note: '합성 결과 확인 후 제목·설명·썸네일과 함께 비공개로 등록', officeSlot: 0, estCost: 500 },
    ],
  },
  {
    key: 'content-pipeline',
    label: '리버스 해부 → 멀티채널 3단계',
    mode: 'serial',
    steps: [
      { title: '리버스 비즈니스 서비스 해부', note: '참고 서비스 1개의 구조·가격·유입 경로를 6칸으로 분석', officeSlot: 0 },
      { title: '블로그·SNS 6채널 초안 작성', note: '해부 결과에서 유튜브 쇼츠·인스타·네이버 블로그·클립 초안 작성', officeSlot: 1 },
      { title: '네이버 블로그·유튜브 임시저장', note: 'Ego Lite로 로그인된 채널에 임시저장까지만 준비하고 대표 결재 요청', officeSlot: 0 },
    ],
  },
];

export function nextStepId(steps = []) {
  let max = 0;
  for (const s of steps) {
    const m = /^s(\d+)$/.exec(String(s?.id || ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `s${max + 1}`;
}

export function normalizeStep(raw, d, { asTemplate = false, fallbackId = 's1' } = {}) {
  const title = text(raw?.title, 200);
  if (!title) return null;
  const validEmp = (v) => (v === 'jay' ? 'jay' : (d.employees || []).some((e) => e.id === v) ? v : null);
  const validRes = (v) => ((d.resources || []).some((r) => r.id === v && !['브라우저', '오픈소스', '디자인'].includes(r.kind)) ? v : null);
  const validBr = (v) => ((d.resources || []).some((r) => r.id === v && r.kind === '브라우저') ? v : null);
  const validDesign = (v) => ((d.resources || []).some((r) => r.id === v && r.kind === '디자인') ? v : null);
  const validTools = (arr) => (Array.isArray(arr) ? [...new Set(arr.map(String))].filter((id) => (d.resources || []).some((r) => r.id === id && r.kind === '오픈소스')).slice(0, 4) : []);
  const status = asTemplate ? '대기' : (STATUSES.includes(raw?.status) ? raw.status : '대기');
  const rawCost = raw?.estCost === '' || raw?.estCost === null || raw?.estCost === undefined ? null : Number(raw.estCost);
  const estCost = rawCost !== null && Number.isFinite(rawCost) && rawCost >= 0 ? Math.round(rawCost) : null;
  return {
    id: /^s\d+$/.test(String(raw?.id || '')) ? String(raw.id) : fallbackId,
    title,
    assignee: validEmp(raw?.assignee),
    resource: validRes(raw?.resource),
    browser: validBr(raw?.browser),
    design: validDesign(raw?.design),
    tools: validTools(raw?.tools),
    estCost,
    note: text(raw?.note, 500),
    status,
    doneAt: asTemplate || status !== '완료' ? null : (raw?.doneAt || nowIso()),
    doneBy: asTemplate || status !== '완료' ? null : (raw?.doneBy || null),
    output: asTemplate ? '' : text(raw?.output, 2000),
  };
}

export function normalizeSteps(list, d, { asTemplate = false } = {}) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list.slice(0, 20)) {
    let id = /^s\d+$/.test(String(raw?.id || '')) && !seen.has(String(raw.id)) ? String(raw.id) : nextStepId(out);
    const s = normalizeStep(raw, d, { asTemplate, fallbackId: id });
    if (!s) continue;
    s.id = id;
    seen.add(id);
    out.push(s);
  }
  return out;
}

// 사무실 기계 정렬: [0] = 이 맥(HQ), [1] = 맥 스튜디오 우선, [2+] = 나머지 사무실(Office 2 등)
function orderedOffices(resources = []) {
  const machines = resources.filter((r) => r.kind === '기계' && r.status !== '꺼짐');
  const hq = machines.find((r) => r.isThisMac) || machines[0] || null;
  const others = machines.filter((r) => r !== hq);
  const studio = others.find((r) => /스튜디오|studio|office\s*1/i.test(r.name));
  const rest = others.filter((r) => r !== studio);
  return [hq, studio, ...rest].filter(Boolean);
}

export function autoFillStep(title, note, d, { officeSlot = null } = {}) {
  const s = ruleAssign(title, note || '', d.employees || [], d.resources || []);
  let resource = s.resource || null;
  if (officeSlot !== null) {
    const offices = orderedOffices(d.resources || []);
    if (offices.length) {
      const picked = offices[Math.min(officeSlot, offices.length - 1)];
      const curIsHeavyStudio = Boolean(resource && /스튜디오|studio/i.test((d.resources || []).find((r) => r.id === resource)?.name || ''));
      if (picked && (!resource || !(d.resources || []).some((r) => r.id === resource && r.kind === '기계') || (officeSlot >= 1 && !curIsHeavyStudio))) {
        resource = picked.id;
      }
    }
  }
  return {
    title: text(title, 200),
    assignee: s.assignee,
    resource,
    browser: s.browser || null,
    design: s.design || null,
    tools: [...(s.tools || [])],
    note: text(note, 500),
    status: '대기',
    doneAt: null,
    doneBy: null,
    output: '',
  };
}

export function buildTemplateSteps(templateKey, d, { asTemplate = false } = {}) {
  const tpl = STEP_TEMPLATES.find((x) => x.key === templateKey);
  if (!tpl) return null;
  const steps = [];
  for (const item of tpl.steps) {
    const raw = autoFillStep(item.title, item.note, d, { officeSlot: item.officeSlot });
    raw.id = nextStepId(steps);
    if (item.estCost !== undefined) raw.estCost = item.estCost;
    const norm = normalizeStep(raw, d, { asTemplate, fallbackId: raw.id });
    if (norm) steps.push(norm);
  }
  return { mode: tpl.mode, label: tpl.label, steps };
}

export function cloneRoutineSteps(routineSteps = []) {
  return (routineSteps || []).map((s, i) => ({
    id: s.id || `s${i + 1}`,
    title: s.title,
    assignee: s.assignee ?? null,
    resource: s.resource ?? null,
    browser: s.browser ?? null,
    design: s.design ?? null,
    tools: [...(s.tools || [])],
    estCost: s.estCost ?? null,
    note: s.note || '',
    status: '대기',
    doneAt: null,
    doneBy: null,
    output: '',
  }));
}

export function sumEstCost(item) {
  const steps = item?.steps || [];
  if (steps.length) {
    const stepSum = steps.reduce((acc, s) => acc + (Number(s.estCost) > 0 ? Number(s.estCost) : 0), 0);
    if (stepSum > 0) return stepSum;
  }
  return Number(item?.estCost) > 0 ? Number(item.estCost) : 0;
}

export function activeSteps(task) {
  const steps = task?.steps || [];
  if (!steps.length) return [];
  if (task.stepMode === 'parallel') return steps.filter((s) => s.status !== '완료');
  const first = steps.find((s) => s.status !== '완료');
  return first ? [first] : [];
}

export function stepView(d, s, activeIds) {
  const empName = (id) => (id === 'jay' ? `${d.owner?.name || ''} 대표`.trim() : (d.employees || []).find((e) => e.id === id)?.name || null);
  const resName = (id) => (d.resources || []).find((r) => r.id === id)?.name || null;
  const designObj = s.design ? (d.resources || []).find((r) => r.id === s.design && r.kind === '디자인') : null;
  return {
    id: s.id,
    title: s.title,
    assignee: s.assignee,
    assigneeName: empName(s.assignee),
    resource: s.resource,
    resourceName: resName(s.resource),
    browser: s.browser,
    browserName: resName(s.browser),
    design: designObj ? { id: designObj.id, name: designObj.name, rules: designObj.rules || '', assetPath: designObj.assetPath || '', refUrl: designObj.refUrl || '' } : null,
    tools: s.tools || [],
    toolNames: (s.tools || []).map(resName).filter(Boolean),
    estCost: s.estCost ?? null,
    note: s.note || '',
    status: s.status,
    output: s.output || '',
    active: activeIds.has(s.id),
  };
}

// 로컬 직원(LM Studio 등)은 파일을 못 읽는다. 끝난 앞 단계가 결과에 적어 둔 보고서 파일(홈 폴더 안 .md/.txt)을
// HQ가 대신 읽어 붙여 준다. 홈 밖, 숨김 설정 파일, 다른 확장자는 건드리지 않는다.
const REPORT_PATH_RE = /\/[^\s'"`<>|]+?\.(?:md|txt)(?=$|[\s'"`<>|),.;:!?])/g;
// 폴더 이름에 띄어쓰기가 있는 경로는 백틱으로 감싸 적는다: `/Users/me/LLM 위키작업/일지/2026-12-05.md`
const QUOTED_REPORT_PATH_RE = /`(\/[^`\n<>|]+?\.(?:md|txt))`/g;
const SECRET_DIR_RE = /^(\.ssh|\.gnupg|\.aws|\.kube|\.docker|Library\/Keychains)(\/|$)/;
export function prevStepReports(task, { home = os.homedir(), maxChars = 5000, maxFiles = 2 } = {}) {
  const root = path.resolve(home) + path.sep;
  const seen = new Set();
  const out = [];
  const done = (task?.steps || []).filter((s) => s.status === '완료' && s.output).reverse();
  for (const s of done) {
    const outText = String(s.output);
    const found = [...[...outText.matchAll(QUOTED_REPORT_PATH_RE)].map((m) => m[1]), ...(outText.match(REPORT_PATH_RE) || [])];
    for (const raw of found) {
      if (out.length >= maxFiles) return out;
      const p = path.resolve(raw);
      if (seen.has(p) || !p.startsWith(root)) continue;
      if (SECRET_DIR_RE.test(p.slice(root.length))) continue;
      seen.add(p);
      try {
        const st = fs.statSync(p);
        if (!st.isFile()) continue;
        const real = fs.realpathSync(p);
        if (!real.startsWith(fs.realpathSync(root))) continue;
        const body = fs.readFileSync(real, 'utf8');
        const text = body.length > maxChars ? `${body.slice(0, maxChars)}\n…(이하 잘림)` : body;
        out.push({ path: p, step: s.title || s.id, text });
      } catch { /* 없거나 못 읽는 파일은 건너뛴다 */ }
    }
  }
  return out;
}

export function stepsPromptBlock(d, task, forEmpId = null, targetStepId = null) {
  const steps = task?.steps || [];
  if (!steps.length) return '';
  const doneCount = steps.filter((s) => s.status === '완료').length;
  const actSet = new Set(activeSteps(task).map((s) => s.id));
  const modeLabel = STEP_MODE_LABELS[task.stepMode === 'parallel' ? 'parallel' : 'serial'];
  const empName = (id) => (id === 'jay' ? `${d.owner?.name || ''} 대표`.trim() : (d.employees || []).find((e) => e.id === id)?.name || '미정');
  const resObj = (id) => (d.resources || []).find((r) => r.id === id);
  const resName = (id) => resObj(id)?.name || '';
  const totalCost = sumEstCost(task);
  const targetStep = targetStepId ? steps.find((s) => s.id === targetStepId) : null;
  const prevOutputs = steps
    .filter((s) => s.status === '완료' && s.output)
    .map((s, i) => `  [${i + 1}단계 · ${s.title} · ${empName(s.doneBy || s.assignee)}]\n  ${String(s.output).slice(0, 700).replace(/\n+/g, '\n  ')}`);
  const lines = [
    `AI 직원 협업 (${modeLabel} · ${doneCount}/${steps.length} 완료${totalCost ? ` · 예상 원가 ${totalCost.toLocaleString('ko-KR')}원` : ''})`,
    targetStep ? `★ 지금 내가 맡은 단계: ${targetStep.title} (${targetStep.id})${targetStep.note ? ` — ${targetStep.note}` : ''}` : '',
    task.sharedFolder ? `공유 폴더 (결과물 주고받는 곳): ${task.sharedFolder}` : '',
    ...steps.map((s, i) => {
      const isAct = actSet.has(s.id);
      const isMine = targetStepId ? s.id === targetStepId : (forEmpId && s.assignee === forEmpId && isAct);
      const tag = s.status === '완료' ? '완료' : isMine ? '내 차례 ★' : isAct ? '진행 차례' : s.status;
      const toolStrs = (s.tools || []).map((id) => {
        const o = resObj(id);
        if (!o) return '';
        const ref = [o.command, o.repo].filter(Boolean).join(' · ');
        return ref ? `${o.name}(${ref})` : o.name;
      }).filter(Boolean);
      const des = s.design ? resObj(s.design) : null;
      const meta = [empName(s.assignee), resName(s.resource), resName(s.browser), ...toolStrs, des ? `디자인:${des.name}` : '', s.estCost ? `예산 ${Number(s.estCost).toLocaleString('ko-KR')}원` : ''].filter(Boolean).join(' · ');
      const extra = [des?.rules ? `디자인 규칙: ${des.rules}` : '', des?.assetPath ? `에셋: ${des.assetPath}` : '', s.note ? `지침: ${s.note}` : '', s.output ? `결과: ${String(s.output).slice(0, 220)}` : ''].filter(Boolean).join(' / ');
      return `- [${tag}] ${i + 1}. ${s.title} (${s.id}, ${meta})${extra ? ` — ${extra}` : ''}`;
    }),
    prevOutputs.length ? `이전 단계 AI 직원 결과물 (반드시 이어받아 발전·검수하세요):\n${prevOutputs.join('\n')}` : '',
    '협업 단계를 끝내면 본인이 맡은 단계의 명확한 결과를 출력하세요 (MCP 사용 시 update_step 보고 가능).',
  ];
  return lines.filter(Boolean).join('\n');
}

// 메인 AI 가 한 줄 목표를 단계로 나눌 때 쓴다 (server.mjs delegateGoal)
export function splitGoalClauses(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return [];
  // 화살표 / 플러스 / 줄바꿈 / 한국어 연결어("하고", "쓰고", "만들고", "한 뒤", "그리고", 쉼표) 기준 분할
  // 명사 끝 "고"(로고·광고·참고·경고 등)의 오분할을 막기 위해 동사 연결어미만 분리한다
  let parts = cleaned
    .split(/\s*(?:->|→|\n|\+)\s*/)
    .flatMap((seg) => seg.split(/(?:한\s*(?:뒤|다음|후)에?\s+|그리고\s+|다음으로\s+|,\s*(?=.{3,}))/))
    .flatMap((seg) => seg.split(/(?<=(?:하고|쓰고|잡고|짜고|만들고|올리고|보내고|찾고|찍고|고치고|바꾸고|뽑고|넣고|돌리고|붙이고|줄이고|늘리고|지우고|읽고|받고|주고))\s+(?=.{3,})/))
    .map((s) => s.trim().replace(/^[\-•\d.)]+\s*/, '').replace(/[.,]+$/, '').trim())
    .filter((s) => s.length >= 3);
  parts = mergeNonTaskClauses(parts);
  if (parts.length <= 1) return [cleaned];
  // 너무 잘게 쪼개지지 않게 최대 5단계로 묶는다
  return parts.slice(0, 5);
}

export function inferClauseTeam(clause) {
  const s = String(clause || '').toLowerCase();
  if (/마케팅|홍보|sns|인스타|유튜브\s*(제목|설명|태그|업로드)|스레드|트위터|\bx\b|바이럴|광고|댓글/.test(s)) return 'marketing';
  if (/썸네일|디자인|배너|카드뉴스|로고|타이포|색감|시안|블렌더|3d|이미지|영상\s*편집|모션|리모션|remotion|hyperframes|하이퍼프레임|쇼츠|포스터/.test(s)) return 'design';
  if (/코딩|코드|버그|구현|개발|리팩터링|테스트|스크립트|api|서버|배포|빌드|오류|수정|깃허브|github|\bgit\b|레포|리포|커밋|이슈|\bpr\b|터미널|cli|npm|패키지/.test(s)) return 'dev';
  if (/조사|리서치|검색|트렌드|경쟁사|벤치마크|뉴스|소식|검증|qa|보안|출처|비교/.test(s)) return 'research';
  if (/이메일|메일|문의|일정|캘린더|정리|체크|점검|백업|감시|ram|알림|운영/.test(s)) return 'ops';
  if (/기획|대본|글쓰기|카피|초안|요약|번역|보고서|릴리즈|문서|전략|우선순위/.test(s)) return 'plan';
  return null;
}

// "이용자를 모아야 함" · "가입자를 늘리는 게 목표" · "~하기 위해" 처럼 할 일이 아니라 목적·필요를 말하는 절.
// 따로 단계로 떼면 그 절이 엉뚱한 직원에게 간다 (2026-12-05 t108). 앞 일(맨 앞이면 다음 일)에 붙인다.
const PURPOSE_CLAUSE_RE = /(위해서?|위함|하려고|하려면|되도록|하도록|게끔|목표(야|임|다|입니다|예요)?|목적(이야|임|이다|입니다)?)$/;
const NEED_CLAUSE_RE = /((아|어|해)야\s*(함|한다|해|돼|됨|합니다|해요|돼요|된다)?|필요(함|해|하다|합니다|해요)?)$/;
function isNonTaskClause(c) {
  const s = String(c || '').trim().replace(/[.!?~]+$/, '');
  if (PURPOSE_CLAUSE_RE.test(s)) return true;
  // "썸네일도 만들어야 해" 처럼 구체적인 일 종류가 보이면 할 일로 둔다
  return NEED_CLAUSE_RE.test(s) && !inferClauseTeam(s);
}
function mergeNonTaskClauses(parts) {
  const out = [];
  let lead = '';
  for (const p of parts) {
    if (isNonTaskClause(p)) {
      if (out.length) out[out.length - 1] = `${out[out.length - 1]}, ${p}`;
      else lead = lead ? `${lead}, ${p}` : p;
      continue;
    }
    out.push(lead ? `${lead}, ${p}` : p);
    lead = '';
  }
  if (lead) out.push(lead);
  return out;
}
