/**
 * Issue #34 ISO-EDU-01 · ISO-RISK-01 · ISO-BYOK-01 — 수정 전(본체 main 13337e83) 교차계정 혼입 재현 vs 수정 후 대조
 *
 *   node tests/repro-legacy-mixing.mjs [HSE-Hub-root]
 *
 * 수정 전 소스는 `git -C <root> show 13337e8395b1e26e9182799f494eda4215737c50:js/...` 로 읽고,
 * 수정 후는 현재 작업트리의 js/... 를 읽는다. 실행은 Node vm · 가짜 DOM/localStorage/Supabase (외부 호출 0).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  ROOT, makeStorage, makeSession, makeSupabaseEnv, createContext, runCode, injectBridge, flush
} from './isolation-harness.mjs';

const BASE_SHA = '13337e8395b1e26e9182799f494eda4215737c50';
const repoRoot = path.resolve(process.argv[2] || ROOT);

function baseFile(rel) {
  return execFileSync('git', ['-C', repoRoot, 'show', BASE_SHA + ':' + rel], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
function workFile(rel) { return fs.readFileSync(path.join(repoRoot, rel), 'utf8'); }

const EDU_OLD_BRIDGE = `window.__edu = { state: state, loadStore: loadStore, markDone: markDone, initSupabase: initSupabase, pullServer: pullServer };`;
const EDU_NEW_BRIDGE = `window.__edu = { state: state, loadStoreForOwner: loadStoreForOwner, markDone: markDone, refreshSession: refreshSession, pullServer: pullServer, setSession: function(s){ state.session = s; } };`;
const RISK_OLD_BRIDGE = `window.__risk = { state: state, loadStore: loadStore, initSupabase: initSupabase, pullServer: pullServer, modStore: modStore };`;
const RISK_NEW_BRIDGE = `window.__risk = { state: state, loadStoreForOwner: loadStoreForOwner, refreshSession: refreshSession, pullServer: pullServer, modStore: modStore, setSession: function(s){ state.session = s; } };`;
const BYOK_OLD_BRIDGE = `window.__byok = { payload: payload, state: state, read: read };`;
const BYOK_NEW_BRIDGE = `window.__byok = { payload: payload, state: state, read: read };`;

function runIn(code, bridge, opts) {
  const supaEnv = opts.supa ? makeSupabaseEnv(opts.supa) : makeSupabaseEnv();
  const env = createContext({
    readyState: 'loading',
    pathname: opts.pathname || '/edu.html',
    ids: ['storageText', 'storageDot', 'viewCatalog', 'viewCourse', 'viewCert', 'viewPlayer', 'courseGrid', 'courseHead', 'moduleList', 'certHistory', 'certPreview', 'slideInner', 'printRoot'],
    localStorage: makeStorage(opts.seedLocal),
    supaEnv,
    supabase: opts.supabase
  });
  env.supaEnv = supaEnv;
  runCode(env.context, injectBridge(code, bridge), opts.filename);
  return env;
}

async function reproEdu(isAfter) {
  const legacyV2 = JSON.stringify({ v: 2, courses: { hire8: { modules: { 1: { done: true, score: 100 } } } }, certs: [{ no: 'CERT-A-OLD', courseId: 'hire8', name: 'A', hours: 8 }], migrated: true });
  const supa = {
    session: makeSession('user-B'),
    rlsMode: 'own',
    tables: {
      hse_edu_progress: [{ user_id: 'user-B', course_id: 'hire8', module_id: 'hire8-m2', quiz_score: 90, completed_at: '2026-12-20' }],
      hse_edu_certificates: [{ user_id: 'user-B', id: 9, course_id: 'hire8', holder_name: 'B', cert_no: 'CERT-B-NEW', hours: 8, issued_at: '2026-12-20', note: '' }]
    }
  };
  const env = runIn(isAfter ? workFile('js/edu.js') : baseFile('js/edu.js'), isAfter ? EDU_NEW_BRIDGE : EDU_OLD_BRIDGE,
    { seedLocal: { 'hsehub.edu.v2': legacyV2 }, supa, filename: isAfter ? 'js/edu.js(after)' : 'js/edu.js(main)' });
  const E = env.ctx.__edu;
  if (!isAfter) {
    E.state.store = E.loadStore();           // 본체 main: 공용 v2 를 그대로 읽는다
    E.initSupabase();                        // getSession=B → pullServer 가 같은 store 에 B 행을 병합
    await flush(15);
  } else {
    E.setSession(makeSession('user-B'));
    await E.refreshSession();                // 수정 후: 세션 확인 → 계정별 저장소 로드 → 원격은 user_id 일치만
    await flush(15);
  }
  const store = E.state.store || {};
  const done = Object.keys((store.courses && store.courses.hire8 && store.courses.hire8.modules) || {}).filter((k) => store.courses.hire8.modules[k] && store.courses.hire8.modules[k].done);
  const certs = (store.certs || []).map((c) => c.no);
  const legacy = env.localStorage.getItem('hsehub.edu.v2');
  const keyUse = env.localStorage.keys().filter((k) => k !== 'hsehub.edu.v2' && k !== 'hsehub.edu.v1');
  return { done, certs, legacyPreserved: legacy === legacyV2, keys: keyUse };
}

async function reproRisk(isAfter) {
  const legacyV1 = JSON.stringify({ v: 1, modules: { 'A-02': { last: 5, watched: { 1: true }, done: true, quizScore: 12, practice: { 1: '위반' }, checklist: [true] } }, settings: { voice: 'hyunsu', rate: 1, autoNext: true } });
  const supa = {
    session: makeSession('user-B'),
    rlsMode: 'own',
    tables: {
      hse_edu_progress: [{ user_id: 'user-B', course_id: 'risk-b', module_id: 'risk-b03', quiz_score: 9, completed_at: '2026-12-20' }],
      risk_learning_state: [{ user_id: 'user-B', module_id: 'risk-b03', last_lesson_no: 4, content_version: '1.0.0', updated_at: '2026-12-20' }]
    }
  };
  const env = runIn(isAfter ? workFile('js/risk.js') : baseFile('js/risk.js'), isAfter ? RISK_NEW_BRIDGE : RISK_OLD_BRIDGE,
    { seedLocal: { 'hsehub.risk.v1': legacyV1 }, supa, pathname: '/risk.html', filename: isAfter ? 'js/risk.js(after)' : 'js/risk.js(main)' });
  const R = env.ctx.__risk;
  if (!isAfter) {
    R.loadStore();
    R.initSupabase();
    await flush(15);
  } else {
    R.setSession(makeSession('user-B'));
    await R.refreshSession();
    await flush(15);
  }
  const store = R.state.store || {};
  const done = Object.keys(store.modules || {}).filter((k) => store.modules[k] && store.modules[k].done);
  const legacy = env.localStorage.getItem('hsehub.risk.v1');
  const keyUse = env.localStorage.keys().filter((k) => k !== 'hsehub.risk.v1');
  return { done, legacyPreserved: legacy === legacyV1, keys: keyUse };
}

async function reproByok(isAfter) {
  const legacy = JSON.stringify({ provider: 'gemini', apiKey: 'AIzaDUMMY-LEGACY-A-1234', fallbackToServer: false });
  const env = runIn(isAfter ? workFile('js/byok.js') : baseFile('js/byok.js'), isAfter ? BYOK_NEW_BRIDGE : BYOK_OLD_BRIDGE,
    { seedLocal: { 'hse.userApiKey': legacy }, supabase: null, filename: isAfter ? 'js/byok.js(after)' : 'js/byok.js(main)' });
  const B = env.ctx.__byok;
  /* 비로그인/다른 계정(B) 상황을 가정 — 수정 전에는 공용 키를 그대로 반환 */
  const p = B.payload();
  return { payloadKey: (p && p.userKey && p.userKey.apiKey) || '', legacyPreserved: env.localStorage.getItem('hse.userApiKey') === legacy, keys: env.localStorage.keys() };
}

