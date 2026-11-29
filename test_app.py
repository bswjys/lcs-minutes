#!/usr/bin/env python3
"""LCS LAB 회의록 · 자동 검증

    LD_LIBRARY_PATH=/workspace/.browserlibs/lib python3 test_app.py

검증 항목
  · PWA(manifest · sw lcs-minutes-v1 · 꽉 찬 아이콘 180/192/512 · viewport 고정)
  · 홈: 요약 카드(미완료 할 일 · 회의록 · 이번 달) · 오늘 챙길 일 · 카테고리 칩 · 검색
  · 회의록 작성: 제목 · 날짜 · 카테고리 · 기록한 사람 · 참여자 · 나눈 이야기 · 확정 결정 · 할 일(담당자·기한·완료)
  · 카카오톡 요약 복사 형식 · 미완료 할 일 모아보기 · 담당자 필터 · 완료 목록
  · JSON 내보내기 / 불러오기 · 자동 저장(localStorage)
  · 📝 메모장: 메모 작성(작성자)·수정·삭제·다중 선택·반영됨 탭·되돌리기
  · 메모 → 기존 회의록 memo 끝에 [메모 반영 · MM/DD 작성자] 로 이어 붙이기 · 새 회의록으로 올리기
  · 메모장 Firebase /lcs_minutes_rooms/{방}/scratchpad 실시간 공유(수정·삭제·회의록 올리기까지)
  · 읽음 표시(readBy): 이 기기 ‘나’ 고르기 · 카드 상단 칩(둘 다/한 명/읽음 전) · 상세 읽음 줄 · 새 회의록 작성자 읽음
  · 함께 공유: 실제 Firebase /lcs_minutes_rooms 쓰기·읽기·두 기기 동기화 · readBy 실시간 공유
  · 아이폰 화면 고정: input/textarea font-size >= 16px · 모달 열림 중 배경 잠금 · 가로 넘침 0
  · 390 / 1280 렌더 · 콘솔 오류 0
  · 스크린샷 downloads/lcs_minutes/01_home_390.png · 02_meeting_390.png · 03_tasks_390.png
  ·          10_scratchpad_390.png · 11_scratchpad_move_390.png
  ·          12_read_pick_390.png · 13_read_states_390.png · 14_read_detail_390.png
  ·          15_read_me_sheet_390.png · 16_read_detail_two_390.png
"""
import asyncio
import json
import os
import random
import socket
import string
import threading
import urllib.request
from datetime import datetime, timedelta
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.async_api import async_playwright

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))
SHOTS = os.path.join(ROOT, "downloads", "lcs_minutes")
FB = "https://baby-feeding-9f820-default-rtdb.asia-southeast1.firebasedatabase.app"
TODAY = datetime.now()


def day(offset=0):
    return (TODAY + timedelta(days=offset)).strftime("%Y-%m-%d")


def chip_dot(offset=0):
    """화면 칩 형식 — 11.30"""
    d = TODAY + timedelta(days=offset)
    return f"{d.month}.{d.day}"


def chip_slash(offset=0):
    """화면 기한 칩 형식 — 12/4"""
    d = TODAY + timedelta(days=offset)
    return f"{d.month}/{d.day}"


PASS, FAIL, WARN, ERRORS = [], [], [], []


def check(name, cond, detail=""):
    if cond:
        PASS.append(name)
        print(f"  ✓ {name}")
    else:
        FAIL.append(f"{name} — {detail}")
        print(f"  ✗ {name} — {detail}")


def warn(name, detail=""):
    WARN.append(f"{name} — {detail}")
    print(f"  ! {name} — {detail}")


class QuietHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *args):
        pass

    def process_request(self, request, client_address):
        self.finish_request(request, client_address)
        self.shutdown_request(request)


