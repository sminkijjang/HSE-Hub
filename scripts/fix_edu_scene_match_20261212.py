#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""HSE-Hub 안전교육 — 사진↔캡션·포인트·표·나레이션 전수 일치 보정 (2026-12-12 6차 보완).

무엇을 하나
  1) 사진과 다른 장면을 설명하던 '장면(scene)' 슬라이드를 사진 내용에 맞춰 다시 씁니다.
     - 정기교육(근로자·관리감독자): 12/16개 교시가 모두 같은 TBM·작업허가 사진을 쓰면서
       교시 주제(굴착·프레스·지게차·응급처치·MSDS…)를 설명하던 문제 → 교시 주제에 맞는 사진으로 교체.
     - 실무과정(화학물질·LOTO·PSM·위험성평가): 같은 사진에 다른 교시 표를 붙이던 문제 → 사진에 보이는 것만 표로.
     - 작업과정(jobs): 거푸집·LPG·반응기·암석천공·철골 작업 사진에 다른 과정의 표를 붙이던 문제 → 사진 기준으로 수정.
  2) 바뀐 캡션·포인트·구성요소에 맞춰 해당 슬라이드의 강사 해설(narration)을 같은 생성기로 다시 씁니다.

사용
  python3 scripts/fix_edu_scene_match_20261212.py --check   # 바뀔 곳만 확인
  python3 scripts/fix_edu_scene_match_20261212.py --apply   # 반영
