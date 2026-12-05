// 자동 배분: 누가 (사람 또는 AI 직원), 어떤 리소스로, 왜.
// 1) 간단 규칙 (늘 동작, 한국어 어미를 떼고 비교)  2) 로컬 AI 가 있으면 다시 본다 (규칙보다 나쁠 때는 규칙 유지)
import { detectGate } from './gates.mjs';
import { affirmativeText } from './util.mjs';
import { pickOllamaModel } from './llm.mjs';
import { isGeneral } from './catalog.mjs';
import { pickBrowser, pickTools, pickDesigns, rankEmployeeSkills } from './tools.mjs';
import { pickAccount, evaluateAccountPolicy, resolveAccountBrowser } from './accounts.mjs';

const OLLAMA = process.env.AIHQ_OLLAMA_URL || 'http://127.0.0.1:11434';
const LMSTUDIO = process.env.AIHQ_LMSTUDIO_URL || 'http://127.0.0.1:1234';

async function getJson(url, opts = {}, ms = 2500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// 몸이나 현장, 내 얼굴과 목소리가 필요한 일
const HUMAN_STRONG = /(촬영|병원|치과|운동|헬스|하키|미팅|약속|방문|출근|퇴근|여행|재부팅|전원|포장|택배|송장\s*출력|컷\s*편집|capcut|캡컷|프리미어로|파이널\s*컷|라이브\s*방송|라이브\s*촬영|시장\s*가|은행\s*가|만나|식사|점심|저녁\s*먹|면접|상담|강의하기|출장)/i;
const HUMAN_WEAK = /(가기|전화|라이브|강의|은행|아버지|어머니|가족|친구)/;
// 결과물이 글이나 자료면 AI 일
const OUTPUT_WORDS = /(문구|글|대본|요약|정리|초안|계획|리스트|목록|조사|아이디어|제목|카피|번역|분석|기획|캘린더|체크리스트)/;
const AI_VERBS = /(찾기|찾아|검색|비교|조사|정리|요약|작성|만들기|만들어|문구|카피|편집|코딩|분석|번역|리서치|초안|써\s*줘|써줘|쓰기|뽑아|짜\s*줘|고쳐|수정|리뷰|테스트|기획|디자인|알아봐|추천)/;
export const HEAVY_WORDS = /(blender|블렌더|렌더|3d|모션|애니메이션|시뮬)/i;

// 할 일 종류 (할 일 말 ↔ 직원 프로필 말). why 는 화면에 보이는 이유
const CATS = [
  { why: '글쓰기', task: /(문구|카피|대본|설명란|캡션|제목|태그|공지|초안|답장|블로그|상세페이지|기획|캘린더|아이디어|써\s*줘|써줘|쓰기|작성|뽑아|짜\s*줘|소개\s*글|보도자료|멘트|문장|다듬|교정|퇴고|맞춤법|글\s*(써|쓰|작성))/, emp: /(글|문구|카피|대본|기획|제목|답장|마케팅|작성|콘텐츠|블로그|상세페이지|설명란)/ },
  { why: '자료 조사', task: /(조사|검색|트렌드|리서치|찾아|찾기|비교|분석|알아봐|시장|경쟁)/, emp: /(조사|검색|트렌드|리서치|분석|찾기|비교|출처)/ },
  { why: '요약, 정리', task: /(요약|정리|회의록|번역|영어로|한국어로|일본어로|문서)/, emp: /(요약|정리|번역|문서)/ },
  { why: '디자인', task: /(배너|썸네일|카드\s*뉴스|디자인|포스터|로고|이미지|그림|일러스트)/, emp: /(디자인|배너|썸네일|카드\s*뉴스|이미지|그림)/ },
  { why: '코딩', task: /(코드|코딩|개발|버그|테스트|스크립트|리팩터|리뷰|\bpr\b|랜딩\s*페이지|웹사이트|홈페이지|웹페이지|api|배포|git|깃|브랜치|에러|함수|npm|db|서버\s*설정|쿼리|sql|의존성|라이브러리|패키지|빌드|린트|lint|타입\s*에러|\bci\b|커버리지|엔드포인트|백엔드|프론트엔드|리팩토링|성능\s*개선)/i, emp: /(코딩|개발|버그|테스트|스크립트|리뷰|리팩터|코드|프로그래밍|웹페이지)/ },
  { why: 'Blender 작업', task: /(blender|블렌더|3d|렌더|모션|애니메이션|바이브코딩)/i, emp: /(영상|blender|바이브코딩|3d|모션)/i },
  { why: '컴퓨터 작업', task: /(예약|예매|사이트|브라우저|클릭|항공|비행기|표\s*찾|이메일|메일|gmail|hotmail|인박스|받은편지함|eldo|엘도|ego\s*lite|egolite|에고\s*라이트|ego-browser|aside|어사이드|컴퓨터\s*유즈|화면\s*조작|아이폰\s*미러링)/i, emp: /(컴퓨터\s*유즈|브라우저)/ },
  { why: '홍보', task: /(마케팅|홍보|광고\s*문구|sns)/i, emp: /(마케팅|홍보)/ },
];
const CODE_CAT = CATS.find((c) => c.why === '코딩');
// 확인이 필요한 일 중 코딩 직원이 맡아도 되는 것 (저장소, 패키지, 서버 일)
const CODE_GATE = /(git|깃|브랜치|npm|pypi|배포|\bdb\b|데이터베이스|\bpr\b|코드|스크립트|서버|캐시|패키지|레포|저장소|테이블)/i;
const FIND_WORDS = /(찾아|찾기|검색|알아봐|추천|비교)/;

// 한국어 어미와 조사를 뗀다 (번역해줘 → 번역)
const ENDINGS = ['해주세요', '해줘요', '해줘', '해봐', '해보기', '하기', '하고', '해서', '하는', '했던', '하자', '시켜', '해', '줘', '좀', '이랑', '에게', '에서', '으로', '들', '를', '을', '이', '가', '은', '는', '의', '에', '로', '와', '과', '랑', '도', '만'];
function stem(w) {
  let s = w;
  for (let i = 0; i < 3; i++) {
    const e = ENDINGS.find((x) => s.length > x.length + 1 && s.endsWith(x));
    if (!e) break;
    s = s.slice(0, -e.length);
  }
  return s;
}
export function tokens(s) {
  return String(s || '').toLowerCase().split(/[\s,./·()!?'"]+/).map(stem).filter((w) => w.length >= 2);
}
function tokenHit(taskTokens, profileTokens) {
  for (const t of taskTokens) {
    for (const p of profileTokens) {
      if (t === p) return t;
      // 영문 2~3글자(ai 등)가 gmail/detail 같은 다른 단어 내부에 오탐되는 것을 방지
      if (/^[a-z0-9]+$/.test(p) || /^[a-z0-9]+$/.test(t)) continue;
      if ((p.length >= 2 && t.includes(p)) || (t.length >= 2 && p.includes(t))) return t;
    }
  }
  return null;
}

const NAME_ALIASES = {
  claude: ['클로드'],
  codex: ['코덱스'],
  gemini: ['제미나이', '재미나이'],
  chatgpt: ['챗지피티', '지피티', 'gpt'],
  perplexity: ['퍼플렉시티'],
  grok: ['그록'],
  canva: ['캔바'],
  muse: ['뮤즈'],
  gemma: ['젬마'],
};

// 정해진 명령만 돌리는 직원: 자동화(script) 직원, 그리고 바깥 자동화가 직접 실행하고 결과만 남기는 보고 전용 직원.
// 이 직원들은 이름 전체를 불렀을 때만 일을 받고, 이름 첫 단어·스킬·키워드·자동 판단으로는 일을 받지 않는다.
export function isFixedRunEmployee(e) {
  return Boolean(e) && (e.engine === 'script' || /결과만\s*보고/.test(String(e.role || '')));
}

function fullNameHit(low, raw) {
  const full = String(raw || '').trim().toLowerCase();
  if (full.length < 2 || /^(로컬|내가)$/.test(full)) return false;
  return /^[a-z0-9]+$/.test(full) ? new RegExp(`(?<![a-z0-9])${full}(?![a-z0-9])`, 'i').test(low) : low.includes(full);
}

// 정해진 명령만 돌리는 직원을 이름 전체로 불렀는가
export function mentionsFullName(low, emp) {
  return [emp?.name, emp?.avatarName].filter(Boolean).some((raw) => fullNameHit(String(low || '').toLowerCase(), raw));
}

function mentionsEmployee(low, emp) {
  if (isFixedRunEmployee(emp)) return mentionsFullName(low, emp);
  const names = [emp.name, emp.avatarName].filter(Boolean);
  for (const raw of names) {
    const full = String(raw).trim().toLowerCase();
    if (full.length >= 2 && !/^(로컬|내가)$/.test(full)) {
      const hitFull = /^[a-z0-9]+$/.test(full) ? new RegExp(`(?<![a-z0-9])${full}(?![a-z0-9])`, 'i').test(low) : low.includes(full);
      if (hitFull) return true;
    }
    const short = full.split(/\s/)[0];
    if (short && short.length >= 2 && !/^(로컬|내가)$/.test(short)) {
      const hit = /^[a-z0-9]+$/.test(short) ? new RegExp(`(?<![a-z0-9])${short}(?![a-z0-9])`, 'i').test(low) : low.includes(short);
      if (hit) return true;
    }
  }
  const short = String(emp.name || '').split(/\s/)[0].toLowerCase();
  const aliases = NAME_ALIASES[short] || NAME_ALIASES[String(emp.id || '').toLowerCase()] || [];
  return aliases.some((a) => (/^[a-z0-9]+$/.test(a) ? new RegExp(`\\b${a}\\b`, 'i').test(low) : low.includes(a)));
}

const MEMORY_STOP = new Set(['오늘', '내일', '매일', '작업', '하기', '확인', '체크', '정리', '요약', '준비', '진행', '요청', '할일', '루틴', '시간', '오전', '오후', '아침', '저녁']);

export function memoryKeyFor(title) {
  const norm = String(title || '').toLowerCase().replace(/\d{1,2}:\d{2}|\d{1,2}\s*시|\d+\s*분마다/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (norm.length >= 2 && norm.length <= 28 && !MEMORY_STOP.has(norm)) return norm;
  const ts = tokens(title).filter((w) => w.length >= 2 && !MEMORY_STOP.has(w));
  return ts.slice(0, 2).join(' ');
}

export function learnAssignMemory(memory, title, assignee) {
  const out = memory && typeof memory === 'object' && !Array.isArray(memory) ? { ...memory } : {};
  if (!assignee) return out;
  const key = memoryKeyFor(title);
  if (!key || key.length < 2) return out;
  out[key] = assignee;
  const keys = Object.keys(out);
  if (keys.length > 80) for (const k of keys.slice(0, keys.length - 80)) delete out[k];
  return out;
}

function lookupMemory(text, employees, memory) {
  if (!memory || typeof memory !== 'object') return null;
  const low = String(text || '').toLowerCase();
  const entries = Object.entries(memory).sort((a, b) => b[0].length - a[0].length);
  for (const [phrase, assigneeId] of entries) {
    if (!phrase || phrase.length < 2) continue;
    if (!low.includes(phrase)) continue;
    if (assigneeId === 'jay') return { assignee: 'jay', emp: null, phrase };
    const e = employees.find((x) => x.id === assigneeId);
    if (e) return { assignee: e.id, emp: e, phrase };
  }
  return null;
}

function availableResource(resources, id) {
  const r = resources.find((x) => x.id === id);
  return r && r.status !== '꺼짐' ? r : null;
}

export const MACHINE_WORK_TAGS = [
  { key: 'daily', label: '일상 · 브라우저 · SNS', re: /(인스타|instagram|유튜브|youtube|스레드|threads|트위터|\bx\.com\b|댓글|답글|메일|이메일|gmail|ego\s*lite|브라우저|브리핑|요약|정리|알람|포스팅)/i },
  { key: 'code',  label: '코딩 · 문서 · 리서치', re: /(코드|코딩|개발|버그|테스트|깃허브|github|리서치|조사|분석|해부|reverse|기획|대본|스크립트)/i },
  { key: 'video', label: '영상 · 쇼츠 · 모션',   re: /(영상|쇼츠|shorts|릴스|모션|편집|remotion|hyperframes|ffmpeg|whisper|자막|비디오|mp4)/i },
  { key: '3d',    label: '3D · 블렌더 · 렌더',   re: /(blender|블렌더|3d|three\.?js|렌더|애니메이션|시뮬|모델링)/i },
  { key: 'local', label: '로컬 AI (LM Studio·Ollama)', re: /(ollama|lm\s*studio|로컬\s*ai|로컬\s*모델|gemma|llama|qwen)/i },
];

export function matchMachineWorkTag(task, emp) {
  const txt = `${task?.title || ''} ${task?.note || ''} ${(task?.skills || []).join(' ')}`;
  if (emp?.engine === 'local') return MACHINE_WORK_TAGS.find((t) => t.key === 'local');
  for (const tag of MACHINE_WORK_TAGS) {
    if (tag.key === '3d' && tag.re.test(txt)) return tag;
  }
  for (const tag of MACHINE_WORK_TAGS) {
    if (tag.key === 'video' && tag.re.test(txt)) return tag;
  }
  for (const tag of MACHINE_WORK_TAGS) {
    if (tag.key === 'local' && tag.re.test(txt)) return tag;
  }
  for (const tag of MACHINE_WORK_TAGS) {
    if ((tag.key === 'daily' || tag.key === 'code') && tag.re.test(txt)) return tag;
  }
  return null;
}

// 리소스(컴퓨터/멤버십): 프롬프트 명시 기계 > 담당 작업 태그(workTags) > 무거운 일(스튜디오) > 명시된 멤버십 > 직원의 기계 > 이 컴퓨터
export function pickResource(title, emp, resources) {
  const low = String(title).toLowerCase();
  const activeMachines = resources.filter((r) => r.kind === '기계' && r.status !== '꺼짐');
  const namedMachine = activeMachines.find((r) => !r.isThisMac && tokens(r.name).some((w) => w.length >= 3 && low.includes(w)));
  if (namedMachine) return namedMachine;
  const matchedTag = matchMachineWorkTag({ title }, emp);
  if (matchedTag) {
    const tagOwners = activeMachines.filter((r) => Array.isArray(r.workTags) && r.workTags.includes(matchedTag.key));
    if (tagOwners.length) {
      return tagOwners.find((r) => !r.isThisMac && (matchedTag.key === 'video' || matchedTag.key === '3d' || matchedTag.key === 'local'))
        || tagOwners.find((r) => r.isThisMac)
        || tagOwners[0];
    }
  }
  if (HEAVY_WORDS.test(title)) {
    const studio = activeMachines.find((r) => /스튜디오|studio/i.test(r.name));
    if (studio) return studio;
  }
  const namedOther = resources.find((r) => r.status !== '꺼짐' && !['기계', '폴더', '브라우저', '오픈소스', '디자인', '계정'].includes(r.kind) && tokens(r.name).some((w) => w.length >= 3 && low.includes(w)));
  if (namedOther) return namedOther;
  for (const id of emp?.resources || []) {
    const r = availableResource(resources, id);
    if (r && r.kind === '기계') return r;
  }
  return activeMachines.find((r) => r.isThisMac) || activeMachines[0] || null;
}

const result = (assignee, emp, resources, text, gate, why, extra = {}) => {
  const isAi = Boolean(assignee && assignee !== 'jay');
  const acc = pickAccount(text, resources);
  const r = isAi ? pickResource(text, emp, resources) : null;
  const accBr = acc ? resolveAccountBrowser(acc, resources) : null;
  const b = isAi ? pickBrowser(text, resources, accBr?.id || null) : null;
  const ts = isAi ? pickTools(text, resources, tokens) : [];
  const ds = isAi ? pickDesigns(text, resources, tokens) : [];
  const who = assignee === 'jay' ? '사람' : emp ? emp.name : '맞는 직원 없음';
  const extras = [r?.name, b?.name, ...ts.map((x) => x.name), ...ds.map((x) => x.name)].filter(Boolean);
  return {
    assignee,
    resource: r?.id || null,
    account: acc?.id || null,
    browser: b?.id || null,
    design: ds[0]?.id || null,
    tools: ts.map((x) => x.id),
    gate,
    reason: `${why} → ${who}${extras.length ? `, ${extras.join(' · ')}` : ''}`,
    engine: '간단 규칙',
    ...extra,
  };
};

function scoreEmployees(text, employees) {
  const tt = tokens(text);
  let best = null;
  for (const e of employees) {
    const profile = `${affirmativeText(e.role)} ${(e.tools || []).join(' ')} ${affirmativeText((e.manual || '').slice(0, 300))}`;
    let score = 0;
    let why = '';
    const skillHits = rankEmployeeSkills(text, e, tokens);
    if (skillHits.length) {
      // 발동 문구가 그대로 맞은 스킬은 크게, 세부 스킬 낱말 하나만 겹친 약한 매칭은 작게 친다
      const top = skillHits[0];
      score += top.strong ? 6 + Math.min(3, Math.floor(top.score / 4)) : 2;
      why = `스킬 · ${top.sk.name}`;
    }
    for (const c of CATS) if (c.task.test(text) && c.emp.test(profile)) { score += 3; why = why || c.why; }
    const hit = tokenHit(tt, tokens(profile));
    if (hit) { score += 2; why = why || `${hit} 작업`; }
    if (score > 0 && (!best || score > best.score)) best = { e, score, why };
  }
  return best;
}

export function ruleAssign(title, note, employees, resources, memory = null) {
  const text = `${title} ${note || ''}`;
  let gate = detectGate(text);
  const acc = pickAccount(text, resources);
  const policy = acc ? evaluateAccountPolicy(acc, text) : null;
  const ai = employees.filter(Boolean);
  // 계정 정책이 금지로 막아 둔 행동은 항상 대표에게 남긴다
  if (policy?.blocked) {
    return result('jay', null, resources, text, gate || policy.gate || null, `${acc.name} · ${policy.action.label} 금지됨`, { account: acc.id, accountBlocked: policy.message });
  }
  // 대표가 이 계정의 특정 행동을 명시적으로 "자동"으로 열어 두었으면 (결제·삭제 제외) 게이트를 푼다
  const explicitAuto = Boolean(policy && policy.level === 'allow' && policy.action && policy.action.key !== 'read' && gate !== '결제' && gate !== '삭제');
  if (explicitAuto) gate = null;
  if (policy?.level === 'approval' && !gate) gate = policy.gate || '게시';
  // 결제는 이름을 불렀더라도 늘 사람 (예: "Claude 멤버십 결제 갱신")
  if (gate === '결제') return result('jay', null, resources, text, gate, '결제가 들어간 일');
  const isCode = CODE_GATE.test(text) && ai.some((e) => CODE_CAT.emp.test(`${affirmativeText(e.role)} ${(e.tools || []).join(' ')}`));
  // 이름을 부르면 그 직원 (단, 결제 외 게이트는 그대로 달아 두어 대표 확인 전 시작 차단)
  const low = text.toLowerCase();
  for (const e of ai) {
    if (mentionsEmployee(low, e)) {
      return result(e.id, e, resources, text, gate, '이름을 불러서');
    }
  }
  // 다른 확인 일은 코딩 일이 아니면 사람 (로그인과 계정이 필요한 일)
  if (gate && !isCode) return result('jay', null, resources, text, gate, policy?.level === 'approval' ? `${acc.name} · ${policy.action.label} 승인 필요` : `${gate}가 들어간 일`);
  if (HUMAN_STRONG.test(text) && !OUTPUT_WORDS.test(text) && !FIND_WORDS.test(text)) return result('jay', null, resources, text, gate, '몸이나 현장이 필요한 일');
  // 대표가 이전 같은 유형의 일에서 직접 고른 담당 패턴이 있으면 최우선 반영
  const mem = lookupMemory(title, ai, memory);
  if (mem) return result(mem.assignee, mem.emp, resources, text, gate, '대표님 패턴 기억', { learned: true });
  // 연결 계정에 대표가 전담 AI 직원을 지정해 두었으면 그 직원에게 맡긴다
  const accEmp = acc?.assignee ? ai.find((e) => e.id === acc.assignee) : null;
  if (accEmp) return result(accEmp.id, accEmp, resources, text, gate, explicitAuto ? `${acc.name} 전담 · ${policy.action.label} 자동 허용` : `${acc.name} 전담 AI`, { pinnedAccountEmp: true });
  // 정해진 명령만 돌리는 직원은 이름 전체를 불렀을 때만 받는다 (위에서 처리). 스킬·키워드·일반 배정에서는 뺀다
  const thinkers = ai.filter((e) => !isFixedRunEmployee(e));
  const best = scoreEmployees(text, thinkers);
  if (best) return result(best.e.id, best.e, resources, text, gate, explicitAuto ? `${policy.action.label} 자동 허용` : best.why);
  if (HUMAN_WEAK.test(text) && !AI_VERBS.test(text)) return result('jay', null, resources, text, gate, '직접 하는 일');
  const accReadAuto = Boolean(acc && policy?.level === 'allow' && /(체크|확인|읽|모니터|정리|요약|브리핑|조회)/i.test(text));
  if (AI_VERBS.test(text) || explicitAuto || accReadAuto) {
    const cat = CATS.find((c) => c.task.test(text));
    const general = thinkers.find((e) => isGeneral(e)) || (explicitAuto || accReadAuto ? thinkers[0] || null : null);
    if (general && cat?.why !== '코딩') return result(general.id, general, resources, text, gate, explicitAuto ? `${policy.action.label} 자동 허용` : accReadAuto ? `${acc.name} 확인` : `${cat ? cat.why : 'AI 일'} (가장 가까운 직원)`);
    return { assignee: null, resource: null, account: acc?.id || null, browser: null, design: null, tools: [], gate, reason: ai.length ? 'AI 일 같지만 맞는 직원이 없음 · 담당을 골라 주세요' : 'AI 일 같아요 · 먼저 내 직원에서 쓰는 AI 를 추가해 주세요', engine: '간단 규칙', noMatch: true };
  }
  return { ...result('jay', null, resources, text, gate, ai.length ? '맞는 AI 직원이 없어서' : '아직 AI 직원이 없어서'), noMatch: true };
}

function assignPrompt(title, note, employees, hint) {
  const staff = employees.map((e) => {
    const sk = (e.skills || []).map((s) => `${s.name}${s.when ? `(${s.when.slice(0, 40)})` : ''}`).join(', ');
    return `- ${e.id}: ${e.name} | 역할: ${e.role || '없음'} | 도구: ${(e.tools || []).join(', ') || '없음'}${sk ? ` | 스킬: ${sk}` : ''}`;
  }).join('\n');
  return `너는 회사의 일 배분 담당이다. 새 할 일을 누가 할지 하나만 고른다.
선택지: "jay" (대표 본인) 또는 아래 AI 직원 아이디.

판단 기준
- 글쓰기, 문구, 대본, 요약, 번역, 정리, 조사, 분석, 기획, 코딩처럼 화면 안에서 끝나는 일은 몸이 필요 없다. 역할이 가장 가까운 AI 직원에게 준다.
- 사람에게는 몸, 현장, 대표의 얼굴과 목소리가 꼭 필요한 일만 준다 (촬영, 방문, 미팅, 운동, 라이브 방송, 포장).
- 결제는 늘 "jay".
- 역할이 딱 맞는 직원이 없어도 화면 안에서 끝나는 일이면 가장 가까운 AI 직원을 고른다.

예시
- "다음 영상 대본 써줘" → 글을 쓰는 AI 직원
- "경쟁 채널 영상 분석" → 조사나 분석을 하는 AI 직원
- "썸네일 문구 3안" → 글을 쓰는 AI 직원
- "아이폰으로 B롤 촬영" → "jay"
- "원단 샘플 주문해줘" → "jay"

AI 직원:
${staff}
${hint.assignee ? `\n간단 규칙의 추천 (참고만): ${hint.assignee} (${hint.reason})\n` : ''}
할 일: ${title}
메모: ${note || '없음'}

JSON 으로만 답하라. why 는 일의 핵심을 2~4 단어로 (예: "대본 쓰기", "항공권 비교").
{"assignee":"jay 또는 아이디","why":"..."}`;
}

export async function aiAssign(title, note, employees, resources, memory = null) {
  const hint = ruleAssign(title, note, employees, resources, memory);
  // 규칙이 확실한 경우 (결제 등 확인 일, 몸이 필요한 일, 이름을 부른 일, 대표 패턴 기억, 계정 전담 AI) 는 로컬 AI 에 묻지 않는다
  if (hint.assignee === 'jay' && !hint.noMatch) return { ...hint, engine: '간단 규칙' };
  if (/^이름을 불러서/.test(hint.reason) || hint.pinnedAccountEmp || hint.learned) return hint;
  // 로컬 AI 에게는 생각해서 일하는 직원만 보여 준다 (정해진 명령만 돌리는 직원은 이름 전체를 불렀을 때만)
  const thinkers = employees.filter((e) => !isFixedRunEmployee(e));
  if (!thinkers.length) return hint;
  const prompt = assignPrompt(title, note, thinkers, hint);
  let content = null;
  let engine = '';
  try {
    const model = await pickOllamaModel();
    if (!model) throw new Error('no model');
    const res = await getJson(`${OLLAMA}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: false, format: 'json', think: false, options: { temperature: 0 }, messages: [{ role: 'user', content: prompt }] }),
    }, 90000);
    content = res.message?.content;
    engine = `로컬 AI · ${model}`;
  } catch {
    const list = await getJson(`${LMSTUDIO}/v1/models`);
    const model = list.data?.find((m) => !/embed/i.test(m.id))?.id;
    if (!model) throw new Error('로컬 AI 없음');
    const res = await getJson(`${LMSTUDIO}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0, messages: [{ role: 'user', content: prompt }] }),
    }, 90000);
    content = res.choices?.[0]?.message?.content;
    engine = `로컬 AI · ${model}`;
  }
  let body = String(content || '').replace(/<think>[\s\S]*?<\/think>/g, '');
  if (body.includes('</think>')) body = body.split('</think>').pop();
  const m = body.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('JSON 없음');
  const p = JSON.parse(m[0]);
  const byId = new Map(thinkers.map((e) => [e.id, e]));
  let assignee = p.assignee === 'jay' ? 'jay' : byId.has(p.assignee) ? p.assignee : null;
  const text = `${title} ${note || ''}`;
  // 글쓰기나 분석처럼 화면 안에서 끝나는 일을 사람에게 돌리면 규칙을 따른다
  if ((assignee === 'jay' || assignee === null) && hint.assignee && hint.assignee !== 'jay') return { ...hint, engine: `${engine} (규칙 유지)` };
  if (!assignee) return { ...hint, engine };
  const emp = byId.get(assignee);
  const profile = (e) => `${affirmativeText(e?.role)} ${(e?.tools || []).join(' ')}`;
  // 코딩 일을 규칙이 코딩 직원에게 줬는데 로컬 AI 가 코딩 직원이 아닌 쪽을 고르면 규칙을 따른다
  const hintEmp = byId.get(hint.assignee);
  if (emp && hintEmp && CODE_CAT.task.test(text) && CODE_CAT.emp.test(profile(hintEmp)) && !CODE_CAT.emp.test(profile(emp))) return { ...hint, engine: `${engine} (규칙 유지)` };
  let why = String(p.why || '').replace(/[\s→]+/g, ' ').trim().slice(0, 30) || '로컬 AI 판단';
  // 사람에게 주면서 앞뒤가 안 맞는 긴 설명을 붙이면 짧은 말로 바꾼다
  if (assignee === 'jay' && (why.length > 16 || /ai|화면/i.test(why))) why = '직접 하는 일로 판단';
  return { ...result(assignee, emp, resources, text, hint.gate, why), engine };
}
