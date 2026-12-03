"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { LogoMark } from "@/components/logo-mark";
import { SCROLL_TITLE_BAR_ROOT_ID } from "@/components/shell/scroll-title-bar-root";
import { cn } from "@/lib/cn";
import { localizedPath, type Locale } from "@/lib/i18n";

// 스크롤 제목 바 (컴포넌트 명세 '틀' ScrollTitleBar, 결정 기록 D14-43 · #321) — 모바일 탭 화면만
// - 큰 제목이 화면 밖으로 나가면 위에 붙는 52px 바. 화면 이름(16px 굵게) + 현재 필터 칩 + 검색
// - 홈은 화면 이름 대신 로고 + 지역 버튼 + 검색(홈 상단 줄과 같은 구성, 2026-12-03 사용자 결정)
// - 흰 96% + 아래 선 + 약한 그림자. 위 여백 없이 붙고 standalone에서는 안전 영역만큼만 띄움(디자인 시스템 '화면 틀 · 안전 영역' 예외)
// - 당겨서 새로고침이 본문을 transform으로 내려 fixed 기준이 바뀌므로 본문 밖 앱 셸 자리(건너뛰기 링크 바로 뒤)에 포털로 둠.
//   화면 맨 위에 보이는 바가 Tab 순서에서도 본문보다 앞에 옴
// - 숨김 동안은 inert·visibility로 포커스·누르기·화면 읽기를 막음. 화면 이름은 큰 제목(h1)과 같은 글이라 화면 읽기에서 숨김
// - 움직임은 200ms 편안한 감속. 동작 줄이기·'화면 움직임' 끔은 globals.css 공통 규칙이 바로 바뀌게 함
export function ScrollTitleBar({
  targetRef,
  locale,
  title,
  logo = false,
  children,
}: {
  // 지켜볼 큰 제목(h1). 이 요소가 화면 밖으로 나가면 바가 나타남
  targetRef: RefObject<HTMLElement | null>;
  locale: Locale;
  // 화면 이름. 홈은 없음(로고)
  title?: string;
  logo?: boolean;
  // 현재 필터 칩(탐색 지역 칩·홈 지역 버튼)
  children?: ReactNode;
}) {
  const t = useTranslations("home.top");
  const barRef = useRef<HTMLDivElement>(null);
  const visible = useTitleOutOfView(targetRef, barRef);
  const { onBarBlur } = useSheetFocusReturn(targetRef, barRef);
  // 포털 대상(앱 셸의 자리, 없으면 body)은 브라우저에서만 있음. 정적 HTML에는 바를 넣지 않음
  const root = useSyncExternalStore(noSubscribe, readRoot, () => null);

  if (!root) {
    return null;
  }

  return createPortal(
    <div
      ref={barRef}
      data-scroll-title-bar=""
      data-visible={visible ? "" : undefined}
      inert={!visible}
      onBlur={onBarBlur}
      className={cn(
        "fixed inset-x-0 top-0 z-40 border-b border-border-default bg-bg-surface/96 shadow-card transition-[translate,opacity,visibility] duration-200 ease-standard standalone:pt-[env(safe-area-inset-top)] lg:hidden",
        // 숨김: visibility까지 꺼서 접근성 트리에서도 뺌(inert만으로는 opacity 0인 버튼이 남는 도구가 있음).
        // visibility도 transition에 넣어 사라지는 움직임이 끝난 뒤에 꺼짐.
        // 사라지는 200ms 동안 맨 위로 돌아온 포커스·누르기를 가로채지 않게 pointer-events는 바로 끔
        !visible && "pointer-events-none invisible -translate-y-full opacity-0",
      )}
    >
      <div className="mx-auto flex h-titlebar max-w-[640px] items-center gap-2 pr-3 pl-gutter">
        {logo && <LogoMark />}
        {title && (
          <p
            aria-hidden="true"
            className="min-w-0 flex-1 truncate text-title-card text-text-default"
          >
            {title}
          </p>
        )}
        <div className={cn("flex min-w-0 items-center", !title && "flex-1")}>
          {children}
        </div>
        <Link
          href={localizedPath(locale, "/search/")}
          aria-label={t("search")}
          className="flex size-touch shrink-0 items-center justify-center rounded-full text-text-default"
        >
          <Search aria-hidden="true" size={19} />
        </Link>
      </div>
    </div>,
    root,
  );
}

