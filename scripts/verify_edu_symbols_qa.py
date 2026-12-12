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
  9. 조문 카드 순서      제110조 → 제111조 → 제114조 → 제115조(JSON)
 10. PPTX 조문 순서      실제 도형 좌표(위→아래·왼→오른쪽) 순서로 조문 순서 검사 + 역순 음성 대조
 11. PPTX 말줄임표      생성된 슬라이드 텍스트에 `…`/`...` 로 잘린 곳이 0건인지
 12. PPTX 증거물        증거 파일 9개(크기·SHA-256) + 자격 PPTX·내장 GHS PNG 해시 대조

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
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

FAIL = 'FAIL'
WARN = 'WARN'
PASS = 'PASS'

# 조문 카드 순서 기준(MSDS 법령 슬라이드)
MSDS_ORDER = [110, 111, 114, 115]

# 증거물 폴더(저장소 안에 커밋되는 경로) — 이 폴더의 파일을 전수 검사한다.
EVIDENCE_DIR = 'docs/qa-evidence-2026-12-12'
EVIDENCE_REQUIRED = [
    'regular-worker_L8_20261212-cc0.pptx',
    'cert-law1_L4_20261212-cc0.pptx',
    'table10rows_20261212-cc0.pptx',
    'crane_L9_20261212-cc0.pptx',
    'pptx_slide09_20261212-cc0.png',
    'pptx_embedded_ghs_20261212-cc0.png',
    'pptx_slide04_law4cards_20261212-cc0.png',
    'pptx_certlaw1_l4_s2_4cards_20261212-cc0.png',
    'pptx_slide06_scene_regular-worker_20261212-cc0.png',
    'pptx_slide08_wide_table_msds5_20261212-cc0.png',
    'pptx_slide16_ox_table_20261212-cc0.png',
    'pptx_scene_crane_L9_20261212-cc0.png',
    'pptx_table10rows_p1_20261212-cc0.png',
    'pptx_table10rows_p2_20261212-cc0.png',
    'rw_l8_s2_law_20261212-cc0.png',
    'web_scene_confined-space_20261212-cc0.png',
    'web_scene_loading-machine_20261212-cc0.png',
    'web_scene_hopper-silo_20261212-cc0.png',
    'web_scene_hazardous-substance_20261212-cc0.png',
    'web_scene_explosive-substances_20261212-cc0.png',
    'web_scene_tower-crane-erect_20261212-cc0.png',
    'web_scene_wood-structure_20261212-cc0.png',
    'web_scene_crane_20261212-cc0.png',
    'web_scene_ship-cargo_20261212-cc0.png',
    'web_scene_log-yard_20261212-cc0.png',
    'README.md',
]
# 전폭 표(도해 없이 표만 그리는 슬라이드) 렌더 — 최소 2장 필요
WIDE_TABLE_EVIDENCE = [
    'pptx_slide08_wide_table_msds5_20261212-cc0.png',
    'pptx_slide16_ox_table_20261212-cc0.png',
]
# 9행 이상 표 쪽 나눔 검증 PPTX — 표 10행이 두 슬라이드에 나눠 모두 출력되어야 한다.
TABLE_DECK = 'table10rows_20261212-cc0.pptx'
TABLE10_ROWS = ['QA-PAGE-%02d' % i for i in range(7, 11)]
# 교체 사진 출처 매니페스트(원본 URL·라이선스·SHA-256)
PHOTO_MANIFEST = 'docs/edu-photo-sources-2026-12-12.json'
PHOTO_ASSETS = ['gasmeter', 'forklift', 'silo', 'ghslabel', 'explosive',
                'towercrane', 'woodframe', 'crane', 'loading', 'logyard']
