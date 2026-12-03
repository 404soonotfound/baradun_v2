import type { Page } from "@playwright/test";

import { expect, expectNoA11yViolations, test } from "./fixtures";

// 스크롤 제목 바(컴포넌트 명세 '틀' ScrollTitleBar, 결정 기록 D14-43 · #321)
// 모바일 탭 화면에서 큰 제목이 위 끝에 걸리기 시작하면 52px 바가 위에 붙음. PC는 상단 내비가 있어 쓰지 않음
// 숨김 동안은 opacity 0이라 toBeVisible 대신 data-visible·inert·화면 안 여부로 확인함

const SEARCH_NAME = "해변·지역 검색";
const TAB_SCREENS = [
  { path: "/", name: "홈", region: true },
  { path: "/explore/", name: "탐색", region: true },
  { path: "/favorites/", name: "즐겨찾기", region: false },
  { path: "/settings/", name: "설정", region: false },
] as const;

async function scrollTo(page: Page, top: number) {
  await page.evaluate((y) => window.scrollTo({ top: y }), top);
}

test.describe("스크롤 제목 바(모바일 탭 화면)", () => {
  test.use({ exploreView: "list" });
  test.skip(({ isMobile }) => !isMobile, "모바일 전용 부품");

  for (const screen of TAB_SCREENS) {
    test(`${screen.name}: 제목이 위로 나가면 나타나고 돌아오면 숨는다`, async ({
      page,
    }) => {
      await page.goto(screen.path);
      const bar = page.locator("[data-scroll-title-bar]");
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();

      // 맨 위: 숨김(누르기·포커스 막힘)
      await expect(bar).not.toHaveAttribute("data-visible");
      await expect(bar).toHaveAttribute("inert");
      await expect(bar).not.toBeInViewport();

      // 제목이 위 끝에 걸리도록 스크롤 → 나타남
      await scrollTo(page, 400);
      await expect(bar).toHaveAttribute("data-visible", "");
      await expect(bar).not.toHaveAttribute("inert");
      await expect(bar).toBeInViewport();
      await expect(bar.getByRole("link", { name: SEARCH_NAME })).toBeVisible();
      if (screen.region) {
        await expect(
          bar.getByRole("button", { name: /지역 고르기/ }),
        ).toBeVisible();
      } else {
        await expect(bar.getByText(screen.name, { exact: true })).toBeVisible();
      }

      // 맨 위로 돌아오면 다시 숨김
      await scrollTo(page, 0);
      await expect(bar).not.toHaveAttribute("data-visible");
      await expect(bar).toHaveAttribute("inert");
    });
  }

  test("탐색: 보이는 바에 접근성 위반이 없고 지역 칩이 지역 시트를 연다", async ({
    page,
  }) => {
    await page.goto("/explore/");
    await scrollTo(page, 400);
    const bar = page.locator("[data-scroll-title-bar]");
    await expect(bar).toHaveAttribute("data-visible", "");
    // 나타나는 움직임(200ms) 중에는 반투명이라 글자 대비가 낮게 잡힘 → 다 나타난 뒤 검사
    await expect(bar).toHaveCSS("opacity", "1");
    await expectNoA11yViolations(page);

    // 화면 이름은 큰 제목과 같은 글이라 화면 읽기에서 숨김(제목을 두 번 읽지 않음)
    await expect(bar.getByText("탐색", { exact: true })).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    await bar.getByRole("button", { name: /지역 고르기/ }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("탐색: 바는 Tab 순서에서 건너뛰기 링크 바로 뒤(화면 맨 위와 같은 순서)", async ({
    page,
  }) => {
    await page.goto("/explore/");
    await scrollTo(page, 400);
    const bar = page.locator("[data-scroll-title-bar]");
    await expect(bar).toHaveCSS("opacity", "1");

    await page.keyboard.press("Tab");
    await expect(
      page.getByRole("link", { name: "본문으로 건너뛰기" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      bar.getByRole("button", { name: /지역 고르기/ }),
    ).toBeFocused();
  });

  test("탐색: 바에서 연 시트를 닫으면 바가 보이면 칩으로, 숨었으면 큰 제목으로 포커스가 돌아온다", async ({
    page,
  }) => {
    await page.goto("/explore/");
    await scrollTo(page, 400);
    const bar = page.locator("[data-scroll-title-bar]");
    const chip = bar.getByRole("button", { name: /지역 고르기/ });
    const dialog = page.getByRole("dialog", { name: "지역 고르기" });
    await expect(bar).toHaveCSS("opacity", "1");

    // 바가 그대로 보이면: 브라우저가 연 칩으로 되돌림
    await chip.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(chip).toBeFocused();

    // 시트가 열린 사이 맨 위로 올라가 바가 숨으면(지역을 바꿔 목록이 짧아질 때와 같음):
    // inert인 칩으로는 되돌릴 수 없어 큰 제목으로 옮김(포커스가 body로 빠지지 않음)
    await chip.click();
    await expect(dialog).toBeVisible();
    await scrollTo(page, 0);
    await expect(bar).toHaveAttribute("inert");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", { level: 1, name: "탐색" }),
    ).toBeFocused();
  });

  test("설정: 바의 검색을 누르면 검색 화면으로 간다", async ({ page }) => {
    await page.goto("/settings/");
    await scrollTo(page, 400);
    const bar = page.locator("[data-scroll-title-bar]");
    await expect(bar).toHaveAttribute("data-visible", "");

    await bar.getByRole("link", { name: SEARCH_NAME }).click();
    await expect(page).toHaveURL(/\/search\/$/);
  });
});

test.describe("스크롤 제목 바(PC)", () => {
  test.use({ exploreView: "list" });
  test.skip(({ isMobile }) => isMobile, "PC 전용 확인");

  test("PC에서는 스크롤해도 보이지 않는다(상단 내비 사용)", async ({
    page,
  }) => {
    await page.goto("/explore/");
    await scrollTo(page, 400);
    await expect(page.locator("[data-scroll-title-bar]")).toBeHidden();
  });
});
