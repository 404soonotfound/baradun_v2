import { expect, expectNoA11yViolations, test } from "./fixtures";

// 지정 해수욕장이 아닌 해변(장소 종류 undesignated_beach, #252 · BRD-73)
// 2026 해수부 지정 목록 밖 해변은 이름에 '해수욕장'을 붙이지 않고('○○해변'), 상세와 목록에 '지정 해수욕장 아님'을 안내함
// 분류·배지는 지정 해수욕장과 같은 규칙(안내만 더함). 시험 기기의 기본 지역은 강원 강릉시라 강릉 염전해변으로 봄

const NOTICE = "지정 해수욕장이 아니에요 · 안전요원이 없을 수 있어요";
const SHORT = "지정 해수욕장 아님";

test.describe("지정 해수욕장이 아닌 해변", () => {
  test.use({ exploreView: "list" });

  test("상세: 이름은 '○○해변'이고 판단 카드 위에 안내가 있다 · 지정 해수욕장에는 없다", async ({
    page,
  }) => {
    await page.goto("/spots/yeomjeon/");
    await expect(
      page.getByRole("heading", { level: 1, name: "염전해변" }),
    ).toBeVisible();
    const note = page.getByRole("note").filter({ hasText: NOTICE });
    await expect(note).toBeVisible();
    await expectNoA11yViolations(page);

    await page.goto("/spots/gyeongpo/");
    await expect(
      page.getByRole("heading", { level: 1, name: "경포해수욕장" }),
    ).toBeVisible();
    await expect(page.getByText(NOTICE)).toHaveCount(0);
  });

  test("탐색 목록: 지역 줄에 '지정 해수욕장 아님'이 붙고 지정 해수욕장 줄에는 없다", async ({
    page,
  }) => {
    await page.goto("/explore/");
    const yeomjeon = page.getByRole("link", { name: /염전해변/ });
    await expect(yeomjeon).toContainText(`강원 강릉시 · ${SHORT}`);
    await expect(
      page.getByRole("link", { name: /경포해수욕장/ }),
    ).not.toContainText(SHORT);
  });

  test("검색: 예전 이름 '염전해수욕장'으로 찾으면 염전해변이 나오고 안내가 붙는다", async ({
    page,
  }) => {
    await page.goto(`/search/?q=${encodeURIComponent("염전해수욕장")}`);
    const row = page.getByRole("link", { name: /염전해변/ });
    await expect(row).toBeVisible();
    await expect(row).toContainText(SHORT);
  });

  test("홈 최근 본 해변: 상세를 본 뒤(본 시각 기록됨) 돌아와도 안내가 붙는다", async ({
    page,
  }) => {
    await page.goto("/spots/yeomjeon/");
    await expect(
      page.getByRole("heading", { level: 1, name: "염전해변" }),
    ).toBeVisible();
    // 제목은 정적 HTML이라 먼저 보임. 방문 기록은 하이드레이션 뒤 effect가 저장하므로 저장을 기다린 뒤 이동함
    await expect
      .poll(() =>
        page.evaluate(() => localStorage.getItem("baradun:recent-visits")),
      )
      .toContain("b0091");
    await page.goto("/");
    const card = page
      .getByRole("region", { name: "최근 본 해변" })
      .getByRole("link", { name: /염전해변/ })
      .first();
    await expect(card).toContainText(/봤어요/);
    await expect(card).toContainText(SHORT);
  });

  test("영어 상세: 같은 안내를 영어로 보여 준다", async ({ page }) => {
    await page.goto("/en/spots/yeomjeon/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Yeomjeon Beach" }),
    ).toBeVisible();
    await expect(
      page.getByRole("note").filter({
        hasText:
          "Not a designated swimming beach · Lifeguards may not be on duty",
      }),
    ).toBeVisible();
  });
});
