import { describe, expect, it } from "vitest";

import { isTitleOutOfView } from "./scroll-title-bar";

// 큰 제목(높이 33px) 위치만 담은 IntersectionObserver 기록
function entryAt(top: number, viewportHeight = 844): IntersectionObserverEntry {
  const height = 33;
  const bottom = top + height;
  const visible = Math.max(
    0,
    Math.min(bottom, viewportHeight) - Math.max(top, 0),
  );
  return {
    isIntersecting: visible > 0,
    intersectionRatio: visible / height,
    boundingClientRect: { top, bottom, height } as DOMRectReadOnly,
  } as IntersectionObserverEntry;
}

describe("isTitleOutOfView (컴포넌트 명세 ScrollTitleBar: 큰 제목이 화면 밖으로 나가면 나타남)", () => {
  it("제목이 다 보이면 바를 숨김", () => {
    expect(isTitleOutOfView(entryAt(80))).toBe(false);
  });

  it("제목이 화면 위로 다 나가면 바를 보임", () => {
    expect(isTitleOutOfView(entryAt(-120))).toBe(true);
  });

  it("제목이 화면 아래에 있어 아직 안 보이면 숨김(위로 나간 것과 구분)", () => {
    expect(isTitleOutOfView(entryAt(900))).toBe(false);
  });

  // 2026-12-03 사용자 결정: 위 끝에 걸리기 시작하면 바가 넘겨받음
  it("제목이 화면 위 끝에 반쯤 걸치면 바를 보임", () => {
    expect(isTitleOutOfView(entryAt(-10))).toBe(true);
  });

  it("제목이 화면 아래 끝에 반쯤 걸치면 숨김", () => {
    expect(isTitleOutOfView(entryAt(830))).toBe(false);
  });
});
