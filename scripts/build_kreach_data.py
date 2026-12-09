# -*- coding: utf-8 -*-
"""chemData.json 보강 — 화학물질정보처리시스템(KReACH, kreach.mcee.go.kr) 실조회 결과 반영.

사용법
  python3 scripts/build_kreach_data.py --raw /path/kreach_raw2.json   # 캐시된 조회결과 사용
  python3 scripts/build_kreach_data.py                                # 실시간 조회(약 2~3분)

하는 일
  1) 65종 전 CAS를 KReACH 통합검색(mttrList.do)으로 조회해 CAS 정확 일치 행만 채택
     (KReACH의 CAS 검색은 부분일치라 '67-63-0' → '467-63-0' 처럼 다른 물질이 섞임)
  2) 각 행의 '정보보기' 팝업(searchContentInfoPopup.do)에서 규제대상 함량정보
     (인체등유해성물질/사고대비물질/제한·금지·허가물질 고유번호 + 혼합물 함량기준 %) 수집
  3) 화관법 인체등유해성물질 지정 여부·고유번호·함량기준을 조회 결과로 확정
     (고시정보가 없으면 '비대상' — 예: 아세톤·에탄올·톨루엔)
  4) 산안법 관리대상/특별관리 함량기준은 별표 12 규정(혼합물 1% / 특별관리 0.1%,
     일부 특별관리 0.3%)으로 계산
  5) NCIS 링크를 KReACH 링크로 전면 교체

주의: 이 스크립트는 법령·고시 원문 대조용이며, 값을 추측으로 채우지 않는다.
"""
import argparse
import json
import re
import subprocess
import sys
import time
import urllib.parse

BASE = 'https://kreach.mcee.go.kr'
UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/120 Safari/537.36')
DATA = 'data/chemData.json'
FETCHED_AT = '2026-12-09'

# 산안법 시행규칙 별표 12 — 특별관리물질 중 혼합물 기준 0.3%인 물질(별표 12 제1호 124) 등)
SPECIAL_PCT_03 = {'68-12-2', '108-95-2'}   # N,N-디메틸포름아미드, 페놀
SPECIAL_PCT_03_NAMES = {'N,N-디메틸아세트아미드', '디부틸 프탈레이트', '2-메톡시에탄올',
                        '2-메톡시에틸 아세테이트', '1-브로모프로판', '2-브로모프로판',
                        '2-에톡시에탄올', '2-에톡시에틸 아세테이트', '와파린', '포름아미드'}

# 2025.9.26 시행 사고대비물질 신규 지정 3종(98~100) — 화학물질안전원고시 제2025-26호.
# 상위 규정수량만 고시에 표시되어 있고 하위 규정수량은 시행규칙 별표 3의2 최신본 확인 필요.
ACCIDENT_2025 = {
    '1330-20-7': {'no': 98, 'upper': '400'},
    '100-42-5': {'no': 99, 'upper': '200'},
}
ACCIDENT_2025_NOTE = ('상위 규정수량 {upper}톤(화학물질안전원고시 제2025-26호, 2025.9.26. 시행). '
                      '하위 규정수량은 화학물질관리법 시행규칙 [별표 3의2] 최신본에서 확인하세요.')


def curl(url, data=None, referer=None):
    cmd = ['curl', '-sS', '-m', '30', '-A', UA, '-b', '/tmp/kreach_cookie.txt',
           '-c', '/tmp/kreach_cookie.txt']
    if data:
        cmd += ['-H', 'X-Requested-With: XMLHttpRequest',
                '-H', 'Referer: ' + (referer or BASE + '/repwrt/mttr/kr/mttrList.do'),
                '--data', data]
    cmd.append(url)
    return subprocess.run(cmd, capture_output=True, text=True).stdout


def strip(s):
    s = re.sub(r'<br\s*/?>', ' ', s)
    s = re.sub(r'<[^>]+>', '', s)
    s = s.replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>').replace('&#39;', "'")
    return re.sub(r'\s+', ' ', s).strip()


