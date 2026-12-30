/* ============================================================
   K HSE insight HUB — 하위 페이지 브랜드명 (2026-12-14)
   ------------------------------------------------------------
   사용자 제보(IMG_9764): edu·risk·jsa 상단 브랜드명이 'HSE-Hub'로 남아
   첫 화면(관리자 설정값 「K HSE insight HUB」)과 달랐다.

   · 첫 화면(index.html)은 관리자 설정(settings.js → HU.applySettings)이
     #siteTitle / #siteSubtitle 을 그리고 있다.
   · 하위 페이지에는 settings.js 가 없어 정적 기본값만 보였다.
   이 파일은 하위 페이지에서
     1) 정적 기본값(HTML)을 첫 화면과 같은 「K HSE insight HUB」로 맞추고,
     2) 관리자 설정값이 있으면(localStorage 캐시 → public.site_settings) 그것으로 덮어쓴다.
   값이 없거나 요청이 실패하면 기본값을 그대로 둔다(빈칸으로 만들지 않는다).
   ============================================================ */
(function () {
  'use strict';

  var SB_URL = 'https://brvimcswnwizbmipukpe.supabase.co';
  var SB_KEY = 'sb_publishable_dt_CFcIjLcnSr5mnChZeRQ_lXGqrBHe';
  var LS_KEY = 'hsehub.settings.v1';
  var DEFAULT_TITLE = 'K HSE insight HUB';
  var DEFAULT_SUB = '안전보건 통합 플랫폼';

  function $(id) { return document.getElementById(id); }

  function apply(title, sub) {
    var t = String(title || '').trim();
    var s = String(sub || '').trim();
    var nameEl = $('siteTitle');
    var subEl = $('siteSubtitle');
    if (nameEl) nameEl.textContent = t || DEFAULT_TITLE;
    if (subEl) subEl.textContent = s || DEFAULT_SUB;
  }

  function fromCache() {
    try {
      var raw = localStorage.getItem(LS_KEY);
      if (!raw) return null;
      var v = JSON.parse(raw);
      var site = (v && v.site) || null;
      return site && site.title ? site : null;
    } catch (e) { return null; }
  }

  function fromRemote() {
    try {
      return fetch(SB_URL + '/rest/v1/site_settings?select=settings&id=eq.1', {
        headers: { apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY },
        cache: 'no-store'
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (rows) {
        var row = rows && rows[0];
        var site = row && row.settings && row.settings.site;
        return site && site.title ? site : null;
      }).catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }

  function boot() {
    /* 1) 정적 기본값 먼저(설정이 없어도 첫 화면과 같은 이름) */
    apply(DEFAULT_TITLE, DEFAULT_SUB);
    /* 2) 캐시된 관리자 설정이 있으면 즉시 반영 */
    var cached = fromCache();
    if (cached) apply(cached.title, cached.subtitle);
    /* 3) 서버 설정으로 최종 확인 */
    fromRemote().then(function (site) {
      if (site) apply(site.title, site.subtitle);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