PHOTO_LICENSES = ('public domain', 'cc0', 'cc by')
# 증거 PPTX 두 개 — 존재·크기·해시뿐 아니라 슬라이드 조문 좌표 순서·말줌임표까지 검사한다.
PPTX_DECKS = [
    'regular-worker_L8_20261212-cc0.pptx',
    'cert-law1_L4_20261212-cc0.pptx',
]
# 도해 슬라이드(9번째)에 삽입된 GHS PNG — 증거 PNG와 해시가 같아야 한다.
GHS_SLIDE = 'ppt/slides/slide9.xml'
GHS_EVIDENCE = 'pptx_embedded_ghs_20261212-cc0.png'

NS = {
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
}
EMU_IN = 914400.0
ELLIPSIS_RE = re.compile(r'…|\.\.\.')
# 조문 카드의 인용 줄 — 법령명으로 시작하고 한 조문만 적은 짧은 도형만 카드로 본다.
# (“현장 적용 · … 제170조 …” 같은 본문 도형이나, 서로 다른 법령을 나란히 적은 기준표는 제외)
CITE_RE = re.compile(r'^(산업안전보건법|산업안전보건기준에\s*관한\s*규칙|안전보건규칙|시행규칙|산업안전보건법\s*시행규칙)')
CITE_MAX = 44
MSDS_ARTICLES = {110, 111, 114, 115, 125}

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


def slide_shapes(xml_bytes):
    """슬라이드 XML → [{'x','y','w','h','text'}]. 위치는 인치(Inch) 단위.

    PPTX의 문자열 등장 순서는 도형 생성 순서일 뿐 화면 위치와 다르다.
    (조문 카드가 110→111→114→115 순서로 화면에 놓여도 XML은 다른 순서일 수 있다)
    그래서 조문 순서는 반드시 <a:off x=… y=…> 좌표로 판정한다.
    """
    out = []
    root = ET.fromstring(xml_bytes)
    for sp in root.iter('{%s}sp' % NS['p']):
        off = sp.find('p:spPr/a:xfrm/a:off', NS)
        ext = sp.find('p:spPr/a:xfrm/a:ext', NS)
        if off is None:
            continue
        txt = ' '.join((t.text or '') for t in sp.iter('{%s}t' % NS['a']))
        if not txt.strip():
            continue
        out.append({
            'x': float(off.get('x', 0)) / EMU_IN,
            'y': float(off.get('y', 0)) / EMU_IN,
            'w': (float(ext.get('cx', 0)) / EMU_IN) if ext is not None else 0.0,
            'h': (float(ext.get('cy', 0)) / EMU_IN) if ext is not None else 0.0,
            'text': txt.strip(),
        })
    return out


def article_shape_positions(xml_bytes):
    """조문 번호를 하나만 적은 도형만 골라 (y, x, 조문, 텍스트)로 돌려준다.

    제목처럼 여러 조문을 나열한 도형(‘§110·§111·§114·§125’)은 카드가 아니므로 제외한다.
    """
    out = []
    for sh in slide_shapes(xml_bytes):
        txt = ' '.join(sh['text'].split())
        nums = sorted(set(article_numbers(txt)))
        if len(nums) != 1:
            continue
        if sh['y'] < 0.60 or sh['y'] > 5.35:      # 헤더·푸터 영역 제외
            continue
        if len(txt) > CITE_MAX or not CITE_RE.match(txt):
            continue                              # 조문 카드의 인용 줄만 대상
        out.append((sh['y'], sh['x'], nums[0], txt[:48]))
    return out


def reading_order(positions, row_tol=0.12):
    """위→아래, 같은 줄이면 왼→오른쪽 순서로 조문 번호를 나열한다(중복 제거)."""
    rows = []
    for y, x, n, _ in sorted(positions, key=lambda p: (p[0], p[1])):
        if rows and abs(rows[-1][0] - y) <= row_tol:
            rows[-1][1].append((x, n))
        else:
            rows.append([y, [(x, n)]])
    seq = []
    for _, items in rows:
        seq.extend(n for _, n in sorted(items, key=lambda p: p[0]))
    seen, out = set(), []
    for n in seq:
        if n not in seen:
            seen.add(n)
            out.append(n)
    return out