def parse_list(html):
    m = re.search(r'class="total">([\d,]+)<', html)
    total = m.group(1) if m else None
    rows = []
    for tr in re.findall(r'<tr>(.*?)</tr>', html, flags=re.S):
        ids = re.findall(r"fn_pop_contentInfo\('(\d+)'\)", tr)
        tds = re.findall(r'<td[^>]*>(.*?)</td>', tr, flags=re.S)
        if len(tds) < 9:
            continue
        cas = strip(tds[0])
        if not re.match(r'^\d{2,7}-\d{2}-\d$', cas):
            continue
        rows.append({
            'mttrId': ids[0] if ids else None,
            'cas': cas,
            'en': strip(tds[1]).split('[이명')[0].strip(),
            'ko': strip(tds[2]).split('[이명')[0].strip(),
            'ke': strip(tds[3]),
            'identRaw': strip(' '.join(tds[4:-2])),
            'registered': strip(tds[-2]),
        })
    return total, rows


def parse_popup(html):
    regs = []
    for tr in re.findall(r'<tr>(.*?)</tr>', html, flags=re.S):
        tds = [strip(x) for x in re.findall(r'<td[^>]*>(.*?)</td>', tr, flags=re.S)]
        if len(tds) >= 3 and tds[0]:
            regs.append({'kind': tds[0], 'no': tds[1], 'limit': tds[2],
                         'note': tds[3] if len(tds) > 3 else ''})
    return regs


def fetch_one(cas, ko, en):
    for param, val in (('searchCasnoKeyword', cas), ('searchKrKeyword', ko), ('searchEnKeyword', en)):
        total, rows = parse_list(curl(BASE + '/repwrt/mttr/kr/mttrList.do?' + urllib.parse.urlencode({param: val})))
        exact = [r for r in rows if r['cas'] == cas]
        if exact:
            regs = []
            for r in exact:
                if not r['mttrId']:
                    continue
                regs += parse_popup(curl(BASE + '/repwrt/mttr/kr/popup/searchContentInfoPopup.do',
                                         'MTTR_ID=' + r['mttrId']))
                time.sleep(0.2)
            return {'rows': exact, 'regs': regs, 'how': param}
        time.sleep(0.2)
    return {'rows': [], 'regs': [], 'how': None}


def dedupe(regs):
    out, seen = [], set()
    for r in regs:
        k = (r['kind'], r['no'], r['limit'])
        if k in seen:
            continue
        seen.add(k)
        out.append(r)
    return out


def first_pct(text):
    """'인체급성유해성 : 25% 인체만성유해성 : 1%' → 25 (가장 큰 값) / '황산 및 이를 10% 이상…' → 10"""
    nums = [float(x) for x in re.findall(r'(\d+(?:\.\d+)?)\s*%', text or '')]
    if not nums:
        return None
    v = max(nums)
    return int(v) if v == int(v) else v


