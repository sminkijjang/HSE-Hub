/**
 * KOSHA GUIDE(기술지원규정) 전용 검색 API
 * GET /api/kosha-guide?q=<검색어>&limit=<1~12>
 *
 * - data/koshaGuides.json : 산업안전포털에서 수집한 전체 목록(현행 1,039 · 폐지 683)
 * - 스마트검색 실시간 보완 : 지침 본문 발췌
 * ※ KOSHA GUIDE는 법적 강제 의무가 아닌 안전보건공단 기술지침(권고 기준)입니다.
 */
'use strict';

const { searchKosha } = require('./_kosha');
const RL = require('./_ratelimit');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'GET') { res.status(405).json({ error: 'method_not_allowed' }); return; }

  /* IP 기준 레이트리밋 + 전역 일일 상한 */
  const gate = RL.guard(req, res, 'kosha-guide');
  if (!gate.ok) return;

  const query = String((req.query && req.query.q) || '').trim();
  const limitRaw = Number((req.query && req.query.limit) || 6);
  const limit = Math.max(1, Math.min(12, Number.isFinite(limitRaw) ? limitRaw : 6));

  if (!query) { res.status(400).json({ error: 'missing_query', message: 'q 파라미터가 필요합니다.' }); return; }
  if (query.length > 80) { res.status(400).json({ error: 'query_too_long' }); return; }

  const data = await searchKosha(query, { limit });
  res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=1200');
  res.status(200).json(Object.assign({ generatedAt: new Date().toISOString() }, data));
};

module.exports.config = { maxDuration: 20 };
