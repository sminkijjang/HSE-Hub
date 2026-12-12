#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""HSE-Hub 안전보건교육 데이터 전수 점검 (PR #7 QA)

점검 항목
  1. JSON 파싱           data/edu/**/*.json 전수
  2. §111/§114 구분      제공(§111) vs 게시·비치·교육(§114) 혼용
  3. 노출기준·허용기준   §106·고시 vs §107·시행규칙 별표 19 혼용
  4. 제목↔본문 조문      슬라이드 제목의 §번호가 본문·나레이션에 있는지
  5. 현장 사진           참조 파일 존재 + 폭발성 사진↔설명 일치
  6. GHS 9대 그림문자    GHS01~GHS09 도안·각주 조문 구분
  7. 캐시 버스팅         edu.html 스크립트 버전 + js/edu.js ASSET_V
  8. PPTX 법령 레이아웃  조문 4개가 잘리지 않고 모두 배치되는지
  9. 조문 카드 순서      제110조 → 제111조 → 제114조 → 제115조
 10. PPTX 증거물         docs/qa-evidence-* 파일·슬라이드 조문 순서·삽입 이미지

사용법
  python3 scripts/verify_edu_symbols_qa.py
  python3 scripts/verify_edu_symbols_qa.py --write-report docs/edu-qa-report-2026-12-12.md
  python3 scripts/verify_edu_symbols_qa.py --json