class SingleServer(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64


def start_server():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    handler = lambda *a, **kw: QuietHandler(*a, directory=BASE, **kw)
    srv = SingleServer(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def http_json(method, url, body=None):
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as res:
        raw = res.read().decode("utf-8")
        return json.loads(raw) if raw else None


def seed_meetings():
    def m(mid, date, title, cat, author, people, memo, decisions, tasks):
        return {
            "id": mid, "date": date, "title": title, "category": cat, "author": author,
            "people": people, "memo": memo, "decisions": decisions, "tasks": tasks,
            "createdAt": 1764300000000, "updatedAt": 1764300000000,
        }

    return [
        m("m_seed1", day(0), "2인용 커플 샤워가운 · 무드등 굿즈 9종 확정",
          "goods", "both", ["seungu", "yunseon"],
          "윤선: 샤워가운은 2인용으로 가면 사진이 예뻐요. 로고는 Touching Love / 만지는 사랑 두 가지로.\n"
          "승우: 무드등은 인증샷이 잘 나오는 게 좋아요. 첫 생산은 30세트로 시작해요.",
          "샤워가운 2인용 + 무드등 + 커플티로 1차 9종 확정\n로고는 한·미 두 버전으로 제작",
          [
              {"id": "t1", "text": "굿즈 9종 최종 견적 받기", "who": "yunseon", "due": day(3), "done": False},
              {"id": "t2", "text": "한·미 로고 시안 2종 뽑기", "who": "both", "due": day(5), "done": False},
              {"id": "t3", "text": "샤워가운 원단 샘플 확인", "who": "seungu", "due": "", "done": True},
          ]),
        m("m_seed2", day(-6), "『만지는 사랑』 1장 원고 방향",
          "book", "yunseon", ["seungu", "yunseon"],
          "1장은 ‘말하지 못한 사랑’에서 시작해 성경의 언어로 이어가기.\n윤선: 부부가 같이 읽을 수 있게 문장을 짧게.",
          "1장 초고는 윤선이 금요일까지 3장 분량 작성\n2장 제목은 다음 회의에서 정하기",
          [
              {"id": "t4", "text": "1장 초고 마무리", "who": "yunseon", "due": day(-1), "done": False},
              {"id": "t5", "text": "책 제목 후보 5개 정리", "who": "seungu", "due": "", "done": False},
          ]),
        m("m_seed3", day(-13), "가정사역 블로그 20편 발행 순서",
          "blog", "seungu", ["seungu", "yunseon"],
          "신혼·부부·사춘기 자녀 순으로 독자가 몰리는 순서대로 발행.\n첫 5편은 부흥회 문의로 연결.",
          "블로그 1~20편 발행 순서 확정\n매주 화·금 2편씩 올리기",
          [
              {"id": "t6", "text": "1~5편 편집해서 예약 발행", "who": "seungu", "due": day(1), "done": False},
          ]),
    ]


def seed_read_meetings():
    """읽음 표시(readBy) 상태 3가지 — 둘 다 · 한 명만 · 아무도 안 읽음"""
    ts = 1795900000000

    def m(mid, date, title, cat, read_by):
        return {
            "id": mid, "date": date, "title": title, "category": cat, "author": "both",
            "people": ["seungu", "yunseon"],
            "memo": f"{title} — 나눈 이야기", "decisions": f"{title} — 결정",
            "tasks": [], "createdAt": ts, "updatedAt": ts, "readBy": read_by,
        }

    return [
        m("m_rb_both", day(0), "둘 다 읽은 회의록", "ops", {"seungu": ts, "yunseon": ts}),
        m("m_rb_one", day(-1), "승우만 읽은 회의록", "goods", {"seungu": ts}),
        m("m_rb_none", day(-2), "아무도 안 읽은 회의록", "book", {}),
    ]


async def new_page(browser, width=390, height=844, seed=None, init_script=None, label="main"):
    ctx = await browser.new_context(
        viewport={"width": width, "height": height},
        device_scale_factor=2,
        accept_downloads=True,
        locale="ko-KR",
    )
    page = await ctx.new_page()
    page.on("console", lambda m: ERRORS.append((label, f"[{m.type}] {m.text}")) if m.type == "error" else None)
    page.on("pageerror", lambda e: ERRORS.append((label, f"[pageerror] {e}")))
    script = ""
    if seed is not None:
        script += f"localStorage.setItem('lcs-minutes.v1', {json.dumps(json.dumps({'meetings': seed, 'tomb': {}}))});"
    if init_script:
        script += init_script
    if script:
        await page.add_init_script(script)
    return ctx, page


async def goto(page, port, suffix=""):
    url = f"http://127.0.0.1:{port}/index.html{suffix}"
    last = None
    for _ in range(4):
        try:
            await page.goto(url, wait_until="load", timeout=40000)
            await page.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=20000)
            return
        except Exception as exc:
            last = exc
            await page.wait_for_timeout(500)
    raise last


async def overflow(page):
    return await page.evaluate(
        "() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth"
    )


async def small_inputs(page):
    return await page.evaluate("""() => {
      const bad = [];
      document.querySelectorAll('input, textarea, select').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 16) bad.push((el.id || el.className) + ':' + fs);
      });
      return bad;
    }""")


async def hide_toast(page):
    await page.evaluate("""() => { const t = document.getElementById('toast'); if (t) { t.hidden = true; t.classList.remove('show'); } }""")


async def card_count(page):
    return await page.evaluate("() => document.querySelectorAll('.meet').length")


async def flat(page, selector):
    return " ".join((await page.inner_text(selector)).split())


async def run():
    os.makedirs(SHOTS, exist_ok=True)
    srv, port = start_server()
    seed = seed_meetings()

    async with async_playwright() as p:
        browser = await p.chromium.launch()

        # ═════════ 1. 모바일 390 · 홈 ═════════
        print("\n[1] 모바일 390 홈")
        ctx, page = await new_page(browser, 390, 844, seed=seed, label="mobile")
        await ctx.grant_permissions(["clipboard-read", "clipboard-write"])
        await goto(page, port)
        await page.wait_for_timeout(400)

        check("앱 타이틀", await page.title() == "LCS LAB 회의록", await page.title())
        vp = await page.evaluate("() => document.querySelector('meta[name=viewport]').content")
        check("viewport 확대 금지", "maximum-scale=1.0" in vp and "user-scalable=no" in vp, vp)
        check("브랜드 표기 LCS LAB 회의록", "LCS LAB" in (await page.inner_text(".brand")) and "회의록" in (await page.inner_text(".brand")))
        check("회의록 3편 렌더", await card_count(page) == 3, str(await card_count(page)))
        check("미완료 할 일 5개", await page.inner_text("#statOpen") == "5", await page.inner_text("#statOpen"))
        check("회의록 3편 카운트", await page.inner_text("#statMeetings") == "3")
        check("이번 달 표시", "이번 달" in await page.inner_text("#statMonth"), await page.inner_text("#statMonth"))
        check("오늘 챙길 일 3개 노출", await page.evaluate("() => document.querySelectorAll('#tsList .ot-row').length") == 3)
        check("기한 지난 할 일 D-day", "지남" in await page.inner_text("#tsList"), await page.inner_text("#tsList"))
        check("390 가로 넘침 0", await overflow(page) == 0, str(await overflow(page)))
        check("16px 미만 입력칸 없음(홈)", await small_inputs(page) == [], str(await small_inputs(page)))
        check("카테고리 칩 6개(전체 포함)", await page.evaluate("() => document.querySelectorAll('#catChips .chip').length") == 6)
        check("혼자 쓰는 중 표시", "혼자" in await page.inner_text("#sharePill"), await page.inner_text("#sharePill"))
        check("함께 쓰기 안내 배너", await page.is_visible("#shareBanner"))

        await hide_toast(page)
        await page.screenshot(path=os.path.join(SHOTS, "01_home_390.png"))

        # ═════════ 2. 새 회의록 작성 ═════════
        print("\n[2] 새 회의록 작성")
        await page.click("#fabNew")
        await page.wait_for_timeout(320)
        check("작성 시트 열림", await page.is_visible("#meetSheet"))
        check("모달 열림 중 배경 잠금", await page.evaluate("() => document.body.classList.contains('modal-open')"))
        check("모달 열림 중 화면 고정(position fixed)", await page.evaluate("() => getComputedStyle(document.body).position") == "fixed")

        await page.fill("#mTitle", "겨울 부흥회 강의 구성 · 교회 3곳 일정")
        await page.click('#mCatChips [data-mcat="lecture"]')
        await page.click('#mAuthorChips [data-author="seungu"]')
        await page.fill("#mMemo", "겨울 부흥회는 3주간 3개 교회. 1주차는 ‘가정의 회복’으로 열고, 마지막 주는 부부 초청의 밤으로 마무리.\n교회 측 요청: 30분 강의 + 15분 Q&A.")
        await page.fill("#mDecisions", "3개 교회 일정 확정\n부부 초청의 밤은 2주차 금요일")
        await page.click("#addTask")
        await page.wait_for_timeout(150)
        await page.fill(".task:last-child .task-text", "3개 교회 담임목사님께 일정 회신")
        await page.click(".task:last-child .task-who")  # 함께
        await page.fill(".task:last-child .task-due", day(4))
        await page.click("#addTask")
        await page.wait_for_timeout(150)
        await page.fill(".task:last-child .task-text", "부부 초청의 밤 초청장 만들기")
        await page.click(".task:last-child .task-who")  # 윤선
        await page.wait_for_timeout(500)

        check("제목 저장", await page.evaluate("() => window.__lcs.state.meetings.find(m => m.title.includes('겨울 부흥회'))") is not None)
        check("카테고리 강의/사역 저장", await page.evaluate("() => window.__lcs.state.meetings.some(m => m.category === 'lecture')"))
        check("기록한 사람 승우", await page.evaluate("() => window.__lcs.state.meetings.find(m => m.title.includes('겨울 부흥회')).author") == "seungu")
        check("할 일 2개", await page.evaluate("() => document.querySelectorAll('#mTasks .task').length") == 2)
        check("할 일 담당자 순환(승우→함께→윤선)", await page.evaluate("() => document.querySelectorAll('#mTasks .task-who')[1].textContent.trim()") == "윤선",
              await page.evaluate("() => document.querySelectorAll('#mTasks .task-who')[1].textContent.trim()"))
        check("상세 16px 미만 입력칸 없음", await small_inputs(page) == [], str(await small_inputs(page)))
        check("할 일 카운트 0/2", "0/2" in await page.inner_text("#taskCount"), await page.inner_text("#taskCount"))
        check("회의 날짜 칩 표시", chip_dot() in await page.inner_text("#mDateText"), await page.inner_text("#mDateText"))
        check("기한 칩 표시", chip_slash(4) in await page.inner_text("#mTasks"), await page.inner_text("#mTasks"))

        await page.evaluate("() => { const s = document.querySelector('#meetSheet .sheet'); if (s) s.scrollTop = 0; }")
        await page.wait_for_timeout(300)
        await page.screenshot(path=os.path.join(SHOTS, "02_meeting_390.png"))
        await page.evaluate("() => { const s = document.querySelector('#meetSheet .sheet'); const t = document.querySelector('.tasks-block'); if (s && t) s.scrollTop = t.offsetTop - 90; }")
        await page.wait_for_timeout(300)
        await page.screenshot(path=os.path.join(SHOTS, "07_meeting_tasks_390.png"))
        await page.evaluate("() => { const s = document.querySelector('#meetSheet .sheet'); if (s) s.scrollTop = 0; }")

        # 완료 체크
        await page.click("#mTasks .task:first-child .check")
        await page.wait_for_timeout(250)
        check("완료 체크 표시", await page.evaluate("() => document.querySelector('#mTasks .task').classList.contains('is-done')"))
        check("완료 카운트 1/2", "1/2" in await page.inner_text("#taskCount"), await page.inner_text("#taskCount"))

        await page.click("#meetClose")
        await page.wait_for_timeout(300)
        check("닫은 뒤 배경 잠금 해제", not await page.evaluate("() => document.body.classList.contains('modal-open')"))
        check("카드 4편", await card_count(page) == 4, str(await card_count(page)))
        check("새 회의록 카드 노출", "겨울 부흥회" in await page.inner_text("#listWrap"))
        check("미완료 할 일 6개", await page.inner_text("#statOpen") == "6", await page.inner_text("#statOpen"))
        check("390 가로 넘침 0(카드 추가 후)", await overflow(page) == 0, str(await overflow(page)))
        check("localStorage 자동 저장", await page.evaluate("() => JSON.parse(localStorage.getItem('lcs-minutes.v1')).meetings.length") == 4)

        # ═════════ 3. 카테고리 필터 · 검색 ═════════
        print("\n[3] 필터 · 검색")
        await page.click('#catChips [data-cat="goods"]')
        await page.wait_for_timeout(250)
        check("굿즈 필터 1편", await card_count(page) == 1, str(await card_count(page)))
        check("굿즈 카드만", "샤워가운" in await page.inner_text("#listWrap"))
        await page.click('#catChips [data-cat="all"]')
        await page.wait_for_timeout(200)
        check("전체 필터 4편", await card_count(page) == 4)

        await page.fill("#searchInput", "초청장")
        await page.wait_for_timeout(250)
        check("검색(할 일 키워드) 1편", await card_count(page) == 1, str(await card_count(page)))
        await page.fill("#searchInput", "원고 방향")
        await page.wait_for_timeout(250)
        check("검색(제목) 1편", await card_count(page) == 1, str(await card_count(page)))
        await page.fill("#searchInput", "없는단어")
        await page.wait_for_timeout(250)
        check("검색 결과 없음 안내", "찾는 회의록이 없어요" in await page.inner_text("#listWrap"))
        await page.click("#searchClear")
        await page.wait_for_timeout(250)
        check("검색 지우면 4편", await card_count(page) == 4)

        # ═════════ 4. 카톡 요약 복사 ═════════
        print("\n[4] 카톡 요약 복사")
        await page.click('.meet:has-text("겨울 부흥회")')
        await page.wait_for_timeout(320)
        await page.click("#copyKakao")
        await page.wait_for_timeout(400)
        clip = await page.evaluate("() => navigator.clipboard.readText()")
        print("    --- clipboard ---")
        for line in clip.splitlines():
            print("    " + line)
        check("복사 머리말 [LCS LAB 회의록]", clip.startswith("[LCS LAB 회의록]"), clip[:40])
        check("복사 날짜 포함", f"{TODAY.year}년" in clip)
        check("복사 카테고리", "강의/사역" in clip)
        check("복사 제목", "겨울 부흥회 강의 구성" in clip)
        check("복사 결정 섹션", "확정된 결정" in clip and "- 3개 교회 일정 확정" in clip)
        check("복사 할 일 체크박스", "[x]" in clip and "[ ]" in clip, clip)
        check("복사 담당자 표기", "윤선" in clip)
        check("복사 기한 표기", "~" in clip)
        check("복사 토스트", "카톡" in await page.inner_text("#toast"), await page.inner_text("#toast"))

        # ═════════ 5. 할 일 모아보기 ═════════
        print("\n[5] 할 일 모아보기")
        await page.click("#meetClose")
        await page.wait_for_timeout(260)
        await page.click("#ovTasks")
        await page.wait_for_timeout(320)
        check("모아보기 열림", await page.is_visible("#tasksSheet"))
        total_open = await page.evaluate("() => document.querySelectorAll('#openTaskList .ot-row').length")
        check("미완료 6개 모두 표시", total_open == 6, str(total_open))
        check("모아보기 배경 잠금", await page.evaluate("() => document.body.classList.contains('modal-open')"))
        check("모아보기 16px 미만 없음", await small_inputs(page) == [], str(await small_inputs(page)))
        await hide_toast(page)
        await page.screenshot(path=os.path.join(SHOTS, "03_tasks_390.png"))

        await page.click('#taskWhoChips [data-twho="yunseon"]')
        await page.wait_for_timeout(250)
        ys = await page.evaluate("() => document.querySelectorAll('#openTaskList .ot-row').length")
        check("담당자 필터(윤선)", 0 < ys < total_open, f"{ys} / {total_open}")
        await page.click('#taskWhoChips [data-twho="all"]')
        await page.wait_for_timeout(200)

        before = await page.inner_text("#statOpen")
        await page.click("#openTaskList .ot-row:first-child .check")
        await page.wait_for_timeout(300)
        after = await page.inner_text("#statOpen")
        check("모아보기에서 완료 체크 → 카운트 감소", int(after) == int(before) - 1, f"{before} → {after}")
        await page.click("#doneToggle")
        await page.wait_for_timeout(250)
        check("완료한 할 일 보기", await page.is_visible("#doneTaskList"))
        await page.click("#tasksClose")
        await page.wait_for_timeout(300)

        # ═════════ 6. JSON 백업 / 복원 ═════════
        print("\n[6] JSON 백업 · 복원")
        await page.click("#settingsBtn")
        await page.wait_for_timeout(300)
        async with page.expect_download(timeout=15000) as dl_info:
            await page.click("#exportBtn")
        dl = await dl_info.value
        path = os.path.join(SHOTS, dl.suggested_filename)
        await dl.save_as(path)
        with open(path, "r", encoding="utf-8") as f:
            backup = json.load(f)
        check("내보내기 파일명", dl.suggested_filename.startswith("LCS_LAB_회의록_"), dl.suggested_filename)
        check("내보내기 4편", len(backup.get("meetings", [])) == 4, str(len(backup.get("meetings", []))))
        check("내보내기 할 일 포함", any(m.get("tasks") for m in backup["meetings"]))

        ctx2, page2 = await new_page(browser, 390, 844, label="restore")
        await goto(page2, port)
        await page2.click("#settingsBtn")
        await page2.wait_for_timeout(250)
        await page2.set_input_files("#importFile", path)
        await page2.wait_for_timeout(600)
        check("불러오기 후 4편", await card_count(page2) == 4, str(await card_count(page2)))
        check("불러오기 후 제목 확인", "겨울 부흥회" in await page2.inner_text("#listWrap"))
        await page2.click("#settingsClose")
        await page2.wait_for_timeout(200)

        # ═════════ 6-2. 처음 쓰는 화면 · 공유 시작 화면 ═════════
        print("\n[6-2] 첫 화면 · 공유 시작")
        fresh_ctx, fresh = await new_page(browser, 390, 844, label="fresh")
        await goto(fresh, port)
        await fresh.wait_for_timeout(400)
        check("처음엔 빈 안내", "첫 회의록을 남겨 보세요" in await fresh.inner_text("#listWrap"))
        check("처음엔 공유 배너", await fresh.is_visible("#shareBanner"))
        await hide_toast(fresh)
        await fresh.screenshot(path=os.path.join(SHOTS, "08_empty_390.png"))
        await fresh.click("#shareBannerBtn")
        await fresh.wait_for_timeout(320)
        check("공유 시트: 새 방 만들기 보임", await fresh.is_visible("#roomNew"))
        check("공유 시트: 방 코드 입력 보임", await fresh.is_visible("#joinWrap"))
        check("공유 시트: 방 코드 상자 숨김", not await fresh.is_visible("#roomBox"))
        await fresh.screenshot(path=os.path.join(SHOTS, "09_share_new_390.png"))
        await fresh.click("#shareClose")
        await fresh.wait_for_timeout(200)

        # ═════════ 6-3. 📝 메모장 · 회의록으로 올리기 ═════════
        print("\n[6-3] 메모장 · 회의록으로 올리기")
        if await page.is_visible("#settingsSheet"):
            await page.click("#settingsClose")
            await page.wait_for_timeout(250)
        check("메모장 진입 버튼", await page.is_visible("#padEntry"))
        check("처음엔 메모 배지 숨김", not await page.is_visible("#padBadge"))

        await page.click("#padEntry")
        await page.wait_for_timeout(340)
        check("메모장 시트 열림", await page.is_visible("#padSheet"))
        check("메모장 배경 잠금", await page.evaluate("() => document.body.classList.contains('modal-open')"))
        check("메모장 16px 미만 입력칸 없음", await small_inputs(page) == [], str(await small_inputs(page)))
        check("메모장 가로 넘침 0", await overflow(page) == 0, str(await overflow(page)))
        check("메모장 빈 안내", "메모장이 비어 있어요" in await page.inner_text("#padList"))
        check("작성자 칩 3개(승우·윤선·함께)", await page.evaluate("() => document.querySelectorAll('#padAuthorChips .chip').length") == 3)

        await page.fill("#padInput", "샤워가운 라벨은 하얀 바탕에 금색으로 했으면 좋겠어요")
        await page.click('#padAuthorChips [data-padauthor="yunseon"]')
        await page.click("#padAdd")
        await page.wait_for_timeout(320)
        check("메모 1개 저장", await page.evaluate("() => window.__lcs.state.notes.length") == 1)
        check("메모 작성자 윤선", await page.evaluate("() => window.__lcs.state.notes[0].author") == "yunseon")
        check("메모 카드 노출", "금색" in await page.inner_text("#padList"))
        check("입력창 비워짐", await page.input_value("#padInput") == "")
        check("선택 전 올리기 버튼 비활성", await page.evaluate("() => document.getElementById('padMoveSelected').disabled"))

        await page.fill("#padInput", "부부 초청의 밤엔 촛불 대신 무드등을 케요")
        await page.click('#padAuthorChips [data-padauthor="seungu"]')
        await page.click("#padAdd")
        await page.fill("#padInput", "블로그 3편에 샤워가운 사진을 먼저 넣기")
        await page.click('#padAuthorChips [data-padauthor="both"]')
        await page.click("#padAdd")
        await page.wait_for_timeout(340)
        check("메모 3개", await page.evaluate("() => window.__lcs.state.notes.length") == 3)
        check("남은 메모 3 탭", "남은 메모 3" in await flat(page, "#padTabs"), await flat(page, "#padTabs"))

        await page.click("#padClose")
        await page.wait_for_timeout(320)
        check("메모장 배지 3", await page.inner_text("#padBadge") == "3", await page.inner_text("#padBadge"))
        check("메모장 배지 노출", await page.is_visible("#padBadge"))
        check("메모장 안내 문구", "3개" in await page.inner_text("#padEntrySub"), await page.inner_text("#padEntrySub"))

        # 수정
        await page.click("#padEntry")
        await page.wait_for_timeout(320)
        await page.click('.note:has-text("금색") [data-note-edit]')
        await page.wait_for_timeout(280)
        check("메모 수정창 열림", await page.is_visible("#padList [data-edit-text]"))
        await page.fill("#padList [data-edit-text]", "샤워가운 라벨은 하얀 바탕에 로즈골드 금색으로")
        await page.click("#padList [data-edit-save]")
        await page.wait_for_timeout(320)
        check("메모 수정 저장", "로즈골드" in await page.inner_text("#padList"))
        check("수정이 localStorage 에 저장", await page.evaluate("() => window.__lcs.state.notes.some(n => n.text.includes('로즈골드'))"))

        # 다중 선택 → 기존 회의록에 올리기
        await page.click('.note:has-text("금색") [data-pick]')
        await page.click('.note:has-text("무드등") [data-pick]')
        await page.wait_for_timeout(280)
        check("선택 2개 강조", await page.evaluate("() => document.querySelectorAll('#padList .note.picked').length") == 2)
        check("선택한 N개 올리기 라벨", await page.inner_text("#padMoveSelected") == "선택한 2개 올리기", await page.inner_text("#padMoveSelected"))
        await hide_toast(page)
        await page.screenshot(path=os.path.join(SHOTS, "10_scratchpad_390.png"))

        await page.click("#padMoveSelected")
        await page.wait_for_timeout(340)
        check("어디로 올릴까요 시트", await page.is_visible("#moveSheet"))
        check("올릴 곳 제목", "어디로 올릴까요" in await page.inner_text("#moveTitle"))
        check("올릴 메모 수 안내", "메모 2개" in await page.inner_text("#moveDesc"), await page.inner_text("#moveDesc"))
        check("새 회의록 옵션 노출", await page.is_visible("#moveNew"))
        move_rows = await page.evaluate("() => document.querySelectorAll('#moveList [data-move-to]').length")
        check("기존 회의록 4편 나열", move_rows == 4, str(move_rows))
        check("회의록 제목·카테고리 표시", "겨울 부흥회" in await page.inner_text("#moveList") and "굿즈" in await page.inner_text("#moveList"))
        await hide_toast(page)
        await page.screenshot(path=os.path.join(SHOTS, "11_scratchpad_move_390.png"))

        before_updated = await page.evaluate("() => window.__lcs.state.meetings.find(m => m.title.includes('겨울 부흥회')).updatedAt")
        await page.wait_for_timeout(80)
        await page.click('.move-row:has-text("겨울 부흥회")')
        await page.wait_for_timeout(600)
        memo = await page.evaluate("() => window.__lcs.state.meetings.find(m => m.title.includes('겨울 부흥회')).memo")
        stamp = f"{TODAY.month}/{TODAY.day}"
        check("기존 나눈 이야기 유지", "겨울 부흥회는 3주간" in memo)
        check("메모 반영 머리말(작성자 윤선)", f"[메모 반영 · {stamp} 윤선]" in memo, memo[-120:])
        check("메모 반영 머리말(작성자 승우)", f"[메모 반영 · {stamp} 승우]" in memo)
        check("메모 내용이 회의록에 붙음", "로즈골드 금색으로" in memo and "무드등을 케요" in memo)
        check("붙인 뒤 updatedAt 갱신",
              await page.evaluate("() => window.__lcs.state.meetings.find(m => m.title.includes('겨울 부흥회')).updatedAt") > before_updated)
        check("올린 메모 2개 반영 처리", await page.evaluate("() => window.__lcs.state.notes.filter(n => n.movedTo).length") == 2)
        check("반영 대상 회의록 기록",
              await page.evaluate("() => window.__lcs.state.notes.find(n => n.movedTo).movedTo.meetingTitle") == "겨울 부흥회 강의 구성 · 교회 3곳 일정")
        check("올리기 시트 닫힘", not await page.is_visible("#moveSheet"))
        check("남은 메모 1", "남은 메모 1" in await flat(page, "#padTabs"), await flat(page, "#padTabs"))
        check("올리기 토스트", "올렸어요" in await page.inner_text("#toast"), await page.inner_text("#toast"))

        # 반영됨 탭 · 되돌리기
        await page.click('#padTabs [data-padtab="moved"]')
        await page.wait_for_timeout(280)
        check("반영됨 메모 2개", await page.evaluate("() => document.querySelectorAll('#padList .note.moved').length") == 2)
        check("반영됨 배지에 회의록 제목", "반영됨 · 겨울 부흥회" in await page.inner_text("#padList"), await page.inner_text("#padList"))
        check("반영됨 탭엔 선택 버튼 없음", not await page.is_visible("#padActions"))
        await page.click('.note.moved:has-text("무드등") [data-note-restore]')
        await page.wait_for_timeout(340)
        check("되돌리면 남은 메모로", "남은 메모 2" in await flat(page, "#padTabs"), await flat(page, "#padTabs"))

        # 개별 올리기 → 새 회의록
        await page.click('.note:has-text("블로그 3편") [data-note-move]')
        await page.wait_for_timeout(340)
        check("개별 올리기는 1개만", "메모 1개" in await page.inner_text("#moveDesc"), await page.inner_text("#moveDesc"))
        await page.click("#moveNew")
        await page.wait_for_timeout(700)
        check("새 회의록 작성 시트 열림", await page.is_visible("#meetSheet"))
        new_memo = await page.input_value("#mMemo")
        check("새 회의록 메모 미리 채움", "[메모 반영 · " in new_memo and "블로그 3편에 샤워가운 사진을 먼저 넣기" in new_memo, new_memo[:120])
        check("새 회의록 머리말 작성자 함께", f"[메모 반영 · {stamp} 함께]" in new_memo, new_memo[:60])
        check("새 회의록 제목은 비어 있음", await page.input_value("#mTitle") == "")
        check("회의록 5편으로 늘어남", await page.evaluate("() => window.__lcs.state.meetings.length") == 5)
        check("새 회의록으로 올린 메모는 반영 처리", await page.evaluate("() => window.__lcs.state.notes.filter(n => !n.movedTo).length") == 1)
        await page.click("#meetClose")
        await page.wait_for_timeout(340)
        check("메모장 배지 1(되돌린 메모)", await page.inner_text("#padBadge") == "1", await page.inner_text("#padBadge"))
        saved = await page.evaluate("() => JSON.parse(localStorage.getItem('lcs-minutes.v1'))")
        check("메모 localStorage 저장", len(saved.get("notes", [])) == 3, str(len(saved.get("notes", []))))

        # ═════════ 6-4. 메모장 · 함께 공유(Firebase) ═════════
        print("\n[6-4] 메모장 · 함께 공유")
        room2 = "PAD" + "".join(random.choice(string.ascii_uppercase + "23456789") for _ in range(5))
        room2_url = f"{FB}/lcs_minutes_rooms/{room2}"
        p1ctx, pa2 = await new_page(browser, 390, 844, label="padA")
        await goto(pa2, port, f"?room={room2}")
        try:
            await pa2.wait_for_function("() => ['live','polling'].includes(window.__lcs.net.mode)", timeout=25000)
        except Exception as exc:
            warn("메모장 방 연결", str(exc))
        check("메모장 방 연결", await pa2.evaluate("() => window.__lcs.net.mode") in ("live", "polling"))

        await pa2.click("#padEntry")
        await pa2.wait_for_timeout(320)
        await pa2.fill("#padInput", f"공유 메모장 {room2} 첫 메모")
        await pa2.click("#padAdd")
        await pa2.wait_for_timeout(2400)
        remote = http_json("GET", f"{room2_url}/scratchpad.json") or {}
        texts = [v.get("text") for v in remote.values() if isinstance(v, dict)]
        check("서버 scratchpad 에 메모 저장", f"공유 메모장 {room2} 첫 메모" in texts, str(texts))

        p2ctx, pb2 = await new_page(browser, 390, 844, label="padB")
        await goto(pb2, port, f"?room={room2}")
        try:
            await pb2.wait_for_function("() => window.__lcs.state.notes.length > 0", timeout=25000)
            got_note = True
        except Exception:
            got_note = False
        check("B 기기 메모 수신", got_note and await pb2.evaluate("() => window.__lcs.state.notes.length") == 1)
        await pb2.click("#padEntry")
        await pb2.wait_for_timeout(340)
        check("B 메모장에 내용 표시", f"공유 메모장 {room2}" in await pb2.inner_text("#padList"))

        await pb2.click("#padList [data-note-edit]")
        await pb2.wait_for_timeout(250)
        await pb2.fill("#padList [data-edit-text]", f"공유 메모장 {room2} 윤선이 고침")
        await pb2.click("#padList [data-edit-save]")
        await pb2.wait_for_timeout(2400)
        try:
            await pa2.wait_for_function("() => document.body.innerText.includes('윤선이 고침')", timeout=20000)
            check("A 기기에 수정 반영", True)
        except Exception:
            check("A 기기에 수정 반영", False, "20초 안에 반영 안 됨")

        await pb2.evaluate("() => { window.confirm = () => true; }")
        await pb2.click("#padList [data-note-del]")
        await pb2.wait_for_timeout(2400)
        left = http_json("GET", f"{room2_url}/scratchpad.json")
        left_vals = [v for v in (left or {}).values() if isinstance(v, dict)]
        check("서버에서도 메모 삭제(남은 건 지움 표시만)",
              all(v.get("deleted") is True for v in left_vals), str(left)[:160])
        try:
            await pa2.wait_for_function("() => window.__lcs.state.notes.length === 0", timeout=20000)
            check("A 기기에서도 삭제 반영", True)
        except Exception:
            check("A 기기에서도 삭제 반영", False, "20초 안에 반영 안 됨")

        # 올리기 → 새 회의록 → 두 기기 동기화
        await pa2.fill("#padInput", f"공유 메모장 {room2} 두 번째 메모")
        await pa2.click("#padAdd")
        await pa2.wait_for_timeout(500)
        await pa2.click("#padList [data-note-move]")
        await pa2.wait_for_timeout(340)
        await pa2.click("#moveNew")
        await pa2.wait_for_timeout(700)
        await pa2.fill("#mTitle", f"메모장 회의 {room2}")
        await pa2.wait_for_timeout(2600)
        remote = http_json("GET", f"{room2_url}.json") or {}
        recs = remote.get("records") or {}
        made = [r for r in recs.values() if isinstance(r, dict) and r.get("title") == f"메모장 회의 {room2}"]
        check("메모장에서 만든 새 회의록이 서버에 올라감", len(made) == 1, str(len(recs)))
        if made:
            check("서버 회의록 메모에 [메모 반영] 블록", "[메모 반영 · " in (made[0].get("memo") or ""))
            check("서버 회의록 메모에 메모 내용", f"공유 메모장 {room2} 두 번째 메모" in (made[0].get("memo") or ""))
        try:
            await pb2.wait_for_function(
                f"() => document.querySelector('#listWrap').innerText.includes('메모장 회의 {room2}')", timeout=20000)
            check("B 기기에 새 회의록 수신", True)
        except Exception:
            check("B 기기에 새 회의록 수신", False, "20초 안에 반영 안 됨")

        try:
            await p1ctx.close()
            await p2ctx.close()
        except Exception:
            pass
        try:
            http_json("DELETE", f"{room2_url}.json")
            check("메모장 테스트 방 정리", True)
        except Exception as exc:
            warn("메모장 테스트 방 정리", str(exc))

        # ═════════ 6-5. 읽음 표시(승우·윤선) ═════════
        print("\n[6-5] 읽음 표시 · readBy")
        rb_seed = seed_read_meetings()
        rctx, rp = await new_page(browser, 390, 844, seed=rb_seed, label="reads")
        await goto(rp, port)
        await rp.wait_for_timeout(420)

        # 나 미선택 — 배너로 고르기
        check("나 미선택: 고르기 배너 보임", await rp.is_visible("#meBanner"))
        check("나 미선택: 칩 ‘나 정하기’", "나 정하기" in await flat(rp, "#meMini"), await flat(rp, "#meMini"))
        await hide_toast(rp)
        await rp.screenshot(path=os.path.join(SHOTS, "12_read_pick_390.png"))
        await rp.click('#meBanner [data-me="seungu"]')
        await rp.wait_for_timeout(320)
        check("배너에서 승우 선택 → localStorage 저장",
              await rp.evaluate("() => localStorage.getItem('lcs-minutes.me.v1')") == "seungu")
        check("고르면 배너 숨김", not await rp.is_visible("#meBanner"))
        check("홈 칩 ‘나: 승우’", "나: 승우" in await flat(rp, "#meMini"), await flat(rp, "#meMini"))
        check("나 선택 토스트", "승우" in await rp.inner_text("#toast"), await rp.inner_text("#toast"))

        # 카드 상단 읽음 칩 3종
        rows = await rp.evaluate("""() => Array.from(document.querySelectorAll('.meet')).map((c) => ({
          title: c.querySelector('.meet-title').textContent.trim(),
          text: c.querySelector('.reads').textContent.trim(),
          cls: c.querySelector('.reads').className,
        }))""")
        by_title = {r["title"]: r for r in rows}
        both = by_title.get("둘 다 읽은 회의록", {})
        one = by_title.get("승우만 읽은 회의록", {})
        none = by_title.get("아무도 안 읽은 회의록", {})
        check("둘 다 읽음 칩 ‘✓ 승우·윤선’", both.get("text") == "✓ 승우·윤선", str(both))
        check("둘 다 읽음 초록(reads-both)", "reads-both" in (both.get("cls") or ""), str(both))
        check("한 명만 읽음 칩 ‘✓ 승우’", one.get("text") == "✓ 승우", str(one))
        check("한 명만 읽음 파랑(reads-one)", "reads-one" in (one.get("cls") or ""), str(one))
        check("아무도 안 읽음 ‘읽음 전’", none.get("text") == "읽음 전", str(none))
        check("읽음 전 회색(reads-none)", "reads-none" in (none.get("cls") or ""), str(none))

        # 배치 — 카드 상단 한 줄, 카테고리와 날짜 사이
        geo = await rp.evaluate("""() => {
          const card = document.querySelector('.meet');
          const top = card.querySelector('.meet-top').getBoundingClientRect();
          const reads = card.querySelector('.reads').getBoundingClientRect();
          const date = card.querySelector('.meet-date').getBoundingClientRect();
          const cat = card.querySelector('.cat').getBoundingClientRect();
          return {
            inTop: reads.top >= top.top - 1 && reads.bottom <= top.bottom + 1,
            sameLine: Math.abs((reads.top + reads.bottom) / 2 - (date.top + date.bottom) / 2) < 3,
            afterCat: reads.left > cat.right,
            beforeDate: reads.right <= date.left + 1,
            oneRow: top.height < 30,
          };
        }""")
        check("읽음 칩이 카드 상단 줄에 있음", geo["inTop"], str(geo))
        check("읽음 칩이 날짜와 같은 줄", geo["sameLine"], str(geo))
        check("읽음 칩이 카테고리와 날짜 사이 한 줄", geo["afterCat"] and geo["beforeDate"] and geo["oneRow"], str(geo))
        check("390 가로 넘침 0(읽음 표시)", await overflow(rp) == 0, str(await overflow(rp)))
        await hide_toast(rp)
        await rp.screenshot(path=os.path.join(SHOTS, "13_read_states_390.png"))

        # 카드를 열면 자동 읽음 기록
        await rp.click('.meet:has-text("아무도 안 읽은")')
        await rp.wait_for_timeout(420)
        check("상세를 열면 내 읽음 시각 기록",
              await rp.evaluate("() => { const m = window.__lcs.state.meetings.find(x => x.id === 'm_rb_none'); return Number(m.readBy.seungu) > 0; }"))
        check("상세 상단 읽음 줄 보임", await rp.is_visible("#mReadBar"))
        read_line = await flat(rp, "#mReadBar")
        check("상세 읽음 줄에 승우 시각", "승우" in read_line and "아직" not in read_line.split("윤선")[0], read_line)
        check("상세 읽음 줄에 윤선 아직", "윤선 아직" in read_line, read_line)
        check("읽음 줄 상태 one", await rp.evaluate("() => document.getElementById('mReadBar').dataset.state") == "one")
        await hide_toast(rp)
        await rp.screenshot(path=os.path.join(SHOTS, "14_read_detail_390.png"))
        stamp1 = await rp.evaluate("() => window.__lcs.state.meetings.find(x => x.id === 'm_rb_none').readBy.seungu")
        await rp.click("#meetClose")
        await rp.wait_for_timeout(340)
        check("카드가 ‘✓ 승우’ 로 바뀜", "✓ 승우" in await flat(rp, '.meet:has-text("아무도 안 읽은") .reads'),
              await flat(rp, '.meet:has-text("아무도 안 읽은") .reads'))

        # 다시 열어도 5분 안이면 같은 시각
        await rp.click('.meet:has-text("아무도 안 읽은")')
        await rp.wait_for_timeout(340)
        stamp2 = await rp.evaluate("() => window.__lcs.state.meetings.find(x => x.id === 'm_rb_none').readBy.seungu")
        check("5분 안에 다시 열면 읽은 시각 유지", stamp1 == stamp2, f"{stamp1} → {stamp2}")
        await rp.click("#meetClose")
        await rp.wait_for_timeout(320)

        # 새 회의록은 쓴 사람이 읽음 처리
        await rp.click("#fabNew")
        await rp.wait_for_timeout(340)
        await rp.fill("#mTitle", "읽음 표시 새 회의록")
        await rp.wait_for_timeout(480)
        check("새 회의록은 쓴 사람(승우)이 읽음 처리",
              await rp.evaluate("() => { const m = window.__lcs.state.meetings.find(c => c.title === '읽음 표시 새 회의록'); return !!m && Number(m.readBy.seungu) > 0; }"))
        check("새 회의록 읽음 줄 one", await rp.evaluate("() => document.getElementById('mReadBar').dataset.state") == "one")
        await rp.click('#mAuthorChips [data-author="yunseon"]')
        await rp.wait_for_timeout(340)
        check("기록한 사람을 윤선으로 바꿔도 윤선 읽음을 지어내지 않음",
              await rp.evaluate("() => { const m = window.__lcs.state.meetings.find(c => c.title === '읽음 표시 새 회의록'); return m.author === 'yunseon' && !m.readBy.yunseon && !m.readBy.both; }"))
        await rp.click("#meetClose")
        await rp.wait_for_timeout(340)
        check("새 카드 칩 ‘✓ 승우’", "✓ 승우" in await flat(rp, '.meet:has-text("읽음 표시 새 회의록") .reads'),
              await flat(rp, '.meet:has-text("읽음 표시 새 회의록") .reads'))

        # 나 바꾸기 — 홈 칩 → 고르기 시트
        await hide_toast(rp)
        await rp.click("#meMini")
        await rp.wait_for_timeout(340)
        check("나 고르기 시트 열림", await rp.is_visible("#meSheet"))
        check("고르기 시트에 두 사람", await rp.evaluate("() => document.querySelectorAll('#mePick .me-option').length") == 2)
        await rp.screenshot(path=os.path.join(SHOTS, "15_read_me_sheet_390.png"))
        await rp.click('#mePick [data-me="yunseon"]')
        await rp.wait_for_timeout(340)
        check("나를 윤선으로 바꿈", await rp.evaluate("() => window.__lcs.me") == "yunseon")
        check("바뀐 이름 저장", await rp.evaluate("() => localStorage.getItem('lcs-minutes.me.v1')") == "yunseon")
        check("칩 ‘나: 윤선’", "나: 윤선" in await flat(rp, "#meMini"), await flat(rp, "#meMini"))
        await rp.click('.meet:has-text("승우만 읽은")')
        await rp.wait_for_timeout(420)
        check("윤선으로 열면 윤선 읽음 기록",
              await rp.evaluate("() => { const m = window.__lcs.state.meetings.find(x => x.id === 'm_rb_one'); return Number(m.readBy.yunseon) > 0; }"))
        check("둘 다 읽으면 상세 줄 both", await rp.evaluate("() => document.getElementById('mReadBar').dataset.state") == "both")
        await rp.click("#meetClose")
        await rp.wait_for_timeout(340)
        check("카드 칩 ‘✓ 승우·윤선’ 으로 바뀜", "✓ 승우·윤선" in await flat(rp, '.meet:has-text("승우만 읽은") .reads'),
              await flat(rp, '.meet:has-text("승우만 읽은") .reads'))

        # 새로 열어도 유지
        await rp.reload(wait_until="load")
        await rp.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=20000)
        await rp.wait_for_timeout(400)
        check("새로 열어도 ‘나: 윤선’ 유지", "나: 윤선" in await flat(rp, "#meMini"), await flat(rp, "#meMini"))
        check("새로 열어도 읽음 표시 유지", "✓ 승우·윤선" in await flat(rp, '#listWrap'))
        check("새로 열어도 고르기 배너 숨김", not await rp.is_visible("#meBanner"))

        # 320 폭에서도 한 줄
        r320, rp320 = await new_page(browser, 320, 720, seed=rb_seed, label="reads320")
        await goto(rp320, port)
        await rp320.wait_for_timeout(400)
        check("320 가로 넘침 0(읽음 표시)", await overflow(rp320) == 0, str(await overflow(rp320)))
        geo320 = await rp320.evaluate("""() => {
          const card = document.querySelector('.meet');
          const top = card.querySelector('.meet-top').getBoundingClientRect();
          const reads = card.querySelector('.reads').getBoundingClientRect();
          const date = card.querySelector('.meet-date').getBoundingClientRect();
          return { oneRow: top.height < 30, beforeDate: reads.right <= date.left + 1 };
        }""")
        check("320 카드 상단 한 줄 유지", geo320["oneRow"] and geo320["beforeDate"], str(geo320))
        check("320 고르기 배너도 넘침 0", await rp320.is_visible("#meBanner"))
        await r320.close()
        await rctx.close()

        # ═════════ 7. PC 1280 ═════════
        print("\n[7] PC 1280")
        pc_ctx, pc = await new_page(browser, 1280, 900, seed=seed, label="desktop")
        await goto(pc, port)
        await pc.wait_for_timeout(400)
        check("PC 1280 카드 3편", await card_count(pc) == 3)
        check("1280 가로 넘침 0", await overflow(pc) == 0, str(await overflow(pc)))
        check("1280 컨텐츠 폭 제한", await pc.evaluate("() => document.querySelector('.app').getBoundingClientRect().width") <= 820)
        await pc.screenshot(path=os.path.join(SHOTS, "04_home_1280.png"))
        await pc.click('.meet:has-text("만지는 사랑")')
        await pc.wait_for_timeout(320)
        await pc.screenshot(path=os.path.join(SHOTS, "05_meeting_1280.png"))
        check("PC 상세 시트 중앙 정렬", await pc.evaluate("() => { const r = document.querySelector('#meetSheet .sheet').getBoundingClientRect(); return Math.abs((r.left + r.right) / 2 - window.innerWidth / 2) < 6; }"))
        await pc.click("#meetClose")

        # 320px (아이폰 SE)
        sm_ctx, sm = await new_page(browser, 320, 720, seed=seed, label="small")
        await goto(sm, port)
        await sm.wait_for_timeout(350)
        check("320 카드 3편", await card_count(sm) == 3)
        check("320 가로 넘침 0", await overflow(sm) == 0, str(await overflow(sm)))
        await sm.click('.meet:has-text("샤워가운")')
        await sm.wait_for_timeout(320)
        check("320 상세 가로 넘침 0", await overflow(sm) == 0, str(await overflow(sm)))
        await sm.click("#meetClose")

        # ═════════ 8. 함께 공유 (실제 Firebase) ═════════
        print("\n[8] 함께 공유 · 실제 Firebase")
        room = "TEST" + "".join(random.choice(string.ascii_uppercase + "23456789") for _ in range(5))
        room_url = f"{FB}/lcs_minutes_rooms/{room}"
        s1, pa = await new_page(browser, 390, 844, label="shareA",
                                init_script="localStorage.setItem('lcs-minutes.me.v1','seungu');")
        await goto(pa, port, f"?room={room}")
        try:
            await pa.wait_for_function("() => ['live','polling'].includes(window.__lcs.net.mode)", timeout=25000)
        except Exception as exc:
            warn("실시간 연결", str(exc))
        mode_a = await pa.evaluate("() => window.__lcs.net.mode")
        check("A 방 연결(live/polling)", mode_a in ("live", "polling"), mode_a)
        check("연결되면 공유 배너 숨김", not await pa.is_visible("#shareBanner"))
        pill_a = await pa.inner_text("#sharePill")
        check("A 상태 배지 함께 쓰는 중", "함께" in pill_a, pill_a)
        await pa.click("#sharePill")
        await pa.wait_for_timeout(300)
        check("A 방 코드 표시", await pa.inner_text("#roomCode") == room, await pa.inner_text("#roomCode"))
        await pa.click("#shareClose")
        await pa.wait_for_timeout(250)

        await pa.click("#fabNew")
        await pa.wait_for_timeout(320)
        await pa.fill("#mTitle", f"공유 테스트 회의 {room}")
        await pa.click('#mCatChips [data-mcat="ops"]')
        await pa.fill("#mDecisions", "두 기기 동기화 확인")
        await pa.click("#addTask")
        await pa.fill(".task:last-child .task-text", "두 번째 기기에서 확인하기")
        await pa.wait_for_timeout(2200)

        remote = http_json("GET", f"{room_url}.json")
        recs = (remote or {}).get("records") or {}
        found = [r for r in recs.values() if isinstance(r, dict) and str(r.get("title", "")).startswith(f"공유 테스트 회의 {room}")]
        rec_id = next((k for k, v in recs.items()
                       if isinstance(v, dict) and str(v.get("title", "")).startswith(f"공유 테스트 회의 {room}")), None)
        check("서버에 회의록 저장", len(found) == 1, f"records={len(recs)}")
        srv_rb = http_json("GET", f"{room_url}/records/{rec_id}/readBy.json") if rec_id else None
        check("서버 readBy — 만든 사람(승우)이 읽음",
              isinstance(srv_rb, dict) and isinstance(srv_rb.get("seungu"), (int, float)) and srv_rb.get("seungu") > 0,
              str(srv_rb))
        if found:
            check("서버 할 일 저장(kind)", (found[0].get("tasks") or [{}])[0].get("text") == "두 번째 기기에서 확인하기")

        s2, pb = await new_page(browser, 390, 844, label="shareB",
                                init_script="localStorage.setItem('lcs-minutes.me.v1','yunseon');")
        await goto(pb, port, f"?room={room}")
        try:
            await pb.wait_for_function(f"() => document.querySelector('#listWrap').innerText.includes('공유 테스트 회의 {room}')", timeout=25000)
            got = True
        except Exception:
            got = False
        check("B 기기가 A 회의록 수신", got, await pb.inner_text("#listWrap"))
        check("B 기기 제목 표시", f"공유 테스트 회의 {room}" in await pb.inner_text("#listWrap"))

        # ── 읽음 표시(readBy) — 승우가 만든 회의록이 윤선 폰에 ‘✓ 승우’ 로 ──
        b_chip = await flat(pb, f'.meet:has-text("공유 테스트 회의 {room}") .reads')
        check("B 카드에 ‘✓ 승우’ (윤선은 아직)", b_chip == "✓ 승우", b_chip)
        await pb.click(f'.meet:has-text("공유 테스트 회의 {room}")')
        await pb.wait_for_timeout(900)
        check("B 가 열면 상세 읽음 줄 both",
              await pb.evaluate("() => document.getElementById('mReadBar').dataset.state") == "both")
        await hide_toast(pb)
        await pb.screenshot(path=os.path.join(SHOTS, "16_read_detail_two_390.png"))
        srv_rb2 = http_json("GET", f"{room_url}/records/{rec_id}/readBy.json") if rec_id else None
        check("서버 readBy — 윤선이 연 뒤 두 사람",
              isinstance(srv_rb2, dict) and isinstance(srv_rb2.get("seungu"), (int, float))
              and isinstance(srv_rb2.get("yunseon"), (int, float)), str(srv_rb2))
        try:
            await pa.wait_for_function(
                f"() => Array.from(document.querySelectorAll('.meet')).some((c) => c.innerText.includes('공유 테스트 회의 {room}') && (c.querySelector('.reads') || {{}}).textContent === '✓ 승우·윤선')",
                timeout=25000)
            check("A 카드가 ‘✓ 승우·윤선’ 으로 바뀜", True)
        except Exception:
            check("A 카드가 ‘✓ 승우·윤선’ 으로 바뀜", False, "25초 안에 반영 안 됨")
        await pb.click("#meetClose")
        await pb.wait_for_timeout(400)

        # B 에서 할 일 추가 → A 에 반영
        await pb.click('.meet:has-text("공유 테스트")')
        await pb.wait_for_timeout(400)
        await pb.click("#addTask")
        await pb.wait_for_timeout(150)
        await pb.fill(".task:last-child .task-text", "윤선이 추가한 할 일")
        await pb.wait_for_timeout(2500)
        remote = http_json("GET", f"{room_url}.json")
        recs = (remote or {}).get("records") or {}
        texts = []
        for r in recs.values():
            if isinstance(r, dict):
                texts += [t.get("text") for t in (r.get("tasks") or [])]
        check("B 기기 할 일도 서버에 저장", "윤선이 추가한 할 일" in texts, str(texts))

        try:
            await pa.wait_for_function("() => document.body.innerText.includes('윤선이 추가한 할 일')", timeout=20000)
            check("A 기기에 B 의 할 일 반영", True)
        except Exception:
            check("A 기기에 B 의 할 일 반영", False, "20초 안에 반영 안 됨")

        # 읽음 표시는 내용 저장에 지워지지 않아야 해요 — 윤선 저장 뒤
        srv_rb3 = http_json("GET", f"{room_url}/records/{rec_id}/readBy.json") if rec_id else None
        check("B 가 저장해도 서버 readBy 유지",
              isinstance(srv_rb3, dict) and isinstance(srv_rb3.get("seungu"), (int, float))
              and isinstance(srv_rb3.get("yunseon"), (int, float)), str(srv_rb3))
        await pb.click("#meetClose")
        await pb.wait_for_timeout(350)

        # 승우(A)가 저장해도 그대로
        await hide_toast(pa)
        if await pa.is_visible("#meetSheet"):
            await pa.click("#meetClose")
            await pa.wait_for_timeout(320)
        await pa.click(f'.meet:has-text("공유 테스트 회의 {room}")')
        await pa.wait_for_timeout(420)
        await pa.click("#addTask")
        await pa.wait_for_timeout(150)
        await pa.fill(".task:last-child .task-text", "읽음 표시 유지 확인")
        await pa.wait_for_timeout(2600)
        srv_rb4 = http_json("GET", f"{room_url}/records/{rec_id}/readBy.json") if rec_id else None
        check("A 가 저장해도 서버 readBy 유지",
              isinstance(srv_rb4, dict) and isinstance(srv_rb4.get("seungu"), (int, float))
              and isinstance(srv_rb4.get("yunseon"), (int, float)), str(srv_rb4))
        await pa.click("#meetClose")
        await pa.wait_for_timeout(350)

        await hide_toast(pa)
        if await pa.is_visible("#meetSheet"):
            await pa.click("#meetClose")
            await pa.wait_for_timeout(300)
        await pa.click("#sharePill")
        await pa.wait_for_timeout(320)
        await pa.screenshot(path=os.path.join(SHOTS, "06_share_two_devices.png"))
        await pa.click("#shareClose")
        await pa.wait_for_timeout(200)

        # 정리 — 페이지가 살아 있으면 마지막 동기화가 방을 다시 만들 수 있어서 브라우저를 닫은 뒤에 지운다.

        # ═════════ 9. 오프라인 · 서비스워커 ═════════
        print("\n[9] 오프라인 · PWA")
        await pa.wait_for_timeout(1200)
        sw = await pa.evaluate("() => navigator.serviceWorker.getRegistrations().then(r => r.length)")
        check("서비스워커 등록", sw >= 1, str(sw))
        man = await pa.evaluate("""async () => {
          const l = document.querySelector('link[rel=manifest]');
          const res = await fetch(l.href); const j = await res.json();
          return { name: j.name, icons: j.icons.length, display: j.display };
        }""")
        check("manifest 이름", man["name"] == "LCS LAB 회의록", str(man))
        check("manifest 아이콘 3종", man["icons"] == 3, str(man))
        await pa.reload(wait_until="load")
        await pa.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=20000)
        await pa.context.set_offline(True)
        try:
            await pa.reload(wait_until="load", timeout=20000)
            await pa.wait_for_timeout(700)
            offline_ok = await pa.evaluate("() => !!document.querySelector('.brand')")
        except Exception as exc:
            offline_ok = False
            warn("오프라인 재로드", str(exc))
        await pa.context.set_offline(False)
        check("오프라인에서도 앱이 열림", offline_ok)

        # ═════════ 10. 콘솔 오류 ═════════
        print("\n[10] 콘솔")
        for label, msg in ERRORS:
            print(f"    [{label}] {msg}")
        check("콘솔 오류 0", len(ERRORS) == 0, f"{len(ERRORS)}건")

        await browser.close()

    for url, label in ((f"{room_url}.json", "테스트 방 정리"), (f"{room2_url}.json", "메모장 테스트 방 마무리 정리")):
        try:
            http_json("DELETE", url)
            check(label, True)
        except Exception as exc:
            warn(label, str(exc))
    srv.shutdown()

    print("\n" + "=" * 60)
    print(f"통과 {len(PASS)} · 실패 {len(FAIL)} · 경고 {len(WARN)}")
    for f in FAIL:
        print("  ✗", f)
    for w in WARN:
        print("  !", w)
    print("스크린샷:", SHOTS)
    return 0 if not FAIL else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(run()))