function noSubscribe() {
  return () => {};
}

function readRoot(): HTMLElement {
  return document.getElementById(SCROLL_TITLE_BAR_ROOT_ID) ?? document.body;
}

// 큰 제목이 화면에 걸친 정도가 바뀔 때마다(0%·100% 경계) 아래 판정을 다시 함
const TITLE_THRESHOLDS = [0, 1];

function useTitleOutOfView(
  targetRef: RefObject<HTMLElement | null>,
  barRef: RefObject<HTMLElement | null>,
) {
  const [out, setOut] = useState(false);

  useEffect(() => {
    const target = targetRef.current;
    if (!target) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        // 한 요소만 지켜보므로 마지막 기록이 지금 상태
        const entry = entries.at(-1);
        if (!entry) {
          return;
        }

        const next = isTitleOutOfView(entry);
        // 바에 포커스가 있는 채로 숨으면 inert로 포커스를 잃으므로 먼저 큰 제목으로 옮김(WCAG 2.4.3)
        if (!next && barRef.current?.contains(document.activeElement)) {
          target.focus({ preventScroll: true });
        }
        setOut(next);
      },
      { threshold: TITLE_THRESHOLDS },
    );

    observer.observe(target);

    return () => observer.disconnect();
  }, [targetRef, barRef]);

  return out;
}

// 바의 칩으로 연 시트(dialog)가 닫힐 때 바가 이미 숨었으면 큰 제목으로 포커스를 옮김
// 지역을 바꿔 목록이 짧아지면 스크롤이 위로 당겨져 바가 숨고, 브라우저가 inert인 칩으로 포커스를 되돌리지 못해 body로 빠짐
function useSheetFocusReturn(
  targetRef: RefObject<HTMLElement | null>,
  barRef: RefObject<HTMLElement | null>,
) {
  // 바 안 요소에서 시트로 포커스가 넘어갔는지
  const openedSheetRef = useRef(false);

  useEffect(() => {
    // close는 버블링되지 않아 캡처로 받음. 브라우저의 포커스 되돌리기는 close 이벤트 전에 끝남
    const onClose = () => {
      if (openedSheetRef.current && barRef.current?.inert) {
        targetRef.current?.focus({ preventScroll: true });
      }
      openedSheetRef.current = false;
    };

    document.addEventListener("close", onClose, true);

    return () => document.removeEventListener("close", onClose, true);
  }, [targetRef, barRef]);

  const onBarBlur = (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    openedSheetRef.current =
      next instanceof Element && next.closest("dialog") !== null;
  };

  return { onBarBlur };
}

// 바를 보일지 판정. 입력은 큰 제목의 IntersectionObserver 기록
// entry.isIntersecting: 제목이 화면에 조금이라도 보이는지
// entry.intersectionRatio: 보이는 비율(0~1)
// entry.boundingClientRect.top·bottom: 화면 위 끝 기준 제목 위치(px, 위로 나가면 음수)
// 제목이 화면 위 끝에 걸리기 시작하면 바가 넘겨받음(2026-12-03 사용자 결정: 다 나갈 때까지 기다리지 않음)
// 화면 아래에 있어 아직 안 보이는 제목은 위로 나간 것이 아니라 숨김
export function isTitleOutOfView(entry: IntersectionObserverEntry): boolean {
  const scrolledPastTop = entry.boundingClientRect.top < 0;
  return scrolledPastTop && entry.intersectionRatio < 1;
}