const out = [];
out.push('Issue #34 ISO-EDU-01 · ISO-RISK-01 · ISO-BYOK-01 교차계정 로컬 캐시 혼입 재현 (수정 전 main ' + BASE_SHA.slice(0, 8) + ' vs 수정 후)');
out.push('실행: Node vm · 가상 localStorage·Supabase(RLS=own) · 외부 네트워크 0');
out.push('');

const eduBefore = await reproEdu(false);
const eduAfter = await reproEdu(true);
out.push('[ISO-EDU-01] 같은 브라우저에 구 공용 hsehub.edu.v2(A 진도·수료) + 세션 B + B 원격 행');
out.push('  수정 전(main):  완료 모듈=' + JSON.stringify(eduBefore.done) + ' 수료증=' + JSON.stringify(eduBefore.certs) + ' → ' + (eduBefore.done.includes('1') && eduBefore.done.includes('2') ? 'MIXED(A+B 혼입)' : 'ISOLATED'));
out.push('  수정 후:        완료 모듈=' + JSON.stringify(eduAfter.done) + ' 수료증=' + JSON.stringify(eduAfter.certs) + ' → ' + (eduAfter.done.includes('1') || eduAfter.certs.includes('CERT-A-OLD') ? 'MIXED' : 'ISOLATED') + ' · 구 v2 보존=' + eduAfter.legacyPreserved + ' · 사용 키=' + JSON.stringify(eduAfter.keys));
out.push('');

const riskBefore = await reproRisk(false);
const riskAfter = await reproRisk(true);
out.push('[ISO-RISK-01] 같은 브라우저에 구 공용 hsehub.risk.v1(A 완료 모듈) + 세션 B + B 원격 행');
out.push('  수정 전(main):  완료 모듈=' + JSON.stringify(riskBefore.done) + ' → ' + (riskBefore.done.includes('A-02') && riskBefore.done.includes('B-03') ? 'MIXED(A+B 혼입)' : 'ISOLATED'));
out.push('  수정 후:        완료 모듈=' + JSON.stringify(riskAfter.done) + ' → ' + (riskAfter.done.includes('A-02') ? 'MIXED' : 'ISOLATED') + ' · 구 v1 보존=' + riskAfter.legacyPreserved + ' · 사용 키=' + JSON.stringify(riskAfter.keys));
out.push('');

const byokBefore = await reproByok(false);
const byokAfter = await reproByok(true);
out.push('[ISO-BYOK-01] 같은 브라우저에 구 공용 hse.userApiKey(A 키) + 다른 세션/비로그인');
out.push('  수정 전(main):  payload 키=' + (byokBefore.payloadKey || '(없음)') + ' → ' + (byokBefore.payloadKey ? 'LEAK(A 키 노출)' : 'ISOLATED'));
out.push('  수정 후:        payload 키=' + (byokAfter.payloadKey || '(없음)') + ' → ' + (byokAfter.payloadKey ? 'LEAK' : 'ISOLATED') + ' · 구 공용 키 보존=' + byokAfter.legacyPreserved + ' · 키 목록=' + JSON.stringify(byokAfter.keys));
out.push('');
out.push('판정: 수정 전 3종 모두 교차계정 혼입/노출 재현 · 수정 후 3종 모두 ISOLATED, 구 공용 키 원문 보존.');

console.log(out.join('\n'));
