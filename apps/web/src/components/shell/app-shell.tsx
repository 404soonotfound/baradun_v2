import { getTranslations } from "next-intl/server";
import { LOCALES, type Locale } from "@/lib/i18n";
import {
  LanguageNotice,
  type LanguageNoticeText,
} from "@/components/language-notice";
import { Onboarding } from "@/components/onboarding/onboarding";
import { SCROLL_TITLE_BAR_ROOT_ID } from "@/components/shell/scroll-title-bar-root";
import { SiteFooter } from "@/components/shell/site-footer";
import { TabBar } from "@/components/shell/tab-bar";
import { TopNav } from "@/components/shell/top-nav";
import { SystemScreen } from "@/components/system/system-screen";
import { listBeachSummaries } from "@/lib/beaches";
import { regionGroups } from "@/lib/region-list";

// - 모바일: 위 여백 20px(홈 화면 추가 모드는 노치만큼 더). 하단 탭에 가려지지 않게 비우는 자리는 맨 아래 푸터가 가짐
// - PC(lg 이상): 상단 내비 + 가운데 정렬(최대 1280)
// - 키보드 사용자를 위해 "본문으로 건너뛰기" 링크를 맨 앞에 배치
// - 본문(main)은 홈 바다 배경(HomeSky)의 기준 자리. 언어 안내가 위에 있어도 배경이 본문 맨 위부터 깔림
// - 첫 실행 안내(BRD-25)는 주소 없이 어느 화면이든 덮어서 여기 둠. 지역 묶음은 빌드 때 만들어 넘김
// - 점검·강제 업데이트(BRD-38)도 어느 화면이든 덮음. 첫 실행 안내 뒤에 두어 둘 다면 showModal이 나중에 불려 위에 보임
// - 첫 방문 언어 안내(BRD-48)는 본문 맨 위. 기기 언어로 써야 해서 다른 언어 문구를 빌드 때 꺼내 넘김
export async function AppShell({
  locale,
  children,
}: {
  locale: Locale;
  children: React.ReactNode;
}) {
  const t = await getTranslations({ locale, namespace: "nav" });
  // 노출 중인 해변 목록(빌드 때). 첫 실행 안내의 지역 묶음과 상단 내비 관측 지연 수에 씀
  const beaches = listBeachSummaries(locale);
  const noticeTexts: Partial<Record<Locale, LanguageNoticeText>> = {};
  for (const other of LOCALES) {
    if (other === locale) continue;
    const n = await getTranslations({
      locale: other,
      namespace: "languageNotice",
    });
    noticeTexts[other] = {
      label: n("label"),
      offer: n("offer"),
      switch: n("switch"),
      stay: n("stay"),
    };
  }

  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-button focus:bg-bg-surface focus:px-4 focus:py-3 focus:shadow-raised"
      >
        {t("skipToContent")}
      </a>
      {/* 모바일 탭 화면의 스크롤 제목 바 자리(#321). 화면 맨 위에 붙으므로 Tab 순서도 건너뛰기 링크 바로 뒤.
          당겨서 새로고침(transform)이 걸리는 본문 밖이라 fixed가 화면 기준으로 잡힘 */}
      <div id={SCROLL_TITLE_BAR_ROOT_ID} />
      <TopNav beachIds={beaches.map((beach) => beach.id)} />

      {/* 모바일은 본문을 화면 높이 이상으로 잡아 바닥글이 첫 화면에 들어오지 않게 함(GH-218 CLS)
          짧은 대기 화면(Suspense)이나 빈 상태 뒤에 내용이 그려져도 바닥글이 첫 화면에서 밀리지 않음 */}
      <main
        id="main"
        className="relative mx-auto w-full max-w-[1280px] px-gutter pt-5 pb-8 max-lg:min-h-svh standalone:pt-[calc(20px+env(safe-area-inset-top))] lg:px-10 lg:pt-8 lg:pb-16"
      >
        {/* 언어 안내 자리. 그리기 전 힌트가 안내할 언어를 알면 globals.css가 안내가 그려지기 전까지 높이를 잡음 */}
        <div data-language-slot="">
          <LanguageNotice locale={locale} texts={noticeTexts} />
        </div>
        {children}
      </main>
      <SiteFooter locale={locale} />
      <TabBar />
      <Onboarding locale={locale} groups={regionGroups(beaches)} />
      <SystemScreen />
    </>
  );
}