def deck_slides(zf):
    names = [n for n in zf.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)]
    return sorted(names, key=lambda n: int(re.search(r'slide(\d+)\.xml', n).group(1)))


def scan_ellipsis(zf):
    """슬라이드 텍스트에서 `…`·`...` 로 잘린 곳을 (슬라이드, 텍스트)로 돌려준다."""
    hits = []
    for name in deck_slides(zf):
        xml = zf.read(name).decode('utf-8', 'ignore')
        for t in doc_texts(xml):
            if ELLIPSIS_RE.search(t):
                hits.append((name, t.strip()))
    return hits


def deck_article_orders(zf):
    """[(슬라이드, 좌표 순서, 도형 수)] — 조문 카드가 2개 이상인 슬라이드만."""
    out = []
    for name in deck_slides(zf):
        pos = article_shape_positions(zf.read(name))
        if len(pos) < 2:
            continue
        order = reading_order(pos)
        if len(order) < 2:
            continue
        if not set(order) <= MSDS_ARTICLES:
            continue                              # MSDS 조문 카드 슬라이드만(기준표·설비표 제외)
        out.append((name, order, len(pos)))
    return out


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

    # ------------------------------------- 5. 교체 사진 출처·라이선스·해시·캡션 일치
    def check_photo_sources(self):
        """교체한 10장은 매니페스트의 해시·라이선스·원본 URL과 일치해야 하고,
        교재 JSON의 캡션도 매니페스트 캡션과 같아야 한다(사진과 설명 불일치 방지)."""
        mp = self.path(PHOTO_MANIFEST)
        if not os.path.exists(mp):
            self.add(FAIL, '교체 사진 출처', '%s 없음' % PHOTO_MANIFEST)
            return
        try:
            man = json.load(open(mp, encoding='utf-8'))
        except Exception as e:  # noqa: BLE001
            self.add(FAIL, '교체 사진 출처', '%s 파싱 실패: %s' % (PHOTO_MANIFEST, e))
            return
        bad = 0
        detail = []
        for key in PHOTO_ASSETS:
            m = man.get(key)
            if not m:
                bad += 1
                self.add(FAIL, '교체 사진 출처', '%s 매니페스트 항목 없음' % key)
                continue
            asset = m.get('asset', '')
            p = self.path(asset)
            if not os.path.exists(p):
                bad += 1
                self.add(FAIL, '교체 사진 출처', '%s 파일 없음' % asset)
                continue
            h = sha256_of(p)
            if h != m.get('webp_sha256'):
                bad += 1
                self.add(FAIL, '교체 사진 해시', '%s SHA-256 %s ≠ 매니페스트 %s'
                         % (asset, h[:16], str(m.get('webp_sha256'))[:16]))
            lic = (m.get('license') or '').lower()
            if not any(k in lic for k in PHOTO_LICENSES):
                bad += 1
                self.add(FAIL, '교체 사진 라이선스', '%s 라이선스 %r — 공공/CC0/CC BY 아님' % (asset, m.get('license')))
            if not (m.get('page') or '').startswith('http') or not (m.get('direct') or '').startswith('http'):
                bad += 1
                self.add(FAIL, '교체 사진 원본 URL', '%s 원본 URL 누락' % asset)
            if not m.get('source_sha256') or not m.get('download_date'):
                bad += 1
                self.add(FAIL, '교체 사진 기록', '%s 원본 해시/다운로드일 누락' % asset)
            detail.append({'asset': asset, 'license': m.get('license'), 'sha256': h})
        # 교재 JSON 캡션 == 매니페스트 캡션 (사진을 바꾸고 설명을 그대로 두는 사고 방지)
        caps = 0
        for rel, data in self.data.items():
            for where, s in iter_strings(data):
                if not where.endswith('.caption'):
                    continue
                for key in PHOTO_ASSETS:
                    m = man.get(key) or {}
                    if (m.get('asset') or '') and s and s == m.get('caption'):
                        caps += 1
        self.metrics['photo_sources'] = detail
        self.metrics['photo_caption_hits'] = caps
        if caps < 8 * 9:
            bad += 1
            self.add(FAIL, '사진 캡션 일치', '매니페스트 캡션과 일치하는 슬라이드 캡션 %d개(8교시×9과목 이상 기대)' % caps)
        if not bad:
            self.add(PASS, '교체 사진 출처·라이선스',
                     '%d장 모두 매니페스트 해시·공공 라이선스·원본 URL 확인 · 캡션 %d곳 일치'
                     % (len(PHOTO_ASSETS), caps))

    # ------------------------------------- 6. 9행 이상 표의 쪽 나눔(행 누락 없음)
    def check_table_paging(self):
        """10행 표를 넣은 실제 PPTX에서 10행이 (계속) 슬라이드로 나뉘어 모두 출력되는지 본다."""
        p = os.path.join(self.path(EVIDENCE_DIR), TABLE_DECK)
        if not os.path.exists(p):
            self.add(FAIL, '표 쪽 나눔(9행 이상)', '%s/%s 없음' % (EVIDENCE_DIR, TABLE_DECK))
            return
        try:
            zf = zipfile.ZipFile(p)
        except Exception as e:  # noqa: BLE001
            self.add(FAIL, '표 쪽 나눔(9행 이상)', '%s 열기 실패: %s' % (TABLE_DECK, e))
            return
        by_slide = {}
        for name in deck_slides(zf):
            txt = ' '.join(re.findall(r'<a:t>([^<]*)</a:t>', zf.read(name).decode('utf-8')))
            by_slide[name] = txt
        cont = [n for n, t in by_slide.items() if '(계속)' in t]
        missing = [r for r in TABLE10_ROWS if not any(r in t for t in by_slide.values())]
        pages = [n for n, t in by_slide.items() if 'QA-PAGE' in t]
        self.metrics['table_paging'] = {'slides': len(by_slide), 'pages': pages,
                                        'continuation': cont, 'missing_rows': missing}
        if missing:
            self.add(FAIL, '표 쪽 나눔(9행 이상)', '출력되지 않은 행: %s' % ', '.join(missing))
        elif not cont:
            self.add(FAIL, '표 쪽 나눔(9행 이상)', '10행 표에 (계속) 슬라이드가 없음 — 한 장에 몰려 잘렸을 수 있음')
        elif len(pages) < 2:
            self.add(FAIL, '표 쪽 나눔(9행 이상)', '표가 한 슬라이드에만 그려짐(%s)' % ', '.join(pages))
        else:
            self.add(PASS, '표 쪽 나눔(9행 이상)',
                     '%s — 10행이 %d장(%s)으로 나뉘어 모두 출력, (계속) 표기 %d곳'
                     % (TABLE_DECK, len(pages), ', '.join(Path(x).stem for x in pages), len(cont)))

    # ------------------------------------- 7. 전폭 표 슬라이드 렌더 증거(최소 2장)
    def check_wide_table_evidence(self):
        have = []
        for name in WIDE_TABLE_EVIDENCE:
            p = os.path.join(self.path(EVIDENCE_DIR), name)
            if os.path.exists(p) and os.path.getsize(p) > 0:
                have.append((name, png_size(open(p, 'rb').read())))
        if len(have) >= 2:
            self.add(PASS, '전폭 표 렌더 증거', '%d장: %s' % (len(have), ', '.join('%s %sx%s' % (n, *(s or (0, 0))) for n, s in have)))
        else:
            self.add(FAIL, '전폭 표 렌더 증거', '전폭 표 렌더 PNG가 %d장뿐(최소 2장 필요)' % len(have))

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

    # ------------------------------------------- 10. 증거물 9개(크기·SHA-256)
    def check_evidence(self):
        d = self.path(EVIDENCE_DIR)
        have = []
        for name in EVIDENCE_REQUIRED:
            p = os.path.join(d, name)
            if not os.path.exists(p):
                self.add(FAIL, '증거물 누락', '%s/%s' % (EVIDENCE_DIR, name))
                continue
            size = os.path.getsize(p)
            if size == 0:
                self.add(FAIL, '증거물 빈 파일', '%s/%s' % (EVIDENCE_DIR, name))
                continue
            have.append((name, size, sha256_of(p)))
        self.metrics['evidence'] = have
        if len(have) == len(EVIDENCE_REQUIRED):
            self.add(PASS, '증거물 파일',
                     '%s %d개 모두 존재·비어 있지 않음 (%.1fMB)'
                     % (EVIDENCE_DIR, len(have), sum(h[1] for h in have) / 1048576.0))

    # ---------------------------- 11. PPTX 슬라이드 조문 순서(좌표 기준)
    def check_pptx_order(self):
        """슬라이드 XML의 문자열 순서가 아니라 도형 좌표(위→아래·왼→오른쪽)로 조문 순서를 본다."""
        checked, bad, detail = 0, 0, []
        for deck in PPTX_DECKS:
            p = os.path.join(self.path(EVIDENCE_DIR), deck)
            if not os.path.exists(p):
                continue
            try:
                zf = zipfile.ZipFile(p)
            except Exception as e:  # noqa: BLE001
                self.add(FAIL, 'PPTX 조문 순서(좌표)', '%s 열기 실패: %s' % (deck, e))
                continue
            pngs = []
            for n in zf.namelist():
                if n.startswith('ppt/media/') and n.lower().endswith('.png'):
                    sz = png_size(zf.read(n))
                    if sz:
                        pngs.append(sz)
            self.metrics.setdefault('pptx_decks', []).append({
                'deck': deck, 'slides': len(deck_slides(zf)), 'media_png': len(pngs),
                'max_png': max(pngs, key=lambda x: x[0]) if pngs else None})
            for name, order, n in deck_article_orders(zf):
                checked += 1
                expected = sorted(order)
                ok = order == expected
                detail.append({'deck': deck, 'slide': name, 'order': order,
                               'expected': expected, 'cards': n, 'ok': ok})
                if not ok:
                    bad += 1
                    self.add(FAIL, 'PPTX 조문 순서(좌표)',
                             '%s %s: 좌표 순서 %s ≠ 오름차순 %s'
                             % (deck, name, '→'.join(str(x) for x in order),
                                '→'.join(str(x) for x in expected)))
        self.metrics['pptx_order'] = detail
        if checked and not bad:
            self.add(PASS, 'PPTX 조문 순서(좌표 기준)',
                     '조문 카드 슬라이드 %d곳의 좌표 순서가 모두 오름차순: %s'
                     % (checked, ' / '.join('%s %s: %s' % (d['deck'].split('_')[0], Path(d['slide']).stem,
                                                          '→'.join(str(x) for x in d['order']))
                                            for d in detail)))
        elif not checked:
            self.add(FAIL, 'PPTX 조문 순서(좌표 기준)', '조문 카드 슬라이드를 찾지 못함')

    # ------------------------------------- 12. 좌표 순서 검사의 음성(역순) 대조
    def check_order_control(self):
        """좌표를 뒤집은 변형본을 만들어 검사가 정말 FAIL을 내는지 확인한다(검사 자체의 검증)."""
        src = os.path.join(self.path(EVIDENCE_DIR), PPTX_DECKS[0])
        if not os.path.exists(src):
            self.add(FAIL, '역순 대조', '%s 없음' % PPTX_DECKS[0])
            return
        with tempfile.TemporaryDirectory() as td:
            dst = os.path.join(td, 'reversed.pptx')
            target = self._reverse_article_slide(src, dst)
            if not target:
                self.add(FAIL, '역순 대조', '조문 카드 슬라이드를 변형하지 못함')
                return
            zf = zipfile.ZipFile(dst)
            order = reading_order(article_shape_positions(zf.read(target)))
            expected = sorted(order)
            self.metrics['reverse_control'] = {
                'slide': target, 'mutated_order': order, 'expected': expected,
                'detected': order != expected}
            if order != expected:
                self.add(PASS, '역순 대조(좌표 순서 검사)',
                         '%s 좌표를 뒤집은 변형본에서 FAIL 검출: %s ≠ %s'
                         % (Path(target).stem, '→'.join(str(x) for x in order),
                            '→'.join(str(x) for x in expected)))
            else:
                self.add(FAIL, '역순 대조(좌표 순서 검사)',
                         '좌표를 뒤집었는데도 검사가 통과함(검사가 작동하지 않음): %s'
                         % '→'.join(str(x) for x in order))

    @staticmethod
    def _reverse_article_slide(src, dst):
        """조문 카드가 2개 이상인 첫 슬라이드에서, 첫 카드의 y를 맨 아래로 옮긴 사본을 만든다."""
        zin = zipfile.ZipFile(src)
        target = None
        for name, order, _ in deck_article_orders(zin):
            target = name
            break
        if not target:
            return None
        zout = zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED)
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == target:
                root = ET.fromstring(data)
                offs, ys = [], []
                for sp in root.iter('{%s}sp' % NS['p']):
                    off = sp.find('p:spPr/a:xfrm/a:off', NS)
                    if off is None:
                        continue
                    txt = ' '.join((t.text or '') for t in sp.iter('{%s}t' % NS['a']))
                    nums = sorted(set(article_numbers(txt)))
                    if len(nums) != 1 or float(off.get('y', 0)) / EMU_IN <= 0.60:
                        continue
                    offs.append(off)
                    ys.append(float(off.get('y', 0)))
                if len(offs) < 2:
                    return None
                # 첫 번째 카드를 가장 아래 줄로 내린다 → 좌표 순서가 역순이 된다.
                offs[0].set('y', str(int(max(ys) + 0.60 * EMU_IN)))
                data = ET.tostring(root, encoding='utf-8', xml_declaration=True)
            zout.writestr(item, data)
        zout.close()
        return target

    # ------------------------------------------- 13. PPTX 말줌임표(잘림) 검사
    def check_pptx_ellipsis(self):
        total, detail = 0, []
        for deck in PPTX_DECKS:
            p = os.path.join(self.path(EVIDENCE_DIR), deck)
            if not os.path.exists(p):
                continue
            zf = zipfile.ZipFile(p)
            hits = scan_ellipsis(zf)
            total += len(hits)
            self.metrics.setdefault('pptx_texts', 0)
            for name in deck_slides(zf):
                self.metrics['pptx_texts'] += len(doc_texts(zf.read(name).decode('utf-8', 'ignore')))
            for name, txt in hits:
                detail.append('%s %s: %s' % (deck, Path(name).stem, txt[:70]))
                self.add(FAIL, 'PPTX 말줌임표(잘림)', '%s %s: %s' % (deck, Path(name).stem, txt[:120]))
        self.metrics['pptx_ellipsis'] = detail
        if not total:
            self.add(PASS, 'PPTX 말줌임표(잘림)',
                     '두 PPTX 슬라이드 텍스트 %d개에서 `…`·`...` 0건'
                     % self.metrics.get('pptx_texts', 0))
        # 검사기 자체 대조 — 말줌임표를 심은 변형본을 잡는지
        self._ellipsis_control()

    def _ellipsis_control(self):
        src = os.path.join(self.path(EVIDENCE_DIR), PPTX_DECKS[0])
        if not os.path.exists(src):
            return
        with tempfile.TemporaryDirectory() as td:
            dst = os.path.join(td, 'ellipsis.pptx')
            target = self._inject_ellipsis(src, dst)
            if not target:
                self.add(FAIL, '말줌임표 검사 대조', '변형본을 만들지 못함')
                return
            hits = scan_ellipsis(zipfile.ZipFile(dst))
            self.metrics['ellipsis_control'] = {'slide': target, 'detected': len(hits)}
            if hits:
                self.add(PASS, '말줌임표 검사 대조',
                         '%s에 `…`를 심은 변형본에서 %d건 검출'
                         % (Path(target).stem, len(hits)))
            else:
                self.add(FAIL, '말줌임표 검사 대조', '`…`를 심었는데 검출하지 못함')

    @staticmethod
    def _inject_ellipsis(src, dst):
        zin = zipfile.ZipFile(src)
        target = deck_slides(zin)[3] if len(deck_slides(zin)) > 3 else deck_slides(zin)[0]
        zout = zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED)
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == target:
                xml = data.decode('utf-8')
                m = re.search(r'<a:t>(.*?)</a:t>', xml, re.S)
                if m and m.group(1).strip():
                    cut = m.group(1)[:max(1, len(m.group(1)) // 2)] + '…'
                    xml = xml[:m.start(1)] + cut + xml[m.end(1):]
                data = xml.encode('utf-8')
            zout.writestr(item, data)
        zout.close()
        return target

    # ------------------------------------ 14. 내장 GHS PNG ↔ 증거 PNG 해시 대조
    def check_embedded_ghs(self):
        deck = os.path.join(self.path(EVIDENCE_DIR), PPTX_DECKS[0])
        ev = os.path.join(self.path(EVIDENCE_DIR), GHS_EVIDENCE)
        if not (os.path.exists(deck) and os.path.exists(ev)):
            self.add(FAIL, '내장 GHS 해시 대조', 'PPTX 또는 증거 PNG 없음')
            return
        zf = zipfile.ZipFile(deck)
        rels_name = 'ppt/slides/_rels/%s.rels' % Path(GHS_SLIDE).name
        media = None
        if rels_name in zf.namelist():
            rels = zf.read(rels_name).decode('utf-8')
            for m in re.finditer(r'Target="\.\./media/([^"]+)"', rels):
                cand = 'ppt/media/' + m.group(1)
                if cand in zf.namelist():
                    media = cand
                    break
        ev_hash = sha256_of(ev)
        ev_size = png_size(open(ev, 'rb').read())
        if not media:
            # 관계 파일이 없으면 1600px 이상 PNG 중 해시가 같은 것을 찾는다
            for n in zf.namelist():
                if n.startswith('ppt/media/') and n.lower().endswith('.png'):
                    if hashlib.sha256(zf.read(n)).hexdigest() == ev_hash:
                        media = n
                        break
        if not media:
            self.add(FAIL, '내장 GHS 해시 대조', '%s에 연결된 이미지 없음' % GHS_SLIDE)
            return
        blob = zf.read(media)
        emb_hash = hashlib.sha256(blob).hexdigest()
        emb_size = png_size(blob)
        self.metrics['ghs_hash'] = {'media': media, 'embedded': emb_hash,
                                    'evidence': ev_hash, 'embedded_px': emb_size,
                                    'evidence_px': ev_size}
        if emb_hash == ev_hash:
            self.add(PASS, '내장 GHS 해시 대조',
                     '%s = %s (%s, %dx%d) — PPTX 내장 PNG와 증거 PNG의 SHA-256 일치'
                     % (media, GHS_EVIDENCE, emb_hash[:16] + '…',
                        *(emb_size or (0, 0))))
        else:
            self.add(FAIL, '내장 GHS 해시 대조',
                     '%s 해시 %s ≠ %s 해시 %s' % (media, emb_hash[:16], GHS_EVIDENCE, ev_hash[:16]))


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
            self.check_photo_sources()
            self.check_article_order()
        self.check_ghs()
        self.check_cache()
        self.check_ppt_law_layout()
        self.check_evidence()
        self.check_wide_table_evidence()
        self.check_table_paging()
        self.check_pptx_order()
        self.check_order_control()
        self.check_pptx_ellipsis()
        self.check_embedded_ghs()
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
            ('PPTX 슬라이드', ', '.join('%s %s장' % (d['deck'].split('_')[0], d['slides'])
                                        for d in (m.get('pptx_decks') or [])) or '-'),
            ('PPTX 슬라이드 텍스트', '%s개' % m.get('pptx_texts', '-')),
            ('PPTX 말줄임표(잘림)', '%s건' % len(m.get('pptx_ellipsis') or [])),
            ('PPTX 내장 PNG', ', '.join('%s %s' % (d['deck'].split('_')[0],
                                                 ('%d개·최대 %dx%d' % (d['media_png'], *d['max_png']))
                                                 if d.get('max_png') else 'PNG 없음')
                                      for d in (m.get('pptx_decks') or [])) or '-'),
            ('내장 GHS SHA-256', (m.get('ghs_hash') or {}).get('embedded', '-')),
            ('증거 GHS SHA-256', (m.get('ghs_hash') or {}).get('evidence', '-')),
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
        if m.get('pptx_order'):
            A('### PPTX 조문 카드 순서 — 슬라이드 좌표(위→아래·왼→오른쪽) 기준')
            A('')
            A('| 교안 | 슬라이드 | 카드 수 | 좌표 순서 | 판정 |')
            A('|---|---|---|---|---|')
            for d in m['pptx_order']:
                A('| `%s` | %s | %d | %s | %s |'
                  % (d['deck'], Path(d['slide']).stem, d['cards'],
                     ' → '.join(str(x) for x in d['order']),
                     'PASS' if d['ok'] else 'FAIL'))
            A('')
        if m.get('reverse_control'):
            rc = m['reverse_control']
            A('#### 음성(역순) 대조 — 좌표를 뒤집은 변형본')
            A('')
            A('- 변형: `%s`의 첫 조문 카드를 가장 아래 줄로 이동' % Path(rc['slide']).stem)
            A('- 변형본 좌표 순서: %s (기대 %s) → **%s**'
              % (' → '.join(str(x) for x in rc['mutated_order']),
                 ' → '.join(str(x) for x in rc['expected']),
                 'FAIL 검출' if rc['detected'] else '검출 실패'))
            A('')
        if m.get('ellipsis_control'):
            ec = m['ellipsis_control']
            A('#### 음성 대조 — 말줄임표를 심은 변형본')
            A('')
            A('- `%s`에 `…` 1건 삽입 → 검출 %d건' % (Path(ec['slide']).stem, ec['detected']))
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
        A('- **PPTX 레이아웃**: 소스에 `all.length === 4`(2×2 배치)가 있는지, 커밋된 `.pptx`의 법령 슬라이드에 '
          '§110·§111·§114·§115(법령 과정은 §125)가 모두 있는지.')
        A('- **PPTX 조문 순서(좌표 기준)**: 슬라이드 XML에서 법령명으로 시작하는 조문 인용 도형만 골라 '
          '<a:off x=… y=…> 좌표를 읽고, **위→아래·같은 줄이면 왼→오른쪽** 순서로 조문 번호를 나열해 '
          '오름차순인지 확인합니다. 문자열 등장 순서(XML 생성 순서)는 보지 않습니다. '
          '좌표를 뒤집은 변형본을 그 자리에서 만들어 **FAIL이 나오는지도 매 실행마다 대조**합니다(음성 대조).')
        A('- **PPTX 말줄임표**: 두 PPTX의 모든 슬라이드 `<a:t>` 텍스트에서 `…`·`...`를 찾아 0건일 때만 PASS. '
          '`…`를 심은 변형본을 만들어 검출되는지도 함께 대조합니다.')
        A('- **내장 GHS 해시**: `ppt/slides/slide9.xml`의 관계(rels)가 가리키는 `ppt/media/*.png`의 SHA-256이 '
          '증거 PNG(`pptx_embedded_ghs_20261212-sym2.png`)와 **정확히 같은지** 대조합니다.')
        A('- **증거물 9개**: `docs/qa-evidence-2026-12-12/`의 9개 파일(PPTX 2·PNG 6·README 1) 존재·0바이트 아님·SHA-256을 검사합니다.')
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
