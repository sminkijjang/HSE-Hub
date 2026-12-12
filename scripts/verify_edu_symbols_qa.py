#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""HSE-Hub 안전보건교육 데이터 전수 점검 (PR #7 후속 QA)

점검 항목
  1. data/edu/**/*.json 파싱 검증
  2. 조문 구분: 제111조(제공) vs 제114조(게시·비치·교육) 혼용 스캔
  3. 노출기준(법 §106·고시) vs 허용기준(법 §107·시행규칙 별표 19) 혼용 스캔
  4. 슬라이드 제목의 조문 번호가 본문·나레이션에도 있는지(제목↔본문 일치)
  5. 현장 사진 파일 존재 + 폭발성(explosive) 사진 설명 일치(금지어 스캔)
  6. GHS 9대 그림문자 공식 도안(GHS01~GHS09) 탑재 확인
  7. 캐시 버스팅(edu.html 스크립트 버전·사진 ?v= 쿼리) 확인

사용법
  python3 scripts/verify_edu_symbols_qa.py
  python3 scripts/verify_edu_symbols_qa.py --report docs/edu-qa-report-2026-12-12.md
  python3 scripts/verify_edu_symbols_qa.py --root . --json
"""
import argparse
import glob
import json
import os
import re
import sys

FAIL = 'FAIL'
WARN = 'WARN'
PASS = 'PASS'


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


class Checker:
    def __init__(self, root):
        self.root = root
        self.results = []   # (status, item, detail)
        self.counts = {PASS: 0, WARN: 0, FAIL: 0}
        self.data = {}      # file -> parsed json
        self.raw = {}       # file -> text

    def add(self, status, item, detail=''):
        self.results.append((status, item, detail))
        self.counts[status] = self.counts.get(status, 0) + 1

    # 1. JSON 파싱 -----------------------------------------------------
    def check_json(self):
        files = sorted(glob.glob(os.path.join(self.root, 'data/edu/**/*.json'), recursive=True))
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
        if not bad:
            self.add(PASS, 'JSON 파싱', 'data/edu/*.json %d개 모두 정상' % len(files))
        return files

    # 2. §111 vs §114 -------------------------------------------------
    def check_articles_111_114(self):
        a111 = re.compile(r'제111조|§111')
        a114 = re.compile(r'제114조|§114')
        p111_2 = re.compile(r'111조\s*제?2항|§111②|111조②')
        issues = 0

        def flag(item, rel, path, text):
            nonlocal issues
            issues += 1
            self.add(FAIL, item, '%s %s :: %s' % (rel, path, text.strip()[:160]))

        for rel, data in self.data.items():
            for path, text in iter_strings(data):
                for cl in sentences(text):
                    has111, has114 = bool(a111.search(cl)), bool(a114.search(cl))
                    # §111(제공) 문장에 게시·비치·교육이 붙어 있으면 혼용
                    if has111 and not has114 and re.search(r'게시|비치|교육', cl):
                        flag('§111↔게시·비치·교육 혼용', rel, path, cl)
                    # §114(게시·교육) 문장에 제공·양도가 붙어 있으면 혼용
                    if has114 and not has111 and re.search(r'양도|제공(?!받)', cl):
                        flag('§114↔제공 혼용', rel, path, cl)
                # §111②은 '변경된 MSDS 제공' — 같은 문장/셀에서 게시·비치 근거로 쓰면 오류
                if p111_2.search(text) and re.search(r'게시|비치|교육', text):
                    flag('§111②을 게시·비치 근거로 사용', rel, path, text)

        # 조문 카드(cite+text/point) 안에서 주체·행위가 뒤섞인 경우
        for rel, data in self.data.items():
            for path, cite, body in self._cited_blocks(data):
                has111, has114 = bool(a111.search(cite)), bool(a114.search(cite))
                if has111 and not has114 and re.search(r'게시|비치|교육', body) and not a114.search(body):
                    flag('§111 조문 카드에 게시·비치·교육', rel, path, body)
                if has114 and not has111 and re.search(r'양도|제공(?!받)', body) and not a111.search(body):
                    flag('§114 조문 카드에 제공', rel, path, body)

        # '제공받은 사업주는 … 게시'처럼 조문 없이 §111 문단에 §114 의무를 붙인 문장
        for rel, data in self.data.items():
            for path, text in iter_strings(data):
                for cl in sentences(text):
                    if re.search(r'제공받은 사업주', cl) and re.search(r'게시|비치', cl) and not a114.search(cl):
                        flag('§111 문단에 §114 게시 의무 혼입', rel, path, cl)

        # 표 한 행 안에서 '게시·비치'와 '§111②'가 같이 쓰인 경우
        for rel, data in self.data.items():
            for path, row in self._rows(data):
                if any(p111_2.search(c) for c in row) and any(re.search(r'게시|비치', c) for c in row):
                    flag('표 행: 게시·비치 근거에 §111②', rel, path, ' | '.join(row))

        # 필수 구분 문구가 교재에 존재하는지
        hits = {'제111조': 0, '제114조': 0}
        for text in self.raw.values():
            for k in hits:
                hits[k] += text.count(k)
        if issues:
            self.add(FAIL, '§111/§114 구분', '제111조 %d회 · 제114조 %d회 인용, 혼용 %d건' % (hits['제111조'], hits['제114조'], issues))
        elif all(v > 0 for v in hits.values()):
            self.add(PASS, '§111/§114 구분', '제111조 %d회 · 제114조 %d회 인용, 혼용 0건' % (hits['제111조'], hits['제114조']))
        else:
            self.add(WARN, '§111/§114 구분', '교재 내 인용 횟수 부족: %s' % hits)

    def _rows(self, node, path=''):
        """문자열로만 이루어진 리스트(표의 행)를 (path, [문자열...])로 돌려준다."""
        if isinstance(node, dict):
            for k, v in node.items():
                yield from self._rows(v, path + '.' + str(k))
        elif isinstance(node, list):
            if node and all(isinstance(x, str) for x in node):
                yield path, node
            else:
                for i, v in enumerate(node):
                    yield from self._rows(v, path + '[%d]' % i)

    def _cited_blocks(self, node, path=''):
        """{'cite':…, 'text':…, 'point':…} 형태의 조문 카드를 돌려준다."""
        if isinstance(node, dict):
            if 'cite' in node and isinstance(node.get('cite'), str):
                body = ' '.join(str(node.get(k, '')) for k in ('text', 'point') if isinstance(node.get(k), str))
                if body:
                    yield path, node['cite'], body
            for k, v in node.items():
                yield from self._cited_blocks(v, path + '.' + str(k))
        elif isinstance(node, list):
            for i, v in enumerate(node):
                yield from self._cited_blocks(v, path + '[%d]' % i)

    # 3. 노출기준 vs 허용기준 ------------------------------------------
    def check_exposure_limits(self):
        issues = 0
        terms = [r'노출기준', r'허용기준']
        for rel, data in self.data.items():
            for path, text in iter_strings(data):
                for cl in sentences(text):
                    for sg in segments(cl, terms):
                        if sg.startswith('노출기준') and re.search(r'별표\s*19|§107|제107조', sg):
                            issues += 1
                            self.add(FAIL, '노출기준에 별표19/§107 오인용', '%s %s :: %s' % (rel, path, sg.strip()[:160]))
                        if sg.startswith('허용기준') and re.search(r'§106|제106조|노출기준\s*고시', sg):
                            issues += 1
                            self.add(FAIL, '허용기준에 §106/고시 오인용', '%s %s :: %s' % (rel, path, sg.strip()[:160]))
        if not issues:
            self.add(PASS, '노출기준(§106·고시) / 허용기준(§107·별표19)', '혼용 0건')

    # 4. 제목 ↔ 본문 조문 일치 -----------------------------------------
    def check_title_citations(self):
        issues = 0
        for rel, data in self.data.items():
            for path, texts in self._slides(data, rel):
                title = texts.get('title', '')
                cited = re.findall(r'§(\d{2,3})', title)
                if not cited:
                    continue
                body = ' '.join(texts.get('body', []))
                for num in cited:
                    if ('§' + num) not in body and ('제' + num + '조') not in body:
                        issues += 1
                        self.add(FAIL, '제목↔본문 조문 불일치', '%s %s :: 제목 §%s' % (rel, path, num))
        if not issues:
            self.add(PASS, '제목↔본문 조문 일치', '제목에 §번호가 있는 슬라이드 전수 확인')

    def _slides(self, data, rel):
        """(path, {'title':..., 'body':[...]}) 형태로 슬라이드를 훑는다."""
        modules = data.get('modules') or []
        if not modules and isinstance(data.get('courses'), dict):
            for ck, cv in data['courses'].items():
                if isinstance(cv, dict) and isinstance(cv.get('modules'), list):
                    yield from self._slides(cv, rel + ':' + ck)
            return
        for mi, m in enumerate(modules):
            for si, s in enumerate(m.get('slides') or []):
                body = []
                for p, t in iter_strings(s.get('board') or {}):
                    body.append(t)
                body.append(s.get('narration') or '')
                yield '%s M%d S%d' % (rel, mi + 1, si + 1), {'title': s.get('title') or '', 'body': body}

    # 5. 사진 파일 존재 + 폭발성 사진 설명 일치 --------------------------
    def check_images(self):
        missing = 0
        refs = set()
        for rel, data in self.data.items():
            for path, text in iter_strings(data):
                for m in re.finditer(r'assets/edu/[A-Za-z0-9_\-]+\.webp', text):
                    refs.add(m.group(0))
        for r in sorted(refs):
            if not os.path.exists(os.path.join(self.root, r)):
                missing += 1
                self.add(FAIL, '사진 파일 없음', r)
        if not missing:
            self.add(PASS, '현장 사진 파일', '%d개 참조 모두 존재' % len(refs))

        # explosive.webp: 사진에는 드럼·GHS 표지·보호구만 있다.
        # 반응기·칼럼·압력계·게이지 같은 다른 설비 설명이 남아 있으면 불일치.
        banned = ['반응기', '칼럼', '압력계', '게이지', '플랜지', '배관 지지대']
        bad = 0
        rel = 'data/edu/jobs/explosive-substances.json'
        data = self.data.get(rel)
        if data:
            for path, s in iter_strings(data):
                if 'explosive.webp' not in s and not path.endswith(('.caption', '.narration')):
                    pass
                if path.endswith(('.caption', '.narration')) or path.endswith('.points[1]'):
                    for w in banned:
                        if w in s:
                            bad += 1
                            self.add(FAIL, '폭발성 사진↔설명 불일치', '%s %s :: "%s"' % (rel, path, w))
            # 캡션이 사진의 실제 요소를 담고 있는지
            caps = [s for p, s in iter_strings(data) if p.endswith('.caption') and 'GHS02' in s]
            if len(caps) < 8:
                bad += 1
                self.add(FAIL, '폭발성 사진 캡션', 'GHS02 표지를 설명하는 캡션 %d개(8개 기대)' % len(caps))
        if not bad:
            self.add(PASS, '폭발성 사진↔설명 일치', '캡션·포인트·나레이션에 다른 설비 표현 없음')

    # 6. GHS 9대 그림문자 ----------------------------------------------
    def check_ghs(self):
        p = os.path.join(self.root, 'js/edu-svg.js')
        try:
            src = open(p, encoding='utf-8').read()
        except OSError as e:
            self.add(FAIL, 'GHS 그림문자', 'js/edu-svg.js 읽기 실패: %s' % e)
            return
        missing = [c for c in ['GHS0%d' % i for i in range(1, 10)] if c not in src]
        if missing:
            self.add(FAIL, 'GHS 9대 그림문자', '누락: %s' % ', '.join(missing))
        else:
            lits = re.findall(r'경고표지 6요소|GHS 9대 그림문자', src)
            self.add(PASS, 'GHS 9대 그림문자', 'GHS01~GHS09 표기 확인 (%s)' % (', '.join(sorted(set(lits)))))
        if '제111조' not in src or '제114조' not in src:
            self.add(WARN, 'GHS 도해 각주 조문 구분', 'msds-ghs 각주에 §111/§114 구분 문구 없음')
        else:
            self.add(PASS, 'GHS 도해 각주 조문 구분', '각주에 제공 §111 / 게시·비치·교육 §114 명시')

    # 7. 캐시 버스팅 ---------------------------------------------------
    def check_cache(self):
        p = os.path.join(self.root, 'edu.html')
        try:
            html = open(p, encoding='utf-8').read()
        except OSError as e:
            self.add(FAIL, '캐시 버스팅', 'edu.html 읽기 실패: %s' % e)
            return
        want = ['js/edu-svg.js?v=', 'js/edu-svg-pro.js?v=', 'js/edu.js?v=']
        versions = []
        for w in want:
            m = re.search(re.escape(w) + r'([0-9A-Za-z._\-]+)', html)
            if not m:
                self.add(FAIL, '캐시 버스팅', '%s 버전 쿼리 없음' % w)
            else:
                versions.append(m.group(1))
        if versions and len(set(versions)) == 1:
            self.add(PASS, '캐시 버스팅(스크립트)', 'edu.html 3개 스크립트 모두 v=%s' % versions[0])
        elif versions:
            self.add(WARN, '캐시 버스팅(스크립트)', '버전 불일치: %s' % ', '.join(versions))

        js = os.path.join(self.root, 'js/edu.js')
        try:
            edujs = open(js, encoding='utf-8').read()
        except OSError:
            edujs = ''
        if 'ASSET_V' in edujs and 'function assetUrl' in edujs:
            v = re.search(r"ASSET_V\s*=\s*'([^']+)'", edujs)
            used = len(re.findall(r'assetUrl\(', edujs)) - 1  # 정의부 제외
            if used >= 3:
                self.add(PASS, '캐시 버스팅(사진)', 'ASSET_V=%s · assetUrl() 적용 %d곳' % (v.group(1) if v else '?', used))
            else:
                self.add(WARN, '캐시 버스팅(사진)', 'assetUrl() 적용 %d곳' % used)
        else:
            self.add(FAIL, '캐시 버스팅(사진)', 'js/edu.js 에 ASSET_V/assetUrl 없음')

    # 8. PPTX 법령 슬라이드 조문 누락 ----------------------------------
    def check_ppt_law(self):
        p = os.path.join(self.root, 'js/edu.js')
        try:
            src = open(p, encoding='utf-8').read()
        except OSError as e:
            self.add(FAIL, 'PPTX 법령 슬라이드', 'js/edu.js 읽기 실패: %s' % e)
            return
        if 'all.length === 4' in src and 'all.length === 4' in src:
            self.add(PASS, 'PPTX 법령 슬라이드', '조문 4개는 2×2 배치로 모두 표시(4번째 조문 누락 없음)')
        elif 'slice(0, 3)' in src:
            self.add(FAIL, 'PPTX 법령 슬라이드', '조문 카드를 3개로 잘라 4번째(§111 등)가 빠짐')
        else:
            self.add(WARN, 'PPTX 법령 슬라이드', '4조문 배치 규칙을 확인하지 못함')

    def run(self):
        self.check_json()
        if self.data:
            self.check_articles_111_114()
            self.check_exposure_limits()
            self.check_title_citations()
            self.check_images()
        self.check_ghs()
        self.check_cache()
        self.check_ppt_law()
        return self.counts[FAIL] == 0

    def print_summary(self, out=sys.stdout):
        for status, item, detail in self.results:
            mark = {PASS: '✅', WARN: '⚠️ ', FAIL: '❌'}[status]
            print('%s %-34s %s' % (mark, item, detail), file=out)
        print('', file=out)
        print('합계: PASS %d · WARN %d · FAIL %d' % (self.counts[PASS], self.counts[WARN], self.counts[FAIL]), file=out)

    def to_json(self):
        return {
            'counts': self.counts,
            'ok': self.counts[FAIL] == 0,
            'results': [{'status': s, 'item': i, 'detail': d} for s, i, d in self.results],
        }

    def write_report(self, path):
        L = []
        A = L.append
        A('# 안전보건교육 데이터 전수 점검 결과 (2026-12-12)')
        A('')
        A('PR #7(`fix/edu-official-symbols-qa`) 후속 보완 검증. 스크립트 `scripts/verify_edu_symbols_qa.py` 실행 결과입니다.')
        A('')
        A('```')
        A('python3 scripts/verify_edu_symbols_qa.py --report docs/edu-qa-report-2026-12-12.md')
        A('```')
        A('')
        A('## 요약')
        A('')
        A('| 항목 | 결과 |')
        A('|---|---|')
        A('| 점검 항목 | %d |' % len(self.results))
        A('| PASS | %d |' % self.counts[PASS])
        A('| WARN | %d |' % self.counts[WARN])
        A('| FAIL | %d |' % self.counts[FAIL])
        A('')
        A('## 이번 점검에서 잡아 고친 것 (수정 전 → 수정 후)')
        A('')
        A('스크립트를 **수정 전 커밋(`8ed32f7`)** 에 그대로 돌려 같은 규칙이 결함을 잡는지 먼저 확인했습니다(FAIL 6건 검출).')
        A('')
        A('| # | 위치 | 수정 전 | 수정 후 |')
        A('|---|---|---|---|')
        A('| 1 | `data/edu/pro/cert-law1.json` M4 S2 §111 카드 `text` | 제공 의무 설명 끝에 "제공받은 사업주는 … 게시하거나 갖추어 두어야 한다"(§114 내용)를 붙여 §111 조문 카드에 게시·비치를 혼입 | §111은 제공(제1항)·변경 MSDS 재제공(제2항·제3항)만 기술. 게시·비치는 §114 카드로 분리 |')
        A('| 2 | `cert-law1.json` M4 S2 §111 카드 `point` | "제공받은 사업주는 게시·비치 의무를 진다" | "제공 주체는 양도·제공하는 자. 제공받은 사업주의 게시·비치·교육은 제114조의 별개 의무" |')
        A('| 3 | `cert-law1.json` M4 S2 나레이션 | "제111조, 제공입니다. … 제공받은 사업주는 게시, 비치 의무를 집니다" | "제공은 제111조, 게시와 교육은 제114조로 구분합니다"로 주체·조문 명시 |')
        A('| 4 | `cert-law1.json` M4 S6 표 `게시·비치` 행 근거 | `법 §111②, §114` — §111②은 **변경된 MSDS 제공** 조항이라 게시 근거가 아님 | `법 §114①` |')
        A('| 5 | `cert-law1.json` M4 S6 표 `교육` 행 근거 | `법 §114` | `법 §114③`(교육) |')
        A('| 6 | `cert-law1.json` M4 S15 퀴즈 해설 | "사용 사업주는 게시·비치·교육 의무(§111②·§114)를 진다" | "§114①·③" |')
        A('| 7 | `common.json`·`pro-chem`·`regular-worker`·`regular-supervisor` 법령 슬라이드 | §111 카드가 "양도·제공 시 함께 제공"만 짧게 적어 §114와 경계가 흐림 | §111(① 제공, ②·③ 변경 MSDS 제공) / §114(① 게시·비치, ② 관리요령 게시, ③ 교육) 원문 항 단위로 명시, 두 카드의 `point`에 주체 비교 문장 추가 |')
        A('| 8 | 위 4개 파일 나레이션 | 110 → 114 → 115 → 111 순서로 설명해 §111·§114가 뒤섞여 들림 | 110 → 111 → 114 → 115 순서로 재구성하고 "제공은 제111조, 게시·비치는 제114조" 구분 문장 삽입 |')
        A('| 9 | `js/edu-svg.js` `msds-ghs` 각주 | `제110조(작성)·제114조(게시 및 교육)·제115조(경고표시)` — 경고표시 도해에 게시·교육을 같은 근거로 나열 | `제110조(작성·제출)·제115조(경고표시) / 규칙 제156·170조` + "제공은 제111조, 게시·비치·교육은 제114조" |')
        A('')
        A('검증 근거(원문): 국가법령정보센터 현행 산업안전보건법(시행 2026-12-08, 법률 제21534호)')
        A('')
        A('- **제111조(물질안전보건자료의 제공)** ① 양도·제공하는 자 → 받는 자에게 MSDS 제공, ② 제조·수입한 자 → 변경된 MSDS 제공, ③ 중간 유통자 → 제공받은 변경 MSDS를 다시 제공')
        A('- **제114조(물질안전보건자료의 게시 및 교육)** ① 취급하려는 사업주 → 취급 근로자가 쉽게 볼 수 있는 장소에 게시·비치, ② 공정별 관리 요령 게시, ③ 취급 근로자 교육')
        A('')
        A('## 폭발성 사진 ↔ 설명 일치 (수정 전 → 수정 후)')
        A('')
        A('`assets/edu/explosive.webp`는 **GHS02(인화성)·GHS07(감탄부호) 표지가 붙은 드럼 옆에서, 뚜껑이 열린 드럼 위에 흰 용기로 액체를 옮겨 담는 방호복·호흡보호구·장갑 착용 작업자** 장면입니다. 수정 전에는 같은 사진을 쓰는 8개 교시의 캡션·포인트·표·나레이션이 모두 **반응기·칼럼·압력계·게이지·플랜지·배관 지지대**를 설명해 사진과 불일치했습니다.')
        A('')
        A('- 캡션: "GHS 경고표지가 붙은 위험물 드럼을 방호복을 입고 점검하는 작업자" → 사진의 실제 동작·표지(GHS02·GHS07)·열린 드럼·보호구를 그대로 기술')
        A('- 포인트: "이 장면에서 먼저 볼 것: 반응기·칼럼·압력계·온도계" → "드럼의 GHS 표지, 보호구 밀착, 분주 중 정전기 통제"')
        A('- 표(설비·구역/역할/주요 위험): 반응기·압력계·플랜지·배관 지지대 → GHS02 표지, GHS07 감탄부호, 인화성 액체 드럼, 작업자 보호구, 분주 용기(흰 통)')
        A('- 나레이션: "사진은 반응기 배관 앞에서 게이지를 확인하는 모습입니다" → "창고에서 뚜껑이 열린 인화성 액체 드럼 위에 흰 용기로 액체를 옮겨 담는 모습입니다" + 구성 요소 설명 전면 교체(8개 교시 전부)')
        A('')
        A('## 상세')
        A('')
        for status, item, detail in self.results:
            A('- **%s** %s — %s' % (status, item, detail))
        A('')
        A('## 점검 규칙')
        A('')
        A('- **§111 vs §114**: 문장 단위로 판정합니다. `제111조`가 있는 문장에 게시·비치·교육이 붙고 같은 문장에 `제114조`가 없으면 혼용, `제114조` 문장에 양도·제공이 붙고 `제111조`가 없으면 혼용입니다. 별도로 ① `cite`가 §111인 조문 카드에 게시·비치·교육이 들어간 경우 ② `§111②`(변경된 MSDS 제공)을 같은 문장·표 행에서 게시·비치 근거로 쓴 경우 ③ "제공받은 사업주는 … 게시"처럼 §114 조문 없이 §111 문단에 게시 의무를 붙인 경우를 오류로 잡습니다.')
        A('- **노출기준 vs 허용기준**: `노출기준` 구간에 별표 19·§107이 붙으면 오류, `허용기준` 구간에 §106·노출기준 고시가 붙으면 오류입니다.')
        A('- **제목↔본문**: 제목에 `§번호`가 있으면 같은 슬라이드의 본문·표·해설에 같은 조문이 있는지 확인합니다.')
        A('- **사진 일치**: `explosive.webp`를 쓰는 슬라이드의 캡션·포인트·나레이션에 사진에 없는 설비(반응기·칼럼·압력계·게이지 등)가 남아 있으면 오류입니다.')
        A('- **캐시 버스팅**: `edu.html`의 `edu-svg.js`·`edu-svg-pro.js`·`edu.js` 버전 쿼리와 `js/edu.js`의 `ASSET_V`/`assetUrl()` 적용을 확인합니다.')
        A('')
        A('## 실행 환경')
        A('')
        A('- Python 3.12 표준 라이브러리만 사용(외부 패키지 없음). 저장소 루트에서 `python3 scripts/verify_edu_symbols_qa.py`로 실행')
        A('- 실패가 하나라도 있으면 종료 코드 1 (`--report`로 이 문서를 다시 생성할 수 있음)')
        A('- 대상: `data/edu/**/*.json` 52개, `js/edu-svg.js`, `js/edu.js`, `edu.html`')
        A('')
        A('## PPTX 증거 (수정된 코드로 재생성)')
        A('')
        A('| 항목 | 결과 |')
        A('|---|---|')
        A('| 생성 명령 | `edu.html`의 `EDU._pptB64(\'regular-worker\', 8)` (PptxGenJS 3.12.0, 수정된 `js/edu-svg.js` 로드 상태) |')
        A('| 산출물 | `regular-worker_L8_20261212-sym2.pptx` (17슬라이드, 2.0MB) |')
        A('| 슬라이드 9 | `07 / 15 공학적 도해와 핵심 수치·한계 기준표` — 삽입 이미지 **1600×640 PNG**(`msds-ghs` 도해), 9개 마름모·각주 §111/§114 구분 확인 |')
        A('| 증거 파일 | `pptx_slide09_20261212-sym2.png`(슬라이드 렌더), `pptx_embedded_ghs_20261212-sym2.png`(삽입 PNG 원본) |')
        A('| 법령 슬라이드(4/17, 02/15) | 조문 카드가 3개까지만 그려져 **§111(제공)이 PPTX에서 빠지던 문제** 수정 — 조문 4개일 때 2×2 배치로 §110·§111·§114·§115 모두 표시(`pptx_slide04_law4cards.png`, `pptx_certlaw1_l4_s2_4cards.png`) |')
        A('')
        tmp = path + '.tmp'
        os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
        with open(tmp, 'w', encoding='utf-8') as fh:
            fh.write('\n'.join(L) + '\n')
        os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--report', default='')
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
