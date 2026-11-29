# LCS LAB 회의록 (`lcs-minutes`)

백승우 대표 디렉터 · 정윤선 디렉터 두 사람이 **실시간으로 함께 쓰고 보는 회의록** PWA.

- 주소: https://bswjys.github.io/lcs-minutes/
- 저장: 기기 안(localStorage) + 함께 공유 시 Firebase Realtime Database `lcs_minutes_rooms/{방 코드}`
  - 회의록 → `records/{id}`, 메모장 → `scratchpad/{id}` (지운 항목은 `{deleted:true}` 흔적만 남겨 두 기기에서 같이 사라지게)
  - 읽음 표시 → `records/{id}/readBy/{seungu|yunseon}` = 읽은 시각(timestamp)

## 기능

| 영역 | 내용 |
| --- | --- |
| 회의록 | 날짜 · 안건(제목) · 카테고리 · 기록한 사람 · 참여자 |
| 👀 읽음 표시 | 카드 위(카테고리 ↔ 날짜 사이)에 `✓ 승우·윤선`(둘 다) · `✓ 승우`(한 명) · `읽음 전`. 홈 위쪽 `나: 승우` 를 눌러 이 기기 사람을 고르면, 회의록을 열 때 `records/{id}/readBy` 에 읽은 시각이 자동으로 기록되고 두 기기에 실시간으로 보여요 |
| 📝 메모장 | 떠오른 생각을 먼저 적어 두고, 골라서 회의록으로 옮기는 공유 스크래치패드 (작성자·수정·삭제·다중 선택·반영됨 탭) |
| 메모 올리기 | 고른 메모를 기존 회의록의 ‘나눈 이야기’ 끝에 `[메모 반영 · MM/DD 작성자]` 로 붙이거나, 새 회의록에 채운 채 열기 |
| 나눈 이야기 | 길게 붙여넣기 편한 메모 (자동 저장) |
| 확정된 결정사항 | 파란 강조 박스 |
| 할 일 | 담당자(승우·윤선·함께) · 기한 · 완료 체크, 홈 상단 미완료 카운트 + 모아보기 |
| 카테고리 | 전체 · 굿즈 · 책/집필 · 강의/사역 · 블로그/홍보 · 운영/기타 |
| 검색 | 제목·메모·결정·할 일 키워드 |
| 카톡 요약 복사 | `[LCS LAB 회의록] 날짜 · 카테고리 / 제목 / 결정 / 할 일` |
| 함께 공유 | 새 방 1클릭 생성, 방 코드 참여, `?room=` 초대 링크, SSE 실시간 + 5초 폴링 폴백 · 메모장 `scratchpad` 도 같은 방으로 실시간 공유 |
| 백업 | JSON 내보내기 / 불러오기 (updatedAt 기준 병합) |
| 자료실 | 메모 안의 주소를 '바로 열기' 칩으로 — 탭하면 새 창에서 PDF가 열림 |
| 아이폰 | 화면 확대 금지, 입력칸 16px, 모달 열림 중 배경 스크롤 잠금 |

## 파이널 PDF 자료실

- 주소: https://bswjys.github.io/lcs-minutes/docs/
- `docs/` 폴더에 최종본 PDF를 영문 파일명으로 모아 두고, `docs/index.html`에서 제목·쪽수·설명과 함께 연다.
- 서비스워커는 `/docs/` 경로를 가로채지 않는다(항상 네트워크에서 바로 받아 온다).

## 파일

- `index.html` · `styles.css` · `app.js` — 앱 본체
- `docs/` — 파이널 PDF 자료실 (PDF + `index.html`)
- `manifest.webmanifest` · `sw.js` · `icon*.svg/png` — PWA
- `make_icons.py` — 아이콘 재생성
- `test_app.py` — Playwright 자동 검증 (390 · 1280)

## 검증

```bash
LD_LIBRARY_PATH=/workspace/.browserlibs/lib python3 test_app.py
```