def num_label(v):
    return ('%g' % v) if v is not None else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', help='캐시된 KReACH 조회 결과 JSON')
    args = ap.parse_args()

    chem = json.load(open(DATA, encoding='utf-8'))
    raw = json.load(open(args.raw, encoding='utf-8')) if args.raw else {}

    report = {'toxic_to_n': [], 'toxic_to_y': [], 'regno_added': [], 'accident_added': [],
              'restricted_added': [], 'not_found': [], 'pct_mismatch': [], 'duties_fixed': []}

    for s in chem['substances']:
        cas, ko = s['cas'], s['ko']
        rec = raw.get(cas)
        if rec is None:
            rec = fetch_one(cas, ko, s['en'])
            raw[cas] = rec
            time.sleep(0.2)

        rows = rec.get('rows') or []
        regs = dedupe(rec.get('regs') or [])
        if not rows:
            report['not_found'].append(cas)

        h = s.setdefault('hwaryung', {})
        acc = h.setdefault('accident', {'designated': False})
        old_toxic = h.get('toxic')

        toxic_rows = [r for r in regs if r['kind'] == '인체등유해성물질']
        acc_rows = [r for r in regs if r['kind'] == '사고대비물질']
        res_rows = [r for r in regs if r['kind'] in ('제한물질', '금지물질', '허가물질')]

        # 화관법 인체등유해성물질(구 유독물질)
        if rows:
            h['toxic'] = 'y' if toxic_rows else 'n'
            h['toxicConf'] = 'h'
        if h['toxic'] == 'n':
            h['regNo'] = None
            h['limit'] = None
            h.pop('limitPct', None)
        if toxic_rows:
            t = toxic_rows[0]
            h['regNo'] = t['no']
            h['limit'] = t['limit'] or None
            h['limitPct'] = first_pct(t['limit'])
            h['limitKinds'] = [x.strip() for x in re.split(r'(?=인체급성|인체만성|생태)', t['limit'] or '') if x.strip()]
            if t.get('note'):
                h['limitNote'] = t['note']
        else:
            h.pop('limitNote', None)
            h.pop('limitKinds', None)

        if old_toxic != h.get('toxic'):
            (report['toxic_to_n'] if h['toxic'] == 'n' else report['toxic_to_y']).append(
                (cas, ko, old_toxic))
        if h.get('regNo'):
            report['regno_added'].append((cas, ko, h['regNo'], h.get('limit')))

        # 화관법 제한·금지·허가물질
        if res_rows:
            h['restricted'] = [{'kind': r['kind'], 'no': r['no'], 'limit': r['limit'],
                                'note': r.get('note') or ''} for r in res_rows]
            report['restricted_added'].append((cas, ko, [r['kind'] + ' ' + r['no'] for r in res_rows]))
        else:
            h.pop('restricted', None)

        # 화관법 사고대비물질
        if acc_rows:
            a = acc_rows[0]
            new_acc = not acc.get('designated')
            acc['designated'] = True
            acc['no'] = int(a['no']) if str(a['no']).isdigit() else a['no']
            acc['limitText'] = a['limit'] or None
            lp = first_pct(a['limit'])
            if acc.get('pct') and lp is not None and num_label(lp) != str(acc.get('pct')):
                report['pct_mismatch'].append((cas, ko, acc.get('pct'), lp))
            if lp is not None:
                acc['pct'] = num_label(lp)
            if a.get('note'):
                acc['note'] = a['note']
            if cas in ACCIDENT_2025 and not acc.get('lower'):
                acc['no'] = ACCIDENT_2025[cas]['no']
                acc['upper'] = ACCIDENT_2025[cas]['upper']
                acc['qtyNote'] = ACCIDENT_2025_NOTE.format(upper=ACCIDENT_2025[cas]['upper'])
            elif not acc.get('lower'):
                acc['qtyNote'] = '규정수량은 화학물질관리법 시행규칙 [별표 3의2](2025.10.1 시행, 97종)에 미수록 — 환경부 고시·최신 별표 확인 필요'
            if new_acc:
                report['accident_added'].append((cas, ko, a['no'], a['limit'], acc.get('lower'), acc.get('upper')))
        else:
            acc['designated'] = False
            for k in ('no', 'limitText', 'pct', 'lower', 'upper', 'star', 'qtyNote'):
                acc.pop(k, None)

        # 산안법 — 별표 12 혼합물 함량기준
        san = s.setdefault('sanan', {})
        if san.get('special') == 'y':
            pct = '0.3% 이상' if cas in SPECIAL_PCT_03 else '0.1% 이상'
            san['specialPct'] = pct
            san['limit'] = pct
            san['limitBasis'] = '특별관리물질 혼합물 기준(별표 12)'
            if cas == '7664-93-9':
                san['limitNote'] = 'pH 2.0 이하인 강산만 특별관리물질'
        elif san.get('managed') == 'y':
            san['specialPct'] = None
            san['limit'] = '1% 이상'
            san['limitBasis'] = '관리대상 유해물질 혼합물 기준(별표 12)'
        else:
            san['specialPct'] = None
            san['limit'] = None
            san.pop('limitBasis', None)

        # 옛 안내문(NCIS 확인) 정리 — 이제 KReACH 조회값으로 확정된 값을 적는다.
        note = s.get('note') or ''
        if 'NCIS' in note:
            if h.get('regNo'):
                note = note.split('인체등유해성물질 고유번호')[0].rstrip(' .') + '.'
                note += f" 인체등유해성물질 고유번호 {h['regNo']}, 함량기준 {h.get('limit') or ''}.".replace('  ', ' ')
            else:
                note = note.replace('인체등유해성물질 고유번호·함량기준은 NCIS에서 확인하세요.',
                                    '화관법 인체등유해성물질(구 유독물질) 지정 대상이 아닙니다(KReACH 조회).')
            s['note'] = note

        # KReACH 원문 메타 + 딥링크
        row = rows[0] if rows else {}
        s['kreach'] = {
            'ke': row.get('ke') or None,
            'mttrId': row.get('mttrId') or None,
            'url': BASE + '/repwrt/mttr/kr/mttrList.do?' + urllib.parse.urlencode({'searchCasnoKeyword': cas}),
            'registered': row.get('registered') or None,
            'designations': regs,
            'fetchedAt': FETCHED_AT,
        }

        # 링크 전면 교체 (NCIS → KReACH)
        links = [l for l in (s.get('links') or []) if 'ncis' not in (l.get('url') or '').lower()]
        kre = [{'label': 'KReACH 화학물질정보처리시스템', 'url': s['kreach']['url']}]
        s['links'] = kre + [l for l in links if 'KReACH' not in l.get('label', '')]

        # 화관법 미지정 물질의 유해화학물질 의무 문구 정리
        if h.get('toxic') == 'n' and not acc.get('designated'):
            before = list(s.get('duties') or [])
            s['duties'] = [d for d in before
                           if '유해화학물질' not in d and '영업허가' not in d and '취급시설' not in d]
            if len(before) != len(s['duties']):
                report['duties_fixed'].append((cas, ko, len(before) - len(s['duties'])))

    # meta
    meta = chem['meta']
    meta['dataAsOf'] = FETCHED_AT
    meta['sources']['kreach'] = {
        'label': '화학물질정보처리시스템(KReACH) 화학물질통합검색 — 인체등유해성물질·사고대비물질·제한·금지·허가물질 고유번호 및 혼합물 함량기준(%)',
        'url': BASE + '/repwrt/mttr/kr/mttrList.do',
    }
    meta['notice'] = ('함량기준(%)·고유번호·지정 여부는 2026-12-09 화학물질정보처리시스템(KReACH) 통합검색 '
                      '"규제대상함량정보" 조회값입니다(고시정보가 없으면 비대상). 사고대비물질 규정수량은 '
                      '화관법 시행규칙 [별표 3의2], 노출기준은 고용노동부 고시, 산안법 함량기준은 '
                      '안전보건규칙 [별표 12](혼합물 1%, 특별관리 0.1%·일부 0.3%) 기준입니다. '
                      'GHS 문구·위험물 유별·환경법 해당 여부는 자체 큐레이션 값으로, 확신도가 낮은 항목은 "확인"으로 표시됩니다. '
                      '최종 판단은 법령 별표 원문·제조사 MSDS로 확인하세요.')
    meta['disclaimer'] = '본 DB는 실무 참고용입니다. 법적 판단의 근거로 사용하지 말고 반드시 공식 원문을 확인하세요.'

    json.dump(chem, open(DATA, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    if not args.raw:
        json.dump(raw, open('scripts/kreach_cache.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

    print(json.dumps({k: (v if not isinstance(v, list) else v) for k, v in report.items()},
                     ensure_ascii=False, indent=1))
    print('substances:', len(chem['substances']),
          '| 인체등유해성물질:', sum(1 for x in chem['substances'] if x['hwaryung'].get('toxic') == 'y'),
          '| 사고대비:', sum(1 for x in chem['substances'] if (x['hwaryung'].get('accident') or {}).get('designated')),
          '| 함량기준 입력:', sum(1 for x in chem['substances'] if x['hwaryung'].get('limit')))


if __name__ == '__main__':
    sys.exit(main())