"""
import glob
import importlib.util
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EDU = os.path.join(ROOT, 'data', 'edu')


def _load_narration():
    p = os.path.join(ROOT, 'scripts', 'gen_narration_story.py')
    spec = importlib.util.spec_from_file_location('gen_narration_story', p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


NARR = _load_narration()

HB = 0xAC00


def gwa(w):
    for ch in reversed(str(w)):
        if '가' <= ch <= '힣':
            return w + ('과' if (ord(ch) - HB) % 28 else '와')
    return w + '와'


# ---------------------------------------------------------------- 사진 카탈로그
# caption: 화면 캡션 / subject: 사진이 보여주는 작업 한 줄
# elements: 사진에서 실제로 눈에 보이는 것 → (이름, 역할, 주요 위험)
CATALOG = {
    # --- 정기교육·실무과정 공통
    'law': dict(
        caption='법령집과 조문 서류, 서명란이 놓인 책상',
        subject='법령집과 조문 서류가 놓인 책상',
        elements=[('법령집', '조문 확인의 출발점', '구판·개정 미반영'),
                  ('조문·서류', '적용 조항 확인', '조항 오적용'),
                  ('서명·날인', '확인과 책임 표시', '대리 서명'),
                  ('개정 이력', '최신 조문 여부', '구법 적용'),
                  ('책상·기록', '근거 자료 보관', '근거 미비')]),
    'excavation': dict(
        caption='굴착기로 토사를 파내는 깊은 굴착 현장과 흙막이 버팀대, 출입 사다리, 상부 작업자',
        subject='흙막이 버팀대로 지지한 깊은 굴착 현장에서 굴착기로 토사를 파내는 장면',
        elements=[('굴착면·측벽', '사면과 토압 지지 상태', '기울기 미준수·붕괴'),
                  ('흙막이 버팀대', '측벽 수평 지지', '버팀대 이완·해체'),
                  ('굴착기', '토사 굴착과 반출', '작업 반경 내 접근'),
                  ('출입 사다리', '굴착부 출입 수단', '사다리 미설치·고정 불량'),
                  ('상부 굴착토·작업자', '상부 하중과 낙하', '상단 적재·낙하물')]),
    'respirator': dict(
        caption='방진마스크를 쓰고 얼굴 밀착을 확인하는 모습',
        subject='방진마스크를 쓰고 얼굴 밀착을 확인하는 작업자',
        elements=[('방진마스크', '분진·유해물질 흡입 방지', '규격 미달·재사용'),
                  ('밀착 확인', '안면과의 틈 점검', '밀착 검사 생략'),
                  ('보안경', '눈 보호', '미착용·김서림'),
                  ('안전모', '머리 보호', '마스크 끈 간섭'),
                  ('작업자', '착용 상태의 주체', '수염·안면 구조로 밀착 불량')]),
    'sitewalk': dict(
        caption='플랜트 현장을 순회하며 점검하는 관리자',
        subject='플랜트 통로를 따라 설비를 점검하며 걷는 관리자와 뒤따르는 작업자',
        elements=[('통로·바닥 표시', '보행 동선과 경계', '통로 적치·미끄럼'),
                  ('안전난간', '추락·전도 방지', '난간 손상'),
                  ('적재된 자재', '통로변 보관 상태', '통로 침범'),
                  ('안전 안내 게시판', '현장 기준·표지 게시', '게시물 미갱신'),
                  ('점검자', '위험요인 확인과 기록', '점검 형식화')]),
    'press': dict(
        caption='프레스기계 작업과 안전장치',
        subject='제어반 옆에서 프레스 슬라이드 아래로 소재를 넣는 작업자',
        elements=[('프레스 슬라이드', '소재 압착', '손 끼임'),
                  ('제어반', '행정 제어와 비상정지', '오조작'),
                  ('방호장치(광커튼·펜스)', '손이 들어오면 정지', '무력화·해제'),
                  ('작업자 손 위치', '금형 사이 접근', '방호 없이 접근'),
                  ('금형·소재', '소재 성형', '고정 불량·파손')]),
    'forklift': dict(
        caption='창고에서 팔레트를 지게차 마스트로 들어 올린 장면 — 운전자는 안전모와 형광조끼를 착용한 모습',
        subject='창고에서 팔레트를 지게차로 들어 올리는 장면',
        elements=[('지게차 마스트', '적재물 상승·하강', '마스트 높은 채 주행'),
                  ('팔레트·적재물', '적재 단위 화물', '높은 적재로 시야 가림'),
                  ('운전자 보호구', '안전모·형광조끼', '보호구 미착용'),
                  ('창고 통로', '차량·보행 동선', '보행자 근접'),
                  ('적재물 앞 시야', '전방 확인', '사각지대 진입')]),
    'firstaid': dict(
        caption='동료가 심폐소생술로 응급처치하는 모습',
        subject='마네킹으로 가슴압박과 자동심장충격기 사용을 익히는 응급처치 훈련',
        elements=[('쓰러진 사람(마네킹)', '의식·호흡 확인 대상', '2차 사고 위험'),
                  ('가슴압박', '심정지 시 초기 처치', '압박 중단·깊이 부족'),
                  ('주변 동료', '구조·신고 분담', '구조자도 위험에 노출'),
                  ('AED·응급 키트', '자동심장충격기와 장비', '장비 위치 미숙지'),
                  ('119 신고', '신고와 이송 요청', '신고 지연')]),
    'ghslabel': dict(
        caption='안전모와 장갑을 착용한 작업자가 파란 드럼에 위험폐기물 표지와 인화성 경고표지를 붙이는 모습',
        subject='파란 드럼에 위험폐기물 표지와 인화성 경고표지를 붙이는 작업자',
        elements=[('드럼 용기', '화학물질·폐기물 보관', '부식·누설'),
                  ('위험폐기물 표지', '폐기물 종류·취급 정보', '표지 미부착·훼손'),
                  ('인화성 경고표지(빨간 마름모)', '유해성 즉시 식별', '경고표지 누락'),
                  ('보호 장갑·안전모', '접촉·낙하물 보호', '미착용'),
                  ('팔레트 적재', '보관 구역 정리', '전도·혼합 보관')]),
    'supervisor': dict(
        caption='작업허가서를 확인하는 관리감독자',
        subject='현장에서 작업허가서와 점검 서류를 확인하는 관리감독자와 작업자',
        elements=[('작업허가서·점검표', '작업 전 확인과 승인', '서류만 확인·현장 미확인'),
                  ('관리감독자', '지시와 확인 책임', '구두 지시·기록 누락'),
                  ('작업자', '작업 내용과 위험 공유', '전달 누락'),
                  ('현장 배경', '작업 구역과 장비', '통제선 미확인'),
                  ('기록', '확인 결과 보관', '미기록')]),
    'confined': dict(
        caption='밀폐공간 맨홀에 환기 덕트를 연결하는 작업자들',
        subject='맨홀 개구부에 환기 덕트를 연결하고 가스측정기로 내부 공기를 확인하는 작업자들',
        elements=[('가스측정기', '산소·유해가스 농도 확인', '교정 불량·측정 생략'),
                  ('맨홀 개구부', '출입구와 내부 공간', '개구부 방치·추락'),
                  ('환기 덕트', '내부 공기 교환', '환기 중단'),
                  ('작업자 위치', '개구부 안팎 역할 분담', '감시인 없이 진입'),
                  ('감시인', '외부 대기와 구조 연락', '자리 이탈')]),
    'electric': dict(
        caption='배전반 내부 배선을 절연장갑으로 점검하는 작업자',
        subject='배전반 내부 배선과 차단기를 절연장갑·안면보호구로 점검하는 작업자',
        elements=[('배전반', '전원 개폐와 배선 집중', '통전 상태 오인'),
                  ('차단기·배선', '회로 차단과 전원 공급', '피복 손상·감전'),
                  ('절연장갑', '충전부 접촉 방지', '절연 성능 저하'),
                  ('안면보호구', '아크·비산 방지', '미착용'),
                  ('작업자 손 위치', '충전부 이격', '접근 거리 미준수')]),
    'towercrane': dict(
        caption='〈교육용 위험·위반 사례 예시〉 타워크레인 지브를 이동식 크레인으로 인양하는 동안 작업자가 지브 위에 올라서 있는 장면',
        subject='지브 인양 중 작업자가 인양물 위에 탑승한 장면 (위반 사례)',
        elements=[('인양 중인 지브', '타워크레인 부재 인양', '인양물 탑승·낙하'),
                  ('지브 위 작업자', '인양물에 탑승', '추락'),
                  ('이동식 크레인 훅·슬링', '부재 결속', '슬링 이탈'),
                  ('타워크레인 마스트', '조립 중 구조', '체결 토크 부족'),
                  ('하부 작업구역', '접근 통제', '통제 미실시')]),
    'orientation': dict(
        caption='작업 전 교육에서 교안을 설명하는 관리자와 작업자들',
        subject='회의실에서 교안과 노트북으로 작업 전 교육을 진행하는 관리자와 작업자들',
        elements=[('진행자', '교육·작업 지시 전달', '형식적 진행'),
                  ('작업자', '교육 참석과 질의', '참석 누락'),
                  ('교안·노트북', '교육 내용과 기록', '자료 미갱신'),
                  ('안전모', '현장 착용 준비', '미착용'),
                  ('회의실 게시물', '교육 환경과 게시', '게시 미갱신')]),
    'consult': dict(
        caption='현장에서 작업자와 개선 방안을 상의하는 전문가',
        subject='공장 현장에서 작업자와 개선 방안을 상의하는 전문가',
        elements=[('전문가', '현장 자문과 확인', '결정 대행'),
                  ('작업자', '현장 의견 전달', '의견 미반영'),
                  ('태블릿·서류', '점검 기록', '기록 누락'),
                  ('설비 배경', '대상 공정', '공정 오인'),
                  ('보호구', '현장 출입 준비', '미착용')]),
    'tbm': dict(
        caption='아침 TBM에서 작업자들이 브리핑을 듣는 모습',
        subject='건설 현장에서 반장이 클립보드를 들고 작업자들에게 작업 전 안전교육을 하는 장면',
        elements=[('TBM 진행자', '오늘 작업·위험·조치 공유', '형식적 진행'),
                  ('작업자 대형', '전원 참석과 역할 확인', '참석 누락'),
                  ('클립보드', '작업계획·점검표 확인', '기록 없는 구두 전달'),
                  ('보호구 착용 상태', '안전모·조끼 착용 확인', '미착용'),
                  ('현장 배경', '작업 구역과 통제 상태', '통제선 미확인')]),
    # --- 실무과정
    'msds': dict(
        caption='MSDS 문서와 화학물질 드럼을 대조하는 안전 관리자',
        subject='GHS 표지가 붙은 드럼 옆에서 MSDS 문서와 물질 표지를 대조하는 작업자',
        elements=[('MSDS 문서', '물질 정보와 조치', '최신본 미비치'),
                  ('GHS 그림문자', '유해성 식별', '표지 훼손'),
                  ('드럼 용기', '화학물질 보관', '부식·누설'),
                  ('보호 장갑', '접촉 방지', '재질 부적합'),
                  ('보관 구역', '혼합·전도 방지', '혼합 보관')]),
    'gasmeter': dict(
        caption='휴대용 복합가스측정기로 산소·유해가스 농도를 확인하는 작업자 — 샘플링 호스를 연결해 측정하는 모습',
        subject='휴대용 복합가스측정기로 측정값을 확인하는 작업자',
        elements=[('휴대용 복합가스측정기', '측정기 본체와 표시창', '교정·배터리 미확인'),
                  ('샘플링 호스·프로브', '측정 지점까지 가스 유입', '호스 막힘·연결 불량'),
                  ('측정자 보호구', '작업복·장갑 착용', '보호구 미착용'),
                  ('측정값 판독', '표시창 농도 확인', '단일 지점만 측정'),
                  ('감독·교육자', '절차 지도와 확인', '절차 생략 방치')]),
    'eyewash': dict(
        caption='비상 세안설비에서 눈을 세척하는 모습',
        subject='비상 세안설비에서 눈을 세척하는 작업자',
        elements=[('세안설비', '비상 시 눈 세척', '설비 미점검·장애물'),
                  ('작업자', '세척 자세', '세척 시간 미준수'),
                  ('급수 밸브·배관', '세척수 공급', '수압 부족'),
                  ('보호구', '오염원 접촉', '미착용'),
                  ('주변 통로', '접근 동선', '적치물 방해')]),
    'loto': dict(
        caption='개인 잠금장치와 꼬리표를 걸어 에너지를 격리하는 모습',
        subject='차단기 패널에 개인 잠금장치와 꼬리표를 채우는 작업자',
        elements=[('차단기', '에너지 차단 지점', '차단 누락'),
                  ('개인 잠금장치', '재통전 방지', '열쇠 공유·대리 잠금'),
                  ('꼬리표', '작업자·사유 표시', '표시 없는 잠금'),
                  ('작업자 손', '잠금 조작 주체', '충전부 접촉'),
                  ('패널 표시', '차단 상태 확인', '표시 미확인')]),
    'chemical': dict(
        caption='화학설비 배관과 밸브를 점검하는 작업자',
        subject='화학설비 배관과 밸브, 계기를 점검하는 작업자',
        elements=[('배관·플랜지', '유체 이송', '누설·부식'),
                  ('밸브', '유량·차단 조작', '오조작'),
                  ('계기·경보', '압력·온도 감시', '고장·미교정'),
                  ('작업자', '점검 주체', '보호구 미착용'),
                  ('비상 차단', '확산 방지', '미작동')]),
    # --- 작업과정(jobs)
    'crane': dict(
        caption='크레인으로 철제 거더를 교량 위로 내리며, 유도 로프를 잡은 작업자와 거더 곁에서 위치를 맞추는 작업자 2명이 보이는 현장',
        subject='크레인으로 철제 거더를 교량 위로 내리는 현장 — 유도 로프를 잡은 작업자와 거더 곁에서 위치를 맞추는 작업자 2명',
        elements=[('크레인 붐·인양 줄', '철제 거더 인양과 하강', '과부하·급정지'),
                  ('인양물(철제 거더)', '하중과 무게 중심', '결속 불량·낙하'),
                  ('슬링·유도 로프', '인양 중 흔들림 통제', '로프 풀림·로프 없이 인양'),
                  ('작업자 2명의 위치', '한 명은 거더 아래, 한 명은 거더 밖', '인양물 밑 접근'),
                  ('지반·아웃트리거', '받침판을 깐 지지 상태', '지반 침하·받침판 빠짐')]),
    'harness': dict(
        caption='전신형 안전대를 착용하고 고소 작업을 하는 모습',
        subject='전신형 안전대와 랜야드를 착용하고 구조물 가장자리에서 작업하는 모습',
        elements=[('전신형 안전대', '추락 시 하중 분산', '미착용·느슨한 착용'),
                  ('랜야드·후크', '부착점과 연결', '후크 미체결'),
                  ('부착점·난간', '고정 지점', '강도 부족·미지정'),
                  ('안전모', '낙하물·충돌 보호', '턱끈 미체결'),
                  ('발판·가장자리', '작업 위치', '난간 없는 가장자리')]),
    'formwork': dict(
        caption='거푸집 동바리를 조정하며 설치하는 작업자',
        subject='실내에서 거푸집 동바리를 조정하며 설치하는 작업자들',
        elements=[('거푸집·동바리', '슬래브 하중 지지', '동바리 침하·좌굴'),
                  ('조정 잭·상부 받침', '높이 조정과 고정', '잭 풀림'),
                  ('작업발판', '작업자 발판', '발판 유격'),
                  ('작업자 안전대', '추락 시 구속', '고정점 미체결'),
                  ('바닥 적재 자재', '자재 보관', '통로 적치')]),
    'gasgen': dict(
        caption='LPG 저장탱크와 배관 계기를 점검하는 작업자',
        subject='LPG 저장탱크와 배관의 압력계·밸브를 점검하는 작업자',
        elements=[('저장탱크 본체', 'LPG 저장', '과압·누설'),
                  ('배관·플랜지', '가스 이송', '누설·부식'),
                  ('압력계', '저장 압력 확인', '지침 오류'),
                  ('밸브', '차단·조정', '오조작'),
                  ('작업자', '점검 주체', '보호구 미착용')]),
    'reactor': dict(
        caption='반응기와 교반기 설비를 점검하는 운전원',
        subject='교반기 모터가 달린 반응기와 배관 계기를 점검하는 운전원',
        elements=[('반응기 본체', '반응·혼합', '과압·과열'),
                  ('교반기 모터', '교반 구동', '베어링 과열·정지'),
                  ('압력계', '내부 압력 확인', '지침 오류'),
                  ('배관·밸브', '원료·제품 이송', '누설·오조작'),
                  ('작업자', '점검 주체', '보호구 미착용')]),
    'rock': dict(
        caption='천공기로 암석에 발파공을 천공하는 작업',
        subject='천공기로 암석 사면에 발파공을 뚫는 작업과 뒤에서 지켜보는 작업자',
        elements=[('천공기·드릴 붐', '발파공 천공', '비산·협착'),
                  ('암석 사면', '천공 대상 암반', '낙석·붕괴'),
                  ('천공 위치·발파공', '발파공 배열', '장약 오류'),
                  ('작업자', '안전모·조끼 착용', '보호구 미착용'),
                  ('장비·작업자 이격', '안전거리 유지', '접근 통제 미실시')]),
    # --- 표(구성요소)만 사진에 맞춰 고치는 과정
    'loading': dict(
        caption='컨테이너 터미널의 갠트리 크레인과 적재 컨테이너, 크레인 아래를 지나는 셔틀버스가 보이는 장면',
        subject='항만 갠트리 크레인으로 컨테이너를 하역하는 현장',
        elements=[('갠트리 크레인·스프레더', '컨테이너 인양', '결속 불량·과부하'),
                  ('컨테이너', '하역 화물', '균형 이탈·낙하'),
                  ('선박', '적재 공간', '선체와의 협착'),
                  ('하역 통로', '크레인 아래 차량·보행', '통제선 미설치'),
                  ('하역 차량·통행', '작업자·차량 이동', '크레인 아래 정차')]),
    'logyard': dict(
        caption='숲 작업 현장에서 집재기(긴 붐·집게)로 원목 묶음을 들어 올리는 장면 — 집게 아래에 작업자 없음',
        subject='집재기로 원목 묶음을 들어 올리는 장면',
        elements=[('집재기 붐·집게', '원목 파지·운반', '파지 불량 낙하'),
                  ('원목 묶음', '인양 중 자재', '굴러떨어짐'),
                  ('장비 회전 반경', '붐·집게 이동 범위', '반경 내 접근'),
                  ('원목 더미', '적재된 원목', '더미 붕괴'),
                  ('작업 통제 구역', '집게 아래 출입 금지', '반경 내 접근')]),
    'radiation': dict(
        caption='방사선 작업구역에서 차폐체를 다루는 작업자',
        subject='통제선 안에서 배관 용접부에 방사선 촬영기를 설치하는 작업자',
        elements=[('방사선원·촬영기', '투과검사 방사선 발생', '피폭·선원 이탈'),
                  ('검사 대상 배관', '촬영 대상', '비산·협착'),
                  ('차폐·이격', '거리와 차폐로 피폭 저감', '이격 거리 미준수'),
                  ('경고 표지·통제선', '출입 제한', '표지 미게시'),
                  ('작업자 보호구', '피폭 저감 장비', '미착용')]),
    'foundry': dict(
        caption='용융 금속을 다루는 주물 작업자',
        subject='방열복과 페이스실드로 무장하고 용탕을 주형에 붓는 작업자',
        elements=[('용탕·노', '금속 용해와 주입', '용탕 비산·화상'),
                  ('방열복·페이스실드', '복사열·비산 보호', '보호구 미착용'),
                  ('주물·주형', '용탕 주입 대상', '습기·가스 폭발'),
                  ('작업자 자세', '용탕과 거리 유지', '비산 범위 내 접근'),
                  ('작업장 바닥', '습기·장애물', '물기·적치')]),
    'silo': dict(
        caption='〈교육용 위험 사례 예시〉 휠로더 포크로 덮개 비닐을 높이 든 채 벽면에서 비닐을 잡는 작업자 — 인양물 아래로 접근한 모습',
        subject='사일로 옆 저유 벽에서 휠로더가 덮개 비닐을 높이 든 동안 벽면에서 비닐을 잡는 작업자 (위험 사례)',
        elements=[('휠로더 포크', '덮개 비닐 인양', '인양물 아래 접근'),
                  ('벽면 작업자', '덮개 정리', '장비 작업반경 내 위치'),
                  ('저유 벽·덮개 비닐', '저장 공간 경계', '내부 진입·매몰'),
                  ('배경 사일로', '원료 저장 시설', '분진·질식 위험 구역'),
                  ('작업 바닥', '비산·미끄럼', '통제선 미설치')]),
}

# ------------------------------------------------------- 과정·교시별 사진 지정
def _all(n):
    return {i: n for i in range(1, n + 1)}


SCENE_MAP = {
    'data/edu/pro/regular-worker.json': {
        1: 'law', 2: 'excavation', 3: 'respirator', 4: 'sitewalk', 5: 'press', 6: 'forklift',
        7: 'firstaid', 8: 'ghslabel', 9: 'supervisor', 10: 'confined', 11: 'electric', 12: 'towercrane'},
    'data/edu/pro/regular-supervisor.json': {
        1: 'law', 2: 'excavation', 3: 'respirator', 4: 'sitewalk', 5: 'press', 6: 'forklift',
        7: 'firstaid', 8: 'ghslabel', 9: 'supervisor', 10: 'confined', 11: 'electric',
        12: 'towercrane', 13: 'supervisor', 14: 'orientation', 15: 'tbm', 16: 'consult'},
    'data/edu/pro/pro-chem.json': {1: 'msds', 2: 'gasmeter', 3: 'confined', 4: 'eyewash'},
    'data/edu/pro/pro-loto.json': _all(4) | {},
    'data/edu/pro/pro-psm.json': {1: 'chemical', 2: 'consult', 3: 'chemical', 4: 'sitewalk'},
    'data/edu/pro/pro-risk.json': _all(4),
    'data/edu/jobs/hazardous-substance.json': _all(8),
    'data/edu/jobs/crane.json': _all(8),
    'data/edu/jobs/formwork-shoring.json': _all(8),
    'data/edu/jobs/gas-generator.json': _all(8),
    'data/edu/jobs/reactor-agitator.json': _all(8),
    'data/edu/jobs/rock-excavation.json': _all(8),
    'data/edu/jobs/steel-frame.json': _all(8),
    'data/edu/jobs/loading-machine.json': _all(8),
    'data/edu/jobs/log-yard.json': _all(8),
    'data/edu/jobs/radiation.json': _all(8),
    'data/edu/jobs/foundry.json': _all(8),
    'data/edu/jobs/hopper-silo.json': _all(8),
    'data/edu/jobs/confined-space.json': _all(8),
    'data/edu/jobs/chemical-tank-in.json': _all(8),
    'data/edu/jobs/excavation.json': _all(8),
    'data/edu/jobs/ship-cargo.json': _all(8),
    'data/edu/jobs/press.json': _all(8),
}
# 같은 사진을 계속 쓰는 과정(_all)은 그 과정의 원래 사진 이름으로 채운다.
SELF = {
    'data/edu/pro/pro-loto.json': 'loto',
    'data/edu/pro/pro-risk.json': 'sitewalk',
    'data/edu/jobs/hazardous-substance.json': 'ghslabel',
    'data/edu/jobs/crane.json': 'crane',
    'data/edu/jobs/formwork-shoring.json': 'formwork',
    'data/edu/jobs/gas-generator.json': 'gasgen',
    'data/edu/jobs/reactor-agitator.json': 'reactor',
    'data/edu/jobs/rock-excavation.json': 'rock',
    'data/edu/jobs/steel-frame.json': 'harness',
    'data/edu/jobs/loading-machine.json': 'loading',
    'data/edu/jobs/log-yard.json': 'logyard',
    'data/edu/jobs/radiation.json': 'radiation',
    'data/edu/jobs/foundry.json': 'foundry',
    'data/edu/jobs/hopper-silo.json': 'silo',
    'data/edu/jobs/confined-space.json': 'confined',
    'data/edu/jobs/chemical-tank-in.json': 'confined',
    'data/edu/jobs/excavation.json': 'excavation',
    'data/edu/jobs/ship-cargo.json': 'loading',
    'data/edu/jobs/press.json': 'press',
}
for f, m in SCENE_MAP.items():
    if f in SELF:
        for k in list(m):
            m[k] = SELF[f]


def scene_board(asset):
    a = CATALOG[asset]
    els = a['elements']
    warn = '위반 사례' in a['subject'] or '위험 사례' in a['subject']
    points = [
        ('사진 속 장면: ' if warn else '사진 속 작업: ') + a['subject'],
        '이 장면에서 먼저 볼 것: %s %s' % (gwa(els[0][0]), els[1][0]),
        '사진 한 장에는 설비·통로·사람의 위치·보호구가 함께 담겨 있습니다. 무엇이 정상과 다른지 찾아보세요.',
        '발견한 이상은 그 자리에서 기록하고 관리감독자와 함께 조치합니다.',
    ]
    return a['caption'], points, [{'n': n, 'r': r, 'k': k} for n, r, k in els]


def groups(d):
    if 'courses' in d:
        for cid, co in d['courses'].items():
            for m in co['modules']:
                yield cid, co.get('title', ''), co.get('short', ''), m
    else:
        for m in d['modules']:
            yield d['id'], d.get('title', ''), d.get('short', ''), m


def dump(p, obj):
    with open(p, 'wb') as f:
        f.write(json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))


def run(fix):
    changes = 0
    for rel, mapping in SCENE_MAP.items():
        p = os.path.join(ROOT, rel)
        d = json.load(open(p))
        touched = False
        for cid, course, short, m in groups(d):
            if m['no'] not in mapping:
                continue
            asset = mapping[m['no']]
            cap, pts, els = scene_board(asset)
            lesson, _, topic = m['title'].partition(' · ')
            ctx = {'course': course, 'short': short or course, 'cat': d.get('cat', ''),
                   'lesson': lesson, 'topic': topic or lesson}
            for i, s in enumerate(m['slides'], 1):
                if s.get('kind') != 'scene':
                    continue
                b = s.get('board') or {}
                newimg = 'assets/edu/%s.webp' % asset
                diffs = []
                if b.get('image') != newimg:
                    diffs.append('%s→%s' % ((b.get('image') or '').split('/')[-1], asset + '.webp'))
                if b.get('caption') != cap:
                    diffs.append('caption')
                if b.get('points') != pts:
                    diffs.append('points')
                if b.get('components') != els:
                    diffs.append('components')
                seed = '%s|%s|%d' % (cid, m['no'], i)
                newnarr = NARR.build('scene', dict(b, caption=cap, points=pts, components=els), ctx, seed)
                if s.get('narration') != newnarr:
                    diffs.append('narration')
                if diffs:
                    changes += 1
                    print('%s mod%s s%d [%s] %s' % (rel, m['no'], i, asset, ','.join(diffs)))
                    if fix:
                        b['image'] = newimg
                        b['caption'] = cap
                        b['points'] = pts
                        b['components'] = els
                        s['board'] = b
                        s['narration'] = newnarr
                        touched = True
        if fix and touched:
            dump(p, d)
    print('scene slides changed:', changes)


if __name__ == '__main__':
    run(fix='--apply' in sys.argv)