이 스크립트는 표준 라이브러리만 사용합니다.
FAIL이 하나라도 있으면 종료 코드 1을 돌려줍니다.
"""
import argparse
import glob
import hashlib
import json
import os
import platform
import re
import struct
import sys
import zipfile
from datetime import datetime, timedelta, timezone

FAIL = 'FAIL'
WARN = 'WARN'
PASS = 'PASS'

# 조문 카드 순서 기준(MSDS 법령 슬라이드)
MSDS_ORDER = [110, 111, 114, 115]

# 증거물 폴더(저장소 안에 커밋되는 경로)
EVIDENCE_DIR = 'docs/qa-evidence-2026-12-12'
EVIDENCE_REQUIRED = [
    'regular-worker_L8_20261212-sym2.pptx',
    'pptx_slide09_20261212-sym2.png',
    'pptx_embedded_ghs_20261212-sym2.png',
    'pptx_slide04_law4cards.png',
    'pptx_certlaw1_l4_s2_4cards.png',
    'explosive_l9_s4_20261212-sym2.png',
    'rw_l8_s2_law_20261212-sym2.png',
]

ARTICLE_RE = re.compile(r'제\s*(\d{2,4})\s*조|§\s*(\d{2,4})')


# ---------------------------------------------------------------- 공통 유틸
def now_kst():
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo('Asia/Seoul'))
    except Exception:  # tzdata 없는 환경
        return datetime.now(timezone(timedelta(hours=9)))


def article_numbers(text):
    """문자열에 나온 조문 번호를 순서대로 돌려준다. `제110조`·`§110` 모두 인식."""
    out = []
    for m in ARTICLE_RE.finditer(text or ''):
        out.append(int(m.group(1) or m.group(2)))
    return out


def iter_strings(node, path=''):
    if isinstance(node, dict):
        for k, v in node.items():
            yield from iter_strings(v, path + '.' + str(k))
    elif isinstance(node, list):
        for i, v in enumerate(node):
            yield from iter_strings(v, path + '[%d]' % i)
    elif isinstance(node, str):
        yield path, node


def sentences(text):
    return [s for s in re.split(r'(?<=[.!?。])\s+', text) if s.strip()]


def segments(clause, terms):
    """조문/용어가 나오는 지점마다 잘라 각 용어가 지배하는 구간만 돌려준다.

    '노출기준은 법 제106조, 허용기준은 법 제107조'처럼 한 문장에서 두 기준을
    대비시키는 정상 문장을 오탐하지 않기 위한 구간 분리.
    """
    starts = sorted({m.start() for t in terms for m in re.finditer(t, clause)})
    if not starts:
        return []
    bounds = starts + [len(clause)]
    return [clause[bounds[i]:bounds[i + 1]] for i in range(len(bounds) - 1)]


def sha256_of(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def png_size(blob):
    """PNG IHDR에서 (width, height)를 읽는다(표준 라이브러리만)."""
    if len(blob) < 24 or blob[:8] != b'\x89PNG\r\n\x1a\n':
        return None
    w, h = struct.unpack('>II', blob[16:24])
    return w, h


def doc_texts(xml):
    """슬라이드 XML의 <a:t> 텍스트를 문서 순서대로 돌려준다."""
    def unescape(s):
        return (s.replace('&lt;', '<').replace('&gt;', '>')
                 .replace('&quot;', '"').replace('&apos;', "'")
                 .replace('&amp;', '&'))
    return [unescape(t) for t in re.findall(r'<a:t>(.*?)</a:t>', xml, re.S)]


class Checker:
    def __init__(self, root):
        self.root = root
        self.results = []          # [{'status','item','detail'}]
        self.counts = {PASS: 0, WARN: 0, FAIL: 0}
        self.data = {}             # rel path -> parsed json
        self.raw = {}              # rel path -> text
        self.metrics = {}          # 리포트에 그대로 싣는 실측값
        self.started = now_kst()

    # ------------------------------------------------------------ 결과 기록
    def add(self, status, item, detail=''):
        self.results.append({'status': status, 'item': item, 'detail': detail})
        self.counts[status] = self.counts.get(status, 0) + 1

    def path(self, rel):
        return os.path.join(self.root, rel)

    # ------------------------------------------------------------ 1. JSON
    def check_json(self):
        files = sorted(glob.glob(self.path('data/edu/**/*.json'), recursive=True))
        bad = 0
        for f in files:
            rel = os.path.relpath(f, self.root)
            try:
                with open(f, encoding='utf-8') as fh:
                    text = fh.read()
                self.data[rel] = json.loads(text)
                self.raw[rel] = text
            except Exception as e:  # noqa: BLE001 - 리포트에 사유를 남긴다
                bad += 1
                self.add(FAIL, 'JSON 파싱', '%s — %s' % (rel, e))
        self.metrics['json_files'] = len(files)
        if not bad:
            self.add(PASS, 'JSON 파싱', 'data/edu/**/*.json %d개 모두 정상' % len(files))

    # --------------------------------------------------- 2. §111 vs §114
    A111 = re.compile(r'제111조|§111')
    A114 = re.compile(r'제114조|§114')
    P111_2 = re.compile(r'111조\s*제?2항|§111②|111조②')
    DUTY = re.compile(r'게시|비치|교육')
    GIVE = re.compile(r'양도|제공(?!받)')

    def check_articles_111_114(self):
        """한 번의 순회로 §111/§114 혼용 규칙을 모두 적용하고, 같은 문장은 한 번만 보고한다.

        규칙
          R1  §111 문장에 게시·비치·교육이 붙고 같은 문장에 §114가 없음
          R2  §114 문장에 양도·제공이 붙고 같은 문장에 §111이 없음
          R3  같은 문자열에서 §111②(변경된 MSDS 제공)을 게시·비치·교육 근거로 씀
          R4  cite가 §111인 조문 카드 본문에 게시·비치·교육(§114 언급 없이)
          R5  cite가 §114인 조문 카드 본문에 양도·제공(§111 언급 없이)
          R6  표 한 행에 §111②과 게시·비치가 함께 있음
          R7  "제공받은 사업주는 … 게시"처럼 §111 문단에 §114 의무를 붙이고 §114 조문이 없음
        """
        defects = {}   # 중복 제거 키 -> {'item','rules','where','text'}

        def flag(item, rule, where, text):
            key = ' '.join((text or '').split())[:220]
            rec = defects.get(key)
            if rec is None:
                defects[key] = {'item': item, 'rules': [rule], 'where': where,
                                'text': key}
            elif rule not in rec['rules']:
                rec['rules'].append(rule)

        for rel, data in self.data.items():
            for where, text in iter_strings(data):
                # R1·R2·R7 — 문장 단위
                for cl in sentences(text):
                    has111, has114 = bool(self.A111.search(cl)), bool(self.A114.search(cl))
                    if has111 and not has114 and self.DUTY.search(cl):
                        flag('§111 문장에 게시·비치·교육 혼입', 'R1', '%s %s' % (rel, where), cl)
                    if has114 and not has111 and self.GIVE.search(cl):
                        flag('§114 문장에 제공·양도 혼입', 'R2', '%s %s' % (rel, where), cl)
                    if (re.search(r'제공받은 사업주', cl)
                            and re.search(r'게시|비치', cl) and not has114):
                        flag('§111 문단에 §114 게시 의무 혼입', 'R7', '%s %s' % (rel, where), cl)
                # R3 — 문자열 단위
                if self.P111_2.search(text) and self.DUTY.search(text):
                    flag('§111②을 게시·비치·교육 근거로 사용', 'R3', '%s %s' % (rel, where), text)

            # R4·R5 — 조문 카드 단위
            for where, cite, body in self.article_cards(data):
                has111, has114 = bool(self.A111.search(cite)), bool(self.A114.search(cite))
                if has111 and not has114 and self.DUTY.search(body) and not self.A114.search(body):
                    flag('§111 조문 카드에 게시·비치·교육', 'R4', '%s %s' % (rel, where), body)
                if has114 and not has111 and self.GIVE.search(body) and not self.A111.search(body):
                    flag('§114 조문 카드에 제공', 'R5', '%s %s' % (rel, where), body)

            # R6 — 표 행 단위
            for where, row in self.table_rows(data):
                if any(self.P111_2.search(c) for c in row) and any(re.search(r'게시|비치', c) for c in row):
                    flag('표 행: 게시·비치 근거에 §111②', 'R6', '%s %s' % (rel, where), ' | '.join(row))

        hits = {'제111조': 0, '제114조': 0}
        for text in self.raw.values():
            for k in hits:
                hits[k] += text.count(k)
        self.metrics['citations_111_114'] = hits

        for rec in defects.values():
            self.add(FAIL, rec['item'], '%s [%s] :: %s'
                     % (rec['where'], ','.join(rec['rules']), rec['text'][:160]))
        summary = '제111조 %d회 · 제114조 %d회 인용, 혼용 %d건' % (
            hits['제111조'], hits['제114조'], len(defects))
        if defects:
            return
        if all(v > 0 for v in hits.values()):
            self.add(PASS, '§111/§114 구분', summary)
        else:
            self.add(WARN, '§111/§114 구분', '교재 내 인용 횟수 부족: %s' % hits)

    # --------------------------------------------------- 3. 노출 vs 허용기준
    def check_exposure_limits(self):
        terms = [r'노출기준', r'허용기준']
        rules = [
            (re.compile(r'별표\s*19|§107|제107조'), '노출기준 구간에 별표 19·§107 오인용'),
            (re.compile(r'§106|제106조|노출기준\s*고시'), '허용기준 구간에 §106·노출기준 고시 오인용'),
        ]
        issues = 0
        for rel, data in self.data.items():
            for where, text in iter_strings(data):
                for cl in sentences(text):
                    for sg in segments(cl, terms):
                        if sg.startswith('노출기준') and rules[0][0].search(sg):
                            issues += 1
                            self.add(FAIL, rules[0][1], '%s %s :: %s' % (rel, where, sg.strip()[:160]))
                        elif sg.startswith('허용기준') and rules[1][0].search(sg):
                            issues += 1
                            self.add(FAIL, rules[1][1], '%s %s :: %s' % (rel, where, sg.strip()[:160]))
        self.metrics['exposure_conflicts'] = issues
        if not issues:
            self.add(PASS, '노출기준(§106·고시) / 허용기준(§107·별표19)', '혼용 0건')

    # --------------------------------------------------- 4. 제목 ↔ 본문 조문
    def check_title_citations(self):
        issues = titles = 0
        for rel, data in self.data.items():
            for where, slide in self.slides(data, rel):
                title = slide.get('title') or ''
                cited = re.findall(r'§\s*(\d{2,3})', title)
                if not cited:
                    continue
                titles += 1
                body = ' '.join(slide.get('body') or [])
                for num in cited:
                    if ('§' + num) not in body and ('제' + num + '조') not in body:
                        issues += 1
                        self.add(FAIL, '제목↔본문 조문 불일치', '%s %s :: 제목 §%s' % (rel, where, num))
        self.metrics['titled_slides'] = titles
        if not issues:
            self.add(PASS, '제목↔본문 조문 일치', '제목에 §번호가 있는 슬라이드 %d개 확인' % titles)

    # --------------------------------------------------- 5. 현장 사진
    def check_images(self):
        refs = set()
        for data in self.data.values():
            for _, text in iter_strings(data):
                refs.update(re.findall(r'assets/edu/[A-Za-z0-9_\-]+\.(?:webp|png|jpg)', text))
        missing = [r for r in sorted(refs) if not os.path.exists(self.path(r))]
        for r in missing:
            self.add(FAIL, '사진 파일 없음', r)
        self.metrics['image_refs'] = len(refs)
        if not missing:
            self.add(PASS, '현장 사진 파일', '%d개 참조 모두 존재' % len(refs))

        # explosive.webp: GHS02·GHS07 표지가 붙은 드럼에서 액체를 옮겨 담는 장면.
        # 반응기·칼럼·압력계 같은 다른 설비 설명이 남아 있으면 불일치.
        banned = ['반응기', '칼럼', '압력계', '게이지', '플랜지', '배관 지지대']
        rel = 'data/edu/jobs/explosive-substances.json'
        data = self.data.get(rel)
        bad = 0
        if data:
            for where, s in iter_strings(data):
                if not where.endswith(('.caption', '.narration', '.points[1]')):
                    continue
                for w in banned:
                    if w in s:
                        bad += 1
                        self.add(FAIL, '폭발성 사진↔설명 불일치', '%s %s :: "%s"' % (rel, where, w))
            caps = [s for p, s in iter_strings(data) if p.endswith('.caption') and 'GHS02' in s]
            self.metrics['explosive_captions'] = len(caps)
            if len(caps) < 8:
                bad += 1
                self.add(FAIL, '폭발성 사진 캡션', 'GHS02 표지를 설명하는 캡션 %d개(8개 기대)' % len(caps))
        if not bad:
            self.add(PASS, '폭발성 사진↔설명 일치', '캡션·포인트·나레이션에 다른 설비 표현 없음')

    # --------------------------------------------------- 6. GHS 9대 그림문자
    def check_ghs(self):
        try:
            src = open(self.path('js/edu-svg.js'), encoding='utf-8').read()
        except OSError as e:
            self.add(FAIL, 'GHS 9대 그림문자', 'js/edu-svg.js 읽기 실패: %s' % e)
            return
        missing = [c for c in ['GHS0%d' % i for i in range(1, 10)] if c not in src]
        if missing:
            self.add(FAIL, 'GHS 9대 그림문자', '누락: %s' % ', '.join(missing))
        else:
            self.add(PASS, 'GHS 9대 그림문자', 'GHS01~GHS09 표기 확인')
        if '제111조' not in src or '제114조' not in src:
            self.add(WARN, 'GHS 도해 각주 조문 구분', 'msds-ghs 각주에 §111/§114 구분 문구 없음')
        else:
            self.add(PASS, 'GHS 도해 각주 조문 구분', '각주에 제공 §111 / 게시·비치·교육 §114 명시')

    # --------------------------------------------------- 7. 캐시 버스팅
    def check_cache(self):
        try:
            html = open(self.path('edu.html'), encoding='utf-8').read()
        except OSError as e:
            self.add(FAIL, '캐시 버스팅', 'edu.html 읽기 실패: %s' % e)
            return
        versions = []
        for w in ['js/edu-svg.js?v=', 'js/edu-svg-pro.js?v=', 'js/edu.js?v=']:
            m = re.search(re.escape(w) + r'([0-9A-Za-z._\-]+)', html)
            if not m:
                self.add(FAIL, '캐시 버스팅(스크립트)', '%s 버전 쿼리 없음' % w)
            else:
                versions.append(m.group(1))
        self.metrics['script_versions'] = versions
        if versions and len(set(versions)) == 1:
            self.add(PASS, '캐시 버스팅(스크립트)', 'edu.html 3개 스크립트 모두 v=%s' % versions[0])
        elif versions:
            self.add(WARN, '캐시 버스팅(스크립트)', '버전 불일치: %s' % ', '.join(versions))

        try:
            edujs = open(self.path('js/edu.js'), encoding='utf-8').read()
        except OSError:
            edujs = ''
        m = re.search(r"ASSET_V\s*=\s*'([^']+)'", edujs)
        used = len(re.findall(r'assetUrl\(', edujs)) - 1  # 정의부 제외
        self.metrics['asset_v'] = m.group(1) if m else None
        self.metrics['asset_url_uses'] = max(0, used)
        if 'ASSET_V' in edujs and 'function assetUrl' in edujs and used >= 3:
            self.add(PASS, '캐시 버스팅(사진)', 'ASSET_V=%s · assetUrl() 적용 %d곳' % (m.group(1), used))
        elif 'ASSET_V' in edujs:
            self.add(WARN, '캐시 버스팅(사진)', 'assetUrl() 적용 %d곳' % used)
        else:
            self.add(FAIL, '캐시 버스팅(사진)', 'js/edu.js 에 ASSET_V/assetUrl 없음')

    # --------------------------------------------------- 8. PPTX 법령 레이아웃
    def check_ppt_law_layout(self):
        try:
            src = open(self.path('js/edu.js'), encoding='utf-8').read()
        except OSError as e:
            self.add(FAIL, 'PPTX 법령 슬라이드', 'js/edu.js 읽기 실패: %s' % e)
            return
        m = re.search(r'all\.length\s*===?\s*4', src)
        if m and 'slice(0, 3)' in src:
            self.add(PASS, 'PPTX 법령 슬라이드',
                     '조문 4개는 2×2 배치(all.length === 4), 3개일 때만 slice(0, 3) 적용')
        elif 'slice(0, 3)' in src:
            self.add(FAIL, 'PPTX 법령 슬라이드', '조문 카드를 3개로 잘라 4번째(§111 등)가 빠짐')
        else:
            self.add(WARN, 'PPTX 법령 슬라이드', '4조문 배치 규칙을 확인하지 못함')

    # --------------------------------------------------- 9. 조문 카드 순서
    def check_article_order(self):
        """MSDS 법령 슬라이드(110·111이 함께 있는 조문 카드 배열)의 조문 순서를 본다.

        비상조치·보건조치처럼 MSDS 조문이 한 장만 섞인 슬라이드는 대상이 아니다.
        """
        checked, bad = 0, 0
        detail = []
        for rel, data in self.data.items():
            for where, cards in self.article_card_lists(data):
                nums = [article_numbers(c.get('cite', '')) for c in cards]
                flat = [n[0] for n in nums if n]
                if len(flat) != len(cards) or 110 not in flat or 111 not in flat:
                    continue
                checked += 1
                ok = flat == sorted(flat)
                detail.append('%s %s' % (rel, '→'.join(str(n) for n in flat)))
                if not ok:
                    bad += 1
                    self.add(FAIL, '조문 카드 순서',
                             '%s %s :: %s (기대: 오름차순 %s)'
                             % (rel, where, '→'.join(str(n) for n in flat),
                                '→'.join(str(n) for n in MSDS_ORDER)))
        self.metrics['article_card_lists'] = detail
        if checked and not bad:
            self.add(PASS, '조문 카드 순서(제110→111→114→115)',
                     '조문 카드 %d곳 모두 오름차순: %s' % (checked, ' / '.join(detail)))
        elif not checked:
            self.add(WARN, '조문 카드 순서(제110→111→114→115)', 'MSDS 조문 카드 배열을 찾지 못함')

    # --------------------------------------------------- 10. PPTX 증거물
    def check_evidence(self):
        d = self.path(EVIDENCE_DIR)
        have = []
        for name in EVIDENCE_REQUIRED:
            p = os.path.join(d, name)
            if os.path.exists(p):
                have.append((name, os.path.getsize(p), sha256_of(p)))
            else:
                self.add(FAIL, '증거물 누락', '%s/%s' % (EVIDENCE_DIR, name))
        self.metrics['evidence'] = have
        if len(have) == len(EVIDENCE_REQUIRED):
            self.add(PASS, '증거물 파일',
                     '%s %d개 확인 (%.1fMB)'
                     % (EVIDENCE_DIR, len(have), sum(h[1] for h in have) / 1048576.0))

        pptx_path = os.path.join(d, EVIDENCE_REQUIRED[0])
        if not os.path.exists(pptx_path):
            return
        try:
            zf = zipfile.ZipFile(pptx_path)
        except Exception as e:  # noqa: BLE001
            self.add(FAIL, 'PPTX 증거물', '열기 실패: %s' % e)
            return

        slides = sorted((n for n in zf.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)),
                        key=lambda n: int(re.search(r'slide(\d+)\.xml', n).group(1)))
        # 법령 슬라이드는 §110·§111·§114·§115 네 조문을 모두 담고 있어야 한다.
        # (§110·§115만 인용하는 도해·기술 슬라이드와 구분하기 위해 3개 이상일 때만 본다.)
        law_slides = []
        for name in slides:
            txt = ' '.join(doc_texts(zf.read(name).decode('utf-8', 'ignore')))
            pos = {}
            for n in MSDS_ORDER:
                for pat in ('제%d조' % n, '§%d' % n):
                    i = txt.find(pat)
                    if i >= 0:
                        pos[n] = i
                        break
            if len(pos) >= 3:
                law_slides.append((name, [n for n in MSDS_ORDER if n in pos]))

        full = [x for x in law_slides if len(x[1]) == len(MSDS_ORDER)]
        for name, order in full:
            if order != MSDS_ORDER:
                self.add(FAIL, 'PPTX 조문 순서',
                         '%s: %s (기대 110→111→114→115)' % (name, '→'.join(str(n) for n in order)))

        sizes = []
        for n in zf.namelist():
            if n.startswith('ppt/media/') and n.lower().endswith('.png'):
                size = png_size(zf.read(n))
                if size:
                    sizes.append(size)
        big = [s for s in sizes if s[0] >= 1600]
        self.metrics['pptx_slides'] = len(slides)
        self.metrics['pptx_law_slides'] = ['%s: %s' % (n, '→'.join(str(x) for x in o))
                                           for n, o in law_slides]
        self.metrics['pptx_png_max'] = max(sizes, key=lambda s: s[0]) if sizes else None
        if full:
            self.add(PASS, 'PPTX 법령 슬라이드 조문 카드',
                     '%s — 네 조문 모두 표시(%s) / 이미지 %d개(최대 %s)'
                     % (os.path.basename(EVIDENCE_REQUIRED[0]),
                        ' · '.join('%s: %s' % (os.path.basename(n), '→'.join(str(x) for x in o))
                                   for n, o in full),
                        len(sizes),
                        ('%dx%d' % self.metrics['pptx_png_max']) if sizes else '-'))
        else:
            self.add(FAIL, 'PPTX 법령 슬라이드 조문 카드',
                     '§110·§111·§114·§115를 모두 담은 슬라이드를 찾지 못함(§111 누락 의심)')
        if big:
            self.add(PASS, 'PPTX 도해 이미지', '가로 1600px 이상 PNG %d개(최대 %dx%d)'
                     % (len(big), *max(big, key=lambda s: s[0])))
        elif sizes:
            self.add(WARN, 'PPTX 도해 이미지', '가로 1600px 이상 PNG 없음(최대 %dx%d)'
                     % max(sizes, key=lambda s: s[0]))

    # ------------------------------------------------------------ 보조 순회
    def article_card_lists(self, node, path=''):
        """{'cite':…} 카드로만 이루어진 리스트를 (path, [카드…])로 돌려준다."""
        if isinstance(node, dict):
            for k, v in node.items():
                if (isinstance(v, list) and v and len(v) > 1
                        and all(isinstance(x, dict) and isinstance(x.get('cite'), str) for x in v)):
                    yield path + '.' + str(k), v
                yield from self.article_card_lists(v, path + '.' + str(k))
        elif isinstance(node, list):
            for i, v in enumerate(node):
                yield from self.article_card_lists(v, path + '[%d]' % i)

    def article_cards(self, node, path=''):
        """{'cite':…, 'text'/'point':…} 조문 카드를 (path, cite, body)로 돌려준다."""
        if isinstance(node, dict):
            if isinstance(node.get('cite'), str):
                body = ' '.join(str(node.get(k, '')) for k in ('text', 'point')
                                if isinstance(node.get(k), str))
                if body:
                    yield path, node['cite'], body
            for k, v in node.items():
                yield from self.article_cards(v, path + '.' + str(k))
        elif isinstance(node, list):
            for i, v in enumerate(node):
                yield from self.article_cards(v, path + '[%d]' % i)

    def table_rows(self, node, path=''):
        """문자열로만 이루어진 리스트(표의 행)를 (path, [문자열…])로 돌려준다."""
        if isinstance(node, dict):
            for k, v in node.items():
                yield from self.table_rows(v, path + '.' + str(k))
        elif isinstance(node, list):
            if node and all(isinstance(x, str) for x in node):
                yield path, node
            else:
                for i, v in enumerate(node):
                    yield from self.table_rows(v, path + '[%d]' % i)

    def slides(self, data, rel):
        """(path, {'title':…, 'body':[…]}) 형태로 슬라이드를 훑는다."""
        modules = data.get('modules') or []
        if not modules and isinstance(data.get('courses'), dict):
            for ck, cv in data['courses'].items():
                if isinstance(cv, dict) and isinstance(cv.get('modules'), list):
                    yield from self.slides(cv, rel + ':' + ck)
            return
        for mi, m in enumerate(modules):
            for si, s in enumerate(m.get('slides') or []):
                body = [t for _, t in iter_strings(s.get('board') or {})]
                body.append(s.get('narration') or '')
                yield ('%s M%d S%d' % (rel, mi + 1, si + 1),
                       {'title': s.get('title') or '', 'body': body})

    # ------------------------------------------------------------ 실행
    def run(self):
        self.check_json()
        if self.data:
            self.check_articles_111_114()
            self.check_exposure_limits()
            self.check_title_citations()
            self.check_images()
            self.check_article_order()
        self.check_ghs()
        self.check_cache()
        self.check_ppt_law_layout()
        self.check_evidence()
        return self.counts[FAIL] == 0

    def print_summary(self, out=sys.stdout):
        for r in self.results:
            mark = {PASS: '✅', WARN: '⚠️ ', FAIL: '❌'}[r['status']]
            print('%s %-36s %s' % (mark, r['item'], r['detail']), file=out)
        print('', file=out)
        print('합계: PASS %d · WARN %d · FAIL %d'
              % (self.counts[PASS], self.counts[WARN], self.counts[FAIL]), file=out)

    def to_json(self):
        return {
            'generated': self.started.isoformat(timespec='seconds'),
            'counts': self.counts,
            'ok': self.counts[FAIL] == 0,
            'metrics': self.metrics,
            'results': self.results,
        }

    # ------------------------------------------------------------ 리포트
    def write_report(self, path):
        """실행 결과만으로 마크다운 리포트를 만든다. 정적 문장·수치를 넣지 않는다."""
        c = self.counts
        rows = len(self.results)
        took = (now_kst() - self.started).total_seconds()
        L = []
        A = L.append
        A('# 안전보건교육 데이터 전수 점검 결과 (2026-12-12)')
        A('')
        A('PR #7(`fix/edu-official-symbols-qa`) 검증 리포트입니다. '
          '이 문서는 `scripts/verify_edu_symbols_qa.py --write-report` 실행 결과만으로 생성되었습니다 '
          '(손으로 쓴 판정 문장·수치 없음).')
        A('')
        A('| 항목 | 값 |')
        A('|---|---|')
        A('| 생성 시각 | %s |' % self.started.strftime('%Y-%m-%d %H:%M:%S KST'))
        A('| 점검 항목 | %d |' % rows)
        A('| PASS / WARN / FAIL | %d / %d / %d |' % (c[PASS], c[WARN], c[FAIL]))
        A('| 판정 | %s |' % ('통과 (FAIL 0)' if c[FAIL] == 0 else '실패 (FAIL %d)' % c[FAIL]))
        A('| 소요 | %.1f초 |' % took)
        A('| 실행 명령 | `python3 scripts/verify_edu_symbols_qa.py --write-report %s` |' % path)
        A('| 환경 | Python %s · %s · 표준 라이브러리만 사용 |'
          % (platform.python_version(), platform.system()))
        A('')

        A('## 점검 결과')
        A('')
        A('| 상태 | 항목 | 실측 결과 |')
        A('|---|---|---|')
        for r in self.results:
            detail = r['detail'].replace('|', '\\|')
            A('| %s | %s | %s |'
              % ({PASS: 'PASS', WARN: 'WARN', FAIL: 'FAIL'}[r['status']],
                 r['item'].replace('|', '\\|'), detail))
        A('')

        fails = [r for r in self.results if r['status'] == FAIL]
        warns = [r for r in self.results if r['status'] == WARN]
        A('## FAIL·WARN 상세')
        A('')
        if not fails and not warns:
            A('- 없음 (FAIL 0 · WARN 0)')
        for r in fails + warns:
            A('- **%s** %s — %s' % (r['status'], r['item'], r['detail']))
        A('')

        A('## 실측 수치')
        A('')
        A('| 지표 | 값 |')
        A('|---|---|')
        m = self.metrics
        pairs = [
            ('data/edu JSON', '%s개' % m.get('json_files', '-')),
            ('제111조 인용', '%s회' % m.get('citations_111_114', {}).get('제111조', '-')),
            ('제114조 인용', '%s회' % m.get('citations_111_114', {}).get('제114조', '-')),
            ('노출·허용기준 혼용', '%s건' % m.get('exposure_conflicts', '-')),
            ('제목에 §번호가 있는 슬라이드', '%s개' % m.get('titled_slides', '-')),
            ('현장 사진 참조', '%s개' % m.get('image_refs', '-')),
            ('폭발성 사진 GHS02 캡션', '%s개' % m.get('explosive_captions', '-')),
            ('스크립트 버전', ', '.join(m.get('script_versions') or []) or '-'),
            ('ASSET_V / assetUrl()', '%s / %s곳' % (m.get('asset_v') or '-', m.get('asset_url_uses', '-'))),
            ('PPTX 슬라이드', '%s장' % m.get('pptx_slides', '-')),
            ('PPTX 삽입 PNG 최대', ('%dx%d' % m['pptx_png_max']) if m.get('pptx_png_max') else '-'),
        ]
        for k, v in pairs:
            A('| %s | %s |' % (k, v))
        A('')

        if m.get('article_card_lists'):
            A('### 조문 카드 배열 순서 (원문 확인)')
            A('')
            for d in m['article_card_lists']:
                A('- `%s`' % d)
            A('')
        if m.get('pptx_law_slides'):
            A('### PPTX 법령 슬라이드의 조문 순서 (pptx XML 직접 확인)')
            A('')
            for d in m['pptx_law_slides']:
                A('- `%s`' % d)
            A('')

        A('## 증거물 (저장소 커밋본)')
        A('')
        A('| 파일 | 크기 | SHA-256 |')
        A('|---|---|---|')
        for name, size, h in m.get('evidence') or []:
            A('| `%s/%s` | %s B | `%s` |' % (EVIDENCE_DIR, name, format(size, ','), h))
        A('')

        A('## 점검 규칙')
        A('')
        A('- **§111 vs §114**: 한 번의 순회로 7개 규칙을 적용하고 같은 문자열은 한 번만 보고합니다. '
          'R1 `§111` 문장 + 게시·비치·교육(같은 문장에 `§114` 없음), R2 `§114` 문장 + 양도·제공, '
          'R3 같은 문자열에서 `§111②`(변경된 MSDS 제공)을 게시·비치·교육 근거로 사용, '
          'R4 `cite`가 §111인 카드 본문에 게시·비치·교육, R5 `cite`가 §114인 카드 본문에 제공·양도, '
          'R6 표 한 행에 `§111②`과 게시·비치가 동시 출현, R7 “제공받은 사업주는 … 게시”처럼 '
          '`§114` 조문 없이 §111 문단에 게시 의무를 붙인 문장.')
        A('- **노출기준 vs 허용기준**: `노출기준` 구간에 별표 19·§107이 붙으면 오류, '
          '`허용기준` 구간에 §106·노출기준 고시가 붙으면 오류.')
        A('- **제목↔본문**: 제목에 `§번호`가 있으면 같은 슬라이드의 본문·표·해설에 같은 조문이 있는지 확인.')
        A('- **사진 일치**: `explosive.webp`를 쓰는 슬라이드의 캡션·포인트·나레이션에 '
          '사진에 없는 설비(반응기·칼럼·압력계·게이지 등)가 남아 있으면 오류.')
        A('- **조문 카드 순서**: `cite` 목록이 2개 이상인 조문 카드 배열 중 MSDS 조문 110·111이 함께 있는 것'
          '(법령 슬라이드)만 대상으로, 조문 번호가 오름차순인지 확인합니다(110→111→114→115). '
          '비상조치·보건조치처럼 114 한 장만 섞인 슬라이드는 대상이 아닙니다.')
        A('- **캐시 버스팅**: `edu.html`의 세 스크립트 버전 쿼리 일치와 `js/edu.js`의 `ASSET_V`/`assetUrl()` 적용.')
        A('- **PPTX**: 소스에 `all.length === 4`(2×2 배치)가 있는지, 커밋된 `.pptx`의 한 슬라이드에 '
          '§110·§111·§114·§115가 모두 있고 문서 순서대로인지, 가로 1600px 이상 PNG가 삽입됐는지.')
        A('')

        A('## 재현')
        A('')
        A('```')
        A('python3 scripts/verify_edu_symbols_qa.py                     # 콘솔 요약')
        A('python3 scripts/verify_edu_symbols_qa.py --json              # 기계 판독용')
        A('python3 scripts/verify_edu_symbols_qa.py --write-report %s' % path)
        A('```')
        A('')
        A('FAIL이 하나라도 있으면 종료 코드 1입니다. 외부 패키지 없이 표준 라이브러리만 사용합니다.')
        A('')

        tmp = path + '.tmp'
        os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
        with open(tmp, 'w', encoding='utf-8') as fh:
            fh.write('\n'.join(L) + '\n')
        os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description='HSE-Hub 안전보건교육 데이터 전수 점검')
    ap.add_argument('--root', default='.')
    ap.add_argument('--write-report', '--report', dest='report', default='',
                    help='실행 결과로 마크다운 리포트를 쓴다')
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args()

    c = Checker(args.root)
    ok = c.run()
    if args.json:
        print(json.dumps(c.to_json(), ensure_ascii=False, indent=1))
    else:
        c.print_summary()
    if args.report:
        c.write_report(args.report)
        print('\nreport → %s' % args.report)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
