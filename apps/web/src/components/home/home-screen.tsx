"use client"; // 활동·위치·기기 저장·바다 정보를 쓰므로 브라우저 부품

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { ActivityTiles } from "@/components/activity-tiles";
import {
  type ActivityAlternative,
  ActivityEmpty,
} from "@/components/home/activity-empty";
import { FirstVisitCard } from "@/components/home/first-visit-card";
import { GuideLink } from "@/components/home/guide-link";
import { HeroWaves, HomeSky } from "@/components/home/home-sky";
import { HomeTopBar } from "@/components/home/home-top-bar";
import { LocationOffBanner } from "@/components/home/location-off-banner";
import { NationwideWarnings } from "@/components/home/nationwide-warnings";
import { NationalMapCard } from "@/components/home/national-map-card";
import { NearCard } from "@/components/home/near-card";
import { PageUnavailableNote } from "@/components/home/page-unavailable-note";
import { RecentBeaches, RecentEmpty } from "@/components/home/recent-beaches";
import { RegionButton } from "@/components/home/region-button";
import { ReasonChips } from "@/components/home/reason-chips";
import { HEAD_ACTION_CLASS } from "@/components/home/section-head";
import { RegionCountCard } from "@/components/home/region-count-card";
import { RegionSheet } from "@/components/region/region-sheet";
import { SampleNote } from "@/components/sample-note";
import { ScrollTitleBar } from "@/components/shell/scroll-title-bar";
import { SituationBanner } from "@/components/situation-banner";
import { KmaSourceNote } from "@/components/source-note";
import { PullToRefresh, RefreshButton } from "@/components/ui/pull-to-refresh";
import { Skeleton } from "@/components/ui/skeleton";
import { Toast } from "@/components/ui/toast";
import {
  type Activity,
  activityNameKey,
  setActivity,
  useActivity,
} from "@/lib/activity";
import {
  activityAlternatives,
  activityCount,
} from "@/lib/activity-alternatives";
import type { BeachSummary } from "@/lib/beach-summary";
import { useRecent } from "@/lib/favorites";
import { distanceKm, sortByDistance } from "@/lib/geo";
import { showsKmaSource } from "@/lib/kma-source";
import { localizedPath, type Locale } from "@/lib/i18n";
import {
  locationBlocked,
  requestLocation,
  useUserLocation,
  type LocationState,
} from "@/lib/location";
import { setRegion, useRegionChoice } from "@/lib/region";
import { useManualRefresh } from "@/lib/snapshot/use-manual-refresh";
import {
  homeScope,
  inRegion,
  NATIONWIDE,
  regionGroups,
  regionName,
  scopeBeaches,
} from "@/lib/region-list";
import {
  isDelayedView,
  pickSituation,
  noConfirmedVerdict,
  shownDataTime,
} from "@/lib/situation";
import { activeNotice } from "@/lib/snapshot/notice";
import type { SnapshotState } from "@/lib/snapshot/store";
import { useSnapshot } from "@/lib/snapshot/use-snapshot";
import { deriveBeachView } from "@/lib/snapshot/view";
import {
  clearCheckedAt,
  countByStatus,
  staleCheckedAt,
} from "@/lib/status-count";
import { useDesktop } from "@/lib/use-desktop";
import { useOnline } from "@/lib/use-online";
import { useSheet } from "@/lib/use-sheet";

// 홈 (BRD-26·27·28 · 노션 2장 HOME/D-HOME, Figma S_M01_01~06·S_D07_01)
// 페이지(서버)가 빌드 때 만든 해변 목록을 props로 받고, 나머지(활동·위치·지역·최근 본·바다 정보)는 브라우저에서 읽음
// 모바일 순서: 상단 줄 → 제목 → 상황 배너 → 활동 타일 → 최근 본/처음 → 가까운 바다(또는 강원·전국 바다 + 상태별 개수) → 해상 특보 → 안내
// PC(lg, 11/5 홈 v3 시안): 바다 띠(왼쪽 지역 · 한 줄 제목 · 요약 · 활동 타일 | 오른쪽 '지금 전국 바다' 지도 카드) → 가까운 바다 4장
//   → 해상 특보 · 최근 본 · 안내(상황 배너 + 안내) 3단. 같은 부품을 한 번만 그리고 배치만 다름(BRD-129)
// 지역(BRD-27 · 10/27 결정): 고른 지역이 있으면 위치와 관계없이 그 지역 해변(이름 순, 위치가 있으면 거리도)
// 전국(BRD-127 · 10/29 사용자 요청): 시트에서 고르면 위치와 관계없이 공개 해변 전체(지역과 같은 규칙)
// 지역을 안 골랐으면 위치 → 가까운 바다, 위치도 없으면 전국(기본값). 위치를 다시 묻지 않음(lib/region-list.ts homeScope)

// PC에서 보여줄 가까운 바다 카드 수(모바일은 1장)
const NEAR_COUNT = 4;
// '모두 보기'를 그 자리에서 펼칠 수 있는 최대 해변 수. 더 많으면(전국 등) 탐색으로 보냄
const EXPAND_MAX = 30;

// 위치가 있으면 km, 없으면 null
type ShownBeach = BeachSummary & { distanceKm: number | null };

// Vue: props: { locale, beaches, sampleSnapshot }
export function HomeScreen({
  locale,
  beaches,
  sampleSnapshot,
}: {
  locale: Locale;
  beaches: BeachSummary[];
  sampleSnapshot: boolean; // 개발용 예시 특보·관측값(dev:data)을 보는 중. 배포 빌드는 늘 false
}) {
  const t = useTranslations("home");
  const tRoot = useTranslations(); // safety.finalCall
  const activity = useActivity();
  const location = useUserLocation();
  const snapshot = useSnapshot();
  const recentIds = useRecent();
  const online = useOnline();
  // PC 배치인지. 상황 배너 자리(모바일 제목 아래 · PC 안내 칸)와 가까운 바다 카드 모양만 바꿈
  const desktop = useDesktop();
  const {
    refreshing,
    changedFromById,
    triggerRefresh,
    toastMessage,
    holdToast,
  } = useManualRefresh(beaches);
  // 다시 시도가 성공해 배너가 사라지면 포커스를 제목으로 (Vue: ref="title")
  const titleRef = useRef<HTMLHeadingElement>(null);
  // [1] 기기에 저장한 기본 지역(전국 포함)과 위치 상태 → 홈이 보여줄 범위
  // 저장값이 없거나 지금 해변 목록에 없는 지역이면 위치가 있으면 가까운 바다, 없으면 전국(homeScope)
  const choice = useRegionChoice();
  const scope = useMemo(
    () => homeScope(choice, beaches, location.status),
    [choice, beaches, location.status],
  );
  const region = scope.kind === "region" ? scope.region : null;
  // [2] 지역 고르기 시트. 열면 브라우저 기록 한 칸(뒤로 가기로 닫힘)
  const regionSheet = useSheet("region");
  // [3] '위치 없이 보고 있어요' 배너를 닫았는지. 이번 방문 동안만 기억 (Vue: data)
  const [offBannerClosed, setOffBannerClosed] = useState(false);

  // Vue: computed. 시트에 쓸 지역 목록은 해변 목록이 바뀔 때만 다시 만듦
  const groups = useMemo(() => regionGroups(beaches), [beaches]);

  // [4] Vue: computed. 위치가 있을 때만 전체 해변을 가까운 순으로(위치·목록이 바뀔 때만 다시 계산)
  // 위치는 이 계산에만 쓰고 저장·전송하지 않음
  const coords = location.status === "ready" ? location.coords : null;
  const sorted = useMemo(
    () => (coords ? sortByDistance(beaches, coords) : []),
    [beaches, coords],
  );
  // 활동으로 거르기. 수영은 전체 해변(B7), 서핑·스쿠버는 그 활동이 확인된 해변만
  const nearest = useMemo(
    () =>
      (activity === "swimming"
        ? sorted
        : sorted.filter((beach) => beach.activities.includes(activity))
      ).slice(0, NEAR_COUNT),
    [sorted, activity],
  );

  // [5] 지역·전국이면 위치와 관계없이 그 범위를 이름 순으로 보여줌 (10/27 결정 · BRD-127)
  const byList = scope.kind !== "nearby";
  // 권한 확인 중(정적 HTML·수화 직후). 이 동안은 그리기 전 힌트(lib/layout-hints.ts)로 바뀔 자리를 잡아 둠
  const locationPending = location.status === "checking";
  // '위치 없이 보고 있어요'는 지역·전국으로 보는데 위치도 없을 때만(권한 확인 중·받는 중은 아직 모름)
  const locationOff =
    byList &&
    location.status !== "ready" &&
    location.status !== "locating" &&
    location.status !== "checking";
  // 범위 안 해변 전체(이름 순, 전국은 공개 해변 전체). 개수 카드는 전체, 카드는 앞에서 NEAR_COUNT곳
  const regionBeaches = useMemo(
    () => scopeBeaches(beaches, scope, activity),
    [beaches, scope, activity],
  );
  // 화면 이름: 고른 지역 "강원 양양군" · 전국 "전국" · 가까운 바다는 null
  const name =
    scope.kind === "nationwide"
      ? t("nationwide.label")
      : region === null
        ? null
        : regionName(groups, region);
  // 범위 해변의 화면 상태(게시된 분류 그대로, G1). 개수 카드의 개수·확인 시각에 씀
  const regionViews = regionBeaches.map((beach) =>
    deriveBeachView({ id: beach.id, hidden: false }, snapshot),
  );

  // PC 히어로 요약(BRD-129)의 해변. 상단 지역 글자와 같은 범위:
  // 지역·전국이면 그 범위 해변, 가까운 바다면 가장 가까운 해변의 시·군 해변(활동 거르기는 같음)
  const nearestPlace = sorted[0] ?? null;
  const summaryBeaches = useMemo(() => {
    if (byList) return regionBeaches;
    if (nearestPlace === null) return [];
    const place = {
      sido: nearestPlace.sido.key,
      sigungu: nearestPlace.sigungu.key,
    };
    return beaches.filter(
      (beach) =>
        inRegion(beach, place) &&
        (activity === "swimming" || beach.activities.includes(activity)),
    );
  }, [byList, regionBeaches, nearestPlace, beaches, activity]);
  // 공개 해변 전체의 화면 상태. 확인된 판단 없음 배너와 PC 전국 지도 카드가 같이 씀(한 번만 계산)
  const allViews = useMemo(
    () =>
      beaches.map((beach) =>
        deriveBeachView({ id: beach.id, hidden: false }, snapshot),
      ),
    [beaches, snapshot],
  );
  // PC 전국 지도 카드의 큰 점(지금 보는 범위, 전국이면 없음)
  const highlightIds = useMemo(
    () =>
      new Set(
        scope.kind === "nationwide"
          ? []
          : summaryBeaches.map((beach) => beach.id),
      ),
    [scope.kind, summaryBeaches],
  );

  // 활동 이름(스쿠버는 '스쿠버다이빙'). 목록 제목·대신 찾아보기·지도 부제가 같이 씀
  const activityName = (act: Activity) => tRoot(activityNameKey(act));
  // 고른 활동이 확인된 해변이 전국에 한 곳도 없음(수영은 전체 해변이라 해당 없음). 빈 상태와 대신 찾아보기가 같이 씀
  const activityEmpty =
    activity !== "swimming" && activityCount(beaches, activity) === 0;

  // [6] 홈에 보이는 해변 카드(지역·전국 → 이름 순, 위치가 있으면 거리도 / 가까운 바다 → 가까운 순)
  const withDistance = (beach: BeachSummary): ShownBeach => ({
    ...beach,
    distanceKm:
      location.status === "ready"
        ? distanceKm(location.coords, beach.coords)
        : null,
  });
  const shown: ShownBeach[] = byList
    ? regionBeaches.slice(0, NEAR_COUNT).map(withDistance)
    : nearest;

  // 대신 찾아보기(노션 D18-6): 같은 활동이 전국에 있으면 '전국 ○○ 해변'이 먼저, 그다음 같은 범위의 다른 활동 해변
  // 활동·범위만 바꿈(판단은 그대로). 고르면 버튼이 사라지므로 포커스를 묶음 제목으로 옮김
  const pickAlternative = (apply: () => void) => () => {
    apply();
    document.getElementById("home-near")?.focus();
  };
  // 줄 고르기는 lib/activity-alternatives.ts(단위 시험). 빈 상태일 때만 셈
  const alternatives: ActivityAlternative[] = (
    shown.length === 0 ? activityAlternatives(beaches, scope, activity) : []
  ).map((item) =>
    item.kind === "nationwide"
      ? {
          key: "nationwide",
          label: t("activityEmpty.altNationwide", {
            activity: activityName(item.activity),
            count: item.count,
          }),
          // 지역 시트에서 '전국'을 고른 것과 같음(기기에 기본 범위로 저장, 지역 버튼으로 되돌림)
          onSelect: pickAlternative(() => setRegion(NATIONWIDE)),
        }
      : {
          key: item.activity,
          label:
            item.kind === "nearby"
              ? t("activityEmpty.altNearby", {
                  activity: activityName(item.activity),
                })
              : t("activityEmpty.altScoped", {
                  activity: activityName(item.activity),
                  place: name ?? t("nationwide.label"),
                  count: item.count,
                }),
          onSelect: pickAlternative(() => setActivity(item.activity)),
        },
  );

  // '해변 n곳 모두 보기'(그 자리 펼침): 지역·전국 목록이고 EXPAND_MAX곳 이하일 때만. 범위·활동이 바뀌면 다시 접힘
  // 열쇠가 바뀌면 그리는 중에 펼침을 지움(같은 범위·활동으로 돌아와도 다시 펼쳐지지 않게)
  const listKey = `${scope.kind}|${name ?? ""}|${activity}`;
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  if (expandedKey !== null && expandedKey !== listKey) setExpandedKey(null);
  // 접혔을 때 보이는 카드 수. 모바일은 첫 카드만, PC는 전부(NearContent의 hidden lg:block과 같은 기준)
  const collapsedCount = desktop ? shown.length : Math.min(1, shown.length);
  const canExpand =
    byList &&
    regionBeaches.length > collapsedCount &&
    regionBeaches.length <= EXPAND_MAX;
  const expanded = canExpand && expandedKey === listKey;
  const listed: ShownBeach[] = expanded
    ? regionBeaches.map(withDistance)
    : shown;
  // 화면에 보이는 카드(펼치면 전부). 'n곳 중 m곳을 보여드려요'(지역·전국 목록만)와 관측 지연 배너가 같이 씀
  const visibleCards = expanded ? listed : shown.slice(0, collapsedCount);
  const visibleCount = visibleCards.length;
  const showingText =
    byList && regionBeaches.length > 0
      ? visibleCount < regionBeaches.length
        ? t("panel.showing", {
            total: regionBeaches.length,
            shown: visibleCount,
          })
        : t("panel.showingAll", { count: regionBeaches.length })
      : null;
  // 목록 제목: 수영은 '○○ 바다', 서핑·스쿠버다이빙은 '○○에서 서핑이 확인된 해변'(이슈 #362)
  const listTitle =
    scope.kind === "nationwide"
      ? activity === "swimming"
        ? t("nationwide.seaTitle")
        : t("panel.activityTitleNationwide", {
            activity: activityName(activity),
          })
      : byList && name
        ? activity === "swimming"
          ? t("region.seaTitle", { region: name })
          : t("panel.activityTitleRegion", {
              region: name,
              activity: activityName(activity),
            })
        : t("near.title");
  const expandText =
    activity === "swimming"
      ? t("panel.expand", { count: regionBeaches.length })
      : t("panel.expandActivity", {
          activity: activityName(activity),
          count: regionBeaches.length,
        });

  // [7] 상황 배너는 하나만(BRD-28). 관측 지연은 홈 카드 해변 중 배지가 관측 지연인 곳
  // 화면에 보이는 카드만(모바일 접힘은 첫 카드, 펼치면 전부). 카드 배지와 배너가 어긋나지 않게
  const delayed = visibleCards.filter((beach) =>
    isDelayedView(deriveBeachView({ id: beach.id, hidden: false }, snapshot)),
  );
  const situation = pickSituation({
    phase: snapshot.phase,
    live: snapshot.live,
    failedOnline: snapshot.failedOnline,
    online,
    delayed,
    locationOff: locationOff && !offBannerClosed,
    // 확인된 판단 없음은 노출 중인 전체 해변으로 봄(지역·활동과 무관, BRD-38)
    noConfirmed: noConfirmedVerdict(allViews),
    // 운영자 공지(BRD-151): 시작 포함·끝 제외, 서버 시각을 알 때만. 끝 시각에 store가 다시 계산해 숨김
    notice: activeNotice(
      snapshot.manifest?.notices,
      snapshot.nowMs,
      snapshot.clock,
    ),
  });

  // 최근 본: 저장된 id 순서 그대로. 목록에 없는 id(노출 끈 해변)는 건너뜀(기기 기록은 지우지 않음)
  const byId = useMemo(
    () => new Map(beaches.map((beach) => [beach.id, beach])),
    [beaches],
  );
  // flatMap: 찾으면 [해변], 못 찾으면 [] → 없는 id가 자연스럽게 빠짐
  const recent = recentIds.flatMap((id) => {
    const beach = byId.get(id);
    return beach ? [beach] : [];
  });

  // 상단 지역 버튼 글자: 고른 지역·전국 → 그 이름, 가까운 바다면 활동과 상관없이 가장 가까운 해변의 지역
  const regionLabel = name ?? sorted[0]?.region ?? null;
  const kmaSource = showsKmaSource(snapshot, sampleSnapshot);
  const regionNearby = name === null && sorted.length > 0;
  // 위치 배너 설명: 전국은 기본값이면 위치를 켜면 가까운 바다로, 고른 전국이면 거리를 더함. 지역은 고른 지역 문구
  const offBody =
    scope.kind === "nationwide"
      ? scope.chosen
        ? t("nationwide.offBodyChosen")
        : t("nationwide.offBodyDefault")
      : t("region.offBody");

  // PC 제목 아래 한 줄: "강원 강릉시 바다 19곳의 특보·측정 상태예요 · 14:27 업데이트"
  // 시각은 지금 보여주는 정보의 게시 시각(상황 배너와 같은 shownDataTime). 모르면 시각 칸을 뺌
  const dataTime = shownDataTime(
    snapshot.manifest?.generatedAt,
    snapshot.nowMs,
  );
  const summaryLine =
    regionLabel !== null && summaryBeaches.length > 0
      ? [
          t("hero.summary", {
            region: regionLabel,
            count: summaryBeaches.length,
          }),
          dataTime && t("hero.updated", { time: dataTime }),
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  // 지도 카드 부제: "공개 해변 206곳 · 큰 점은 강원 강릉시 해변 19곳"(서핑·스쿠버는 그 활동이 확인된 해변)
  const mapSubtitle = [
    t("map.total", { count: beaches.length }),
    scope.kind !== "nationwide" &&
      regionLabel !== null &&
      highlightIds.size > 0 &&
      (activity === "swimming"
        ? t("map.highlight", { region: regionLabel, count: highlightIds.size })
        : t("map.highlightActivity", {
            region: regionLabel,
            activity: activityName(activity),
            count: highlightIds.size,
          })),
  ]
    .filter(Boolean)
    .join(" · ");

  // 상황 배너 하나(BRD-28). 모바일은 제목 아래, PC는 안내 칸(Figma 181:1004). 한 번만 그림
  // PC에서도 오프라인·불러오기 실패·형식 오류·확인된 판단 없음은 화면 전체에 영향이 있어 제목 아래에 둠
  // (안내 칸은 첫 화면 밖이라 놓칠 수 있음). 공지도 '홈 상단 배너'라 제목 아래(ADM-NTC). 관측 지연·위치 없이 보는 중만 Figma처럼 안내 칸
  // 위치 없이 보는 중은 PC도 제목 아래(11/5 홈 v3 시안)
  const bannerInInfo = desktop && situation?.kind === "delayed";
  // 위치 없이 보는 중은 홈 배너, 나머지(오프라인·실패·지연 등)는 공용 상황 배너
  const banner =
    situation?.kind === "noLocation" ? (
      <LocationOffBanner
        locale={locale}
        location={location}
        onClose={() => setOffBannerClosed(true)}
        body={offBody}
        withIcon={false}
        // 다시 시도로 배너가 사라지면 포커스를 바다 목록 제목으로(그 자리에서 바뀐 목록을 이어서 읽음)
        focusAfterRetry={() => document.getElementById("home-near")?.focus()}
      />
    ) : (
      <SituationBanner
        locale={locale}
        situation={situation}
        snapshot={snapshot}
        onRetrySucceeded={() => titleRef.current?.focus()}
      />
    );

  return (
    // PC 바다 띠를 상단 내비 바로 아래에 붙임(본문 위 여백 상쇄). 언어 안내가 위에 있거나 들어올 자리면(힌트) 덮지 않게 그대로 둠
    // 언어 안내 자리(app-shell [data-language-slot])는 늘 바로 앞 칸이라 그 칸에 안내(section)가 있는지로 고름
    // 모바일 바다 배경은 이 묶음이 아니라 본문(main) 기준이라 relative를 두지 않음(언어 안내 아래에서 잘려 시작하지 않게)
    <PullToRefresh
      refreshing={refreshing}
      onRefresh={triggerRefresh}
      className="lg:[html:not([data-language-notice])_[data-language-slot]:not(:has(>section))+&]:-mt-8"
    >
      <div className="isolate flex flex-col gap-6 lg:gap-2">
      {/* 모바일 바다 배경(꾸밈) */}
      <HomeSky />

      {/* [10] 머리: 모바일은 상단 줄 → 제목 → 배너 → 활동 타일, PC는 바다 띠(Figma 181:775)
          PC 띠는 화면 끝까지 넓히고(100vw) 안쪽 여백으로 본문 64px 선에 맞춤(본문 여백 40 + 24) */}
      {/* 묶음(section)이 아니라 머리 영역: 상태 요약의 근거·현장 우선 문구는 아래 가까운 바다 묶음과 함께 읽힘 */}
      <div className="relative flex flex-col lg:mx-[calc(50%-50vw)] lg:bg-home-hero lg:px-[calc(50vw-50%+24px)] lg:pt-8 lg:pb-16">
        <HeroWaves />
        <HomeTopBar
          locale={locale}
          label={regionLabel}
          nearby={regionNearby}
          onPickRegion={regionSheet.show}
        />
        {/* 스크롤 제목 바(모바일, #321): 홈은 상단 줄과 같은 로고 + 지역 버튼 + 검색 */}
        <ScrollTitleBar targetRef={titleRef} locale={locale} logo>
          <RegionButton
            label={regionLabel}
            nearby={regionNearby}
            onClick={regionSheet.show}
            className="-ml-1"
          />
        </ScrollTitleBar>
        {/* PC: 왼쪽 글(지역 · 제목 · 요약 · 배너 · 활동 타일) | 오른쪽 '지금 전국 바다'(11/5 홈 v3 시안) */}
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_520px] lg:items-center lg:gap-10">
          <div className="flex min-w-0 flex-col gap-4 lg:gap-3">
            {/* PC는 상단 줄이 없어 제목 위에 같은 지역 버튼(지역 보기·'내 주변' 전환) */}
            <RegionButton
              label={regionLabel}
              nearby={regionNearby}
              onClick={regionSheet.show}
              variant="hero"
              className="-my-3 -ml-1 hidden self-start lg:flex"
            />
            <h1
              id="home-title"
              ref={titleRef}
              tabIndex={-1}
              className="text-title-home text-text-default outline-none lg:text-[30px] lg:leading-[1.25] lg:font-extrabold lg:tracking-[-0.8px]"
            >
              {t("titleLine1")}
              {/* PC는 한 줄. 줄 머리 공백은 모바일 줄바꿈 뒤에서 사라짐 */}
              <br className="lg:hidden" /> {t("titleLine2")}
            </h1>
            {summaryLine && (
              <p className="hidden text-body-s text-text-body lg:block">
                {summaryLine}
              </p>
            )}
            {/* 상황 배너 자리(노션 HOME 3). 예시 값이 실제 확인 결과처럼 보이지 않게 카드들 위에 둠 */}
            {sampleSnapshot && <SampleNote />}
            {!bannerInInfo && banner}
            {/* '위치 없이 보고 있어요'가 들어올 자리. 권한 확인 중에만 두고 지난 방문에 위치를 못 썼으면 globals.css가 높이를 잡음
                이 배너는 상황 배너 중 맨 뒤 차례라 다른 배너(오프라인·실패·공지·지연)가 보이면 자리를 잡지 않음 */}
            {locationPending && situation === null && (
              <div data-location-slot aria-hidden="true" />
            )}
            {/* 연결이 없어 다른 화면을 열지 못하고 홈으로 왔을 때만(서비스 워커 표식, BRD-106) */}
            <PageUnavailableNote />
            <div className="lg:mt-3">
              <ActivityTiles />
            </div>
          </div>
          {/* PC 전국 지도 카드. 개수는 공개 해변 전체, 게시된 분류 그대로 셈(G1) */}
          {desktop && beaches.length > 0 && (
            <NationalMapCard
              href={localizedPath(locale, "/explore/")}
              beaches={beaches}
              views={allViews}
              highlightIds={highlightIds}
              subtitle={mapSubtitle}
              nowMs={snapshot.nowMs}
            />
          )}
        </div>
      </div>

      {/* [11] 아래 묶음. 모바일은 한 줄씩(최근 본 → 가까운 바다 → 해상 특보 → 안내)
          PC는 가까운 바다 3칸 전체 → 해상 특보 · 최근 본 · 안내 3단(Figma 424.6 : 339.7 : 339.7) */}
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[1.25fr_1fr_1fr] lg:gap-x-6 lg:gap-y-0 lg:px-6">
        {/* 최근 본(재방문) 또는 처음 오셨네요(첫 방문). PC는 아래 3단의 가운데 */}
        {/* 최근 본이 없을 때: PC는 Figma 3단을 지키려고 최근 본 해변 빈 상태,
            모바일은 가까운 바다(위치)로 볼 때만 '처음 오셨네요'(Figma 171:563). 지역·전국으로 볼 때는 없음(171:818)
            빈 칸도 간격을 차지해 그릴 것이 없으면 칸째 뺌 */}
        {(recent.length > 0 || desktop || !byList) && (
          <div
            className="lg:order-3 lg:pt-8"
            // 권한 확인 중: 최근 본·지역 목록 힌트로 globals.css가 '처음 오셨네요'를 숨기거나 최근 본 자리를 잡음
            data-first-slot=""
            data-pending={locationPending ? "" : undefined}
          >
            {recent.length > 0 ? (
              <RecentBeaches locale={locale} beaches={recent} />
            ) : desktop ? (
              <RecentEmpty />
            ) : (
              <FirstVisitCard />
            )}
          </div>
        )}

        {/* 해변 묶음(가까운 바다 · '강원 강릉시 바다' · '전국 바다' · 활동별 '…에서 서핑이 확인된 해변')
            PC는 히어로에 겹치는 패널(11/5 홈 v3 시안): 머리 제목 + 'n곳 중 m곳' | 사유별 개수, 카드 4장, 아래 줄 모두 보기 · 현장 우선 · 전체 탐색
            모바일(노션 D18-12): 제목 줄 오른쪽 '전체 보기', 카드 1장 → 개수 카드 → '활동과 관계없이 전체 해변 탐색하기' */}
        <section
          aria-labelledby="home-near"
          className="flex flex-col gap-2.5 lg:relative lg:z-10 lg:order-1 lg:col-span-3 lg:-mt-10 lg:gap-4 lg:rounded-[20px] lg:bg-bg-surface lg:px-6 lg:py-5 lg:shadow-raised"
        >
          <div className="flex flex-wrap items-end justify-between gap-3 lg:gap-6">
            <div className="flex min-w-0 flex-col gap-0.5">
              {/* 새로고침은 글자 없는 아이콘 버튼으로 제목('전국 바다'·지역 이름·활동 묶음) 바로 오른쪽에 둠(GH-218) */}
              <div className="flex min-w-0 items-center gap-1">
                <h2
                  id="home-near"
                  tabIndex={-1}
                  className="min-w-0 text-title-m text-text-default outline-none [word-break:keep-all] lg:text-title-l"
                >
                  {listTitle}
                </h2>
                <RefreshButton
                  variant="icon"
                  refreshing={refreshing}
                  onRefresh={triggerRefresh}
                />
              </div>
              {showingText && (
                <p className="text-caption text-text-muted">{showingText}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* 모바일: 제목 줄 오른쪽 '전체 보기'(펼칠 수 있으면 그 자리 펼침, 아니면 탐색) */}
              {!desktop &&
                (canExpand ? (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls="home-near-list"
                    onClick={() => setExpandedKey(expanded ? null : listKey)}
                    className={HEAD_ACTION_CLASS}
                  >
                    {expanded ? t("panel.collapse") : t("near.all")}
                  </button>
                ) : (
                  <Link
                    href={localizedPath(locale, "/explore/")}
                    className={HEAD_ACTION_CLASS}
                  >
                    {t("near.all")}
                  </Link>
                ))}
              {/* PC: 사유별 개수(지역·전국 목록). 게시된 분류·사유 그대로(G1) */}
              {desktop && byList && regionBeaches.length > 0 && (
                <ReasonChips
                  counts={countByStatus(regionViews)}
                  clearCheckedAt={clearCheckedAt(regionViews)}
                  staleChecked={staleCheckedAt(regionViews)}
                  nowMs={snapshot.nowMs}
                />
              )}
            </div>
          </div>
          <NearContent
            locale={locale}
            status={location.status}
            shown={listed}
            expanded={expanded}
            byList={byList}
            byRegion={region !== null}
            snapshot={snapshot}
            activity={activity}
            activityEmpty={activityEmpty}
            place={name}
            alternatives={alternatives}
            changedFromById={changedFromById}
          />
          {/* 지역·전국 해변 상태별 개수(모바일, 가까운 바다에서는 없음). 게시된 분류 그대로 셈(G1)
              PC의 지역 개수는 패널 머리 사유별 개수가 맡음 */}
          {/* Figma 171:818: 가까운 바다 카드와 개수 카드 사이 20(묶음 간격 10 + 10) */}
          {!desktop && byList && name && regionBeaches.length > 0 && (
            <div className="mt-2.5">
              <RegionCountCard
                href={localizedPath(locale, "/explore/")}
                title={
                  scope.kind === "nationwide"
                    ? t("nationwide.countTitle", {
                        count: regionBeaches.length,
                      })
                    : t("region.countTitle", {
                        region: name,
                        count: regionBeaches.length,
                      })
                }
                counts={countByStatus(regionViews)}
                clearCheckedAt={clearCheckedAt(regionViews)}
                staleChecked={staleCheckedAt(regionViews)}
                nowMs={snapshot.nowMs}
              />
            </div>
          )}
          {/* 아래 줄: PC는 모두 보기 · 현장 우선 문구 | 전체 탐색, 모바일은 전체 탐색 링크만(현장 우선 문구는 카드 안) */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 lg:border-t lg:border-border-default lg:pt-3">
            {desktop && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {canExpand && (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls="home-near-list"
                    onClick={() => setExpandedKey(expanded ? null : listKey)}
                    className="inline-flex min-h-touch items-center text-label font-bold text-text-default"
                  >
                    {expanded ? t("panel.collapse") : expandText}
                  </button>
                )}
                <span className="text-caption text-text-muted">
                  {tRoot("safety.finalCall")}
                </span>
              </div>
            )}
            <Link
              href={localizedPath(locale, "/explore/")}
              className="inline-flex min-h-touch items-center gap-1.5 text-label font-bold text-text-body hover:text-text-default"
            >
              {t("panel.exploreAll")}
              <ArrowRight aria-hidden="true" size={14} />
            </Link>
          </div>
        </section>

        {/* 해상 특보 · 안내. PC는 3단의 왼쪽·오른쪽 */}
        <div className="lg:order-2 lg:pt-8">
          <NationwideWarnings kmaSource={kmaSource} />
        </div>
        <section
          aria-labelledby={desktop ? "home-info" : undefined}
          className="flex flex-col gap-3 lg:order-4 lg:pt-8"
        >
          {/* PC 안내 칸 제목(Figma 181:1003). 모바일은 안내 카드 하나라 제목 없음 */}
          {desktop && (
            <h2 id="home-info" className="text-title-m text-text-default">
              {t("info.title")}
            </h2>
          )}
          {bannerInInfo && banner}
          <GuideLink locale={locale} />
        </section>

        {/* 기상청 출처(BRD-113 · 기상법). 카드·개수·해상 특보가 기상청 자료로 만든 것이라 홈 맨 아래 한 줄
            받은 실제 상태가 있을 때만(불러오는 중·처음부터 못 받음·개발용 예시는 숨김, showsKmaSource) */}
        {kmaSource && (
          <KmaSourceNote
            variant="status"
            className="lg:order-5 lg:col-span-3 lg:pt-8"
          />
        )}
      </div>

      {/* 지역 고르기 시트. 고르면 기기에 저장하고 닫음 */}
      <RegionSheet
        open={regionSheet.open}
        onClose={regionSheet.close}
        groups={groups}
        value={region}
        onSelect={(next) => {
          setRegion(next);
          regionSheet.close();
        }}
        // '전국'(맨 앞): 전국으로 저장. 위치를 켜도 전국 유지. 저장값 없는 기본 전국일 때도 선택으로 보임
        nationwide={{
          selected: scope.kind === "nationwide",
          onSelect: () => {
            setRegion(NATIONWIDE);
            regionSheet.close();
          },
        }}
        // '내 주변': 고른 지역을 지우고 가까운 바다로. 위치를 거부했거나 설정에서 껐으면 숨김
        nearby={
          locationBlocked(location.status)
            ? null
            : {
                selected: scope.kind === "nearby",
                onSelect: () => {
                  setRegion(null);
                  regionSheet.close();
                  // 아직 묻지 않았으면 이때 처음 물음(반복 요청 아님). 받을 수 없음(시간 초과 등)은 다시 시도
                  // 권한 확인 중에 누른 것도 요청(결과가 '아직 안 물음'이면 버튼을 한 번 더 누르게 되지 않게)
                  if (
                    location.status === "checking" ||
                    location.status === "idle" ||
                    location.status === "unavailable"
                  )
                    requestLocation();
                },
              }
        }
      />
      </div>
      <Toast message={toastMessage} onHold={holdToast} />
    </PullToRefresh>
  );
}

// 가까운 바다 묶음 안쪽. 위치·지역 상태마다 다른 내용 (Vue: v-if / v-else-if 여러 갈래)
// 함수 안에서 if → return으로 나누면 중첩 삼항식보다 읽기 쉬움
function NearContent({
  locale,
  status,
  shown,
  expanded,
  byList,
  byRegion,
  snapshot,
  activity,
  activityEmpty,
  place,
  alternatives,
  changedFromById,
}: {
  locale: Locale;
  status: LocationState["status"];
  shown: ShownBeach[];
  expanded: boolean; // 모두 보기로 펼침(모바일도 모든 카드)
  byList: boolean; // 지역·전국(이름 순 목록)
  byRegion: boolean; // 시·도·시·군을 고름(빈 목록 문구가 다름)
  snapshot: SnapshotState;
  activity: Activity;
  activityEmpty: boolean;
  place: string | null;
  alternatives: readonly ActivityAlternative[];
  changedFromById: Map<string, string>;
}) {
  const t = useTranslations("home");

  // [8] 가까운 바다인데 위치가 아직 없음 = 권한 확인 중(앱을 연 직후)·받는 중(homeScope)
  // 자리만 잡음(카드·전국 목록이 잠깐 보였다 사라지지 않게)
  if (!byList && status !== "ready") {
    return (
      <div
        role="status"
        // 모바일은 globals.css가 바뀔 내용 높이만큼 자리를 잡음: 가까운 바다 카드, 지역 목록이 될 것 같으면(힌트) 카드 + 개수 카드
        data-near-pending=""
        className="flex flex-col gap-2 rounded-card bg-bg-surface p-4 shadow-card"
      >
        <Skeleton className="h-5 w-[50%]" />
        <Skeleton className="h-12 w-full" />
        <span className="text-caption text-text-muted">
          {t("near.locating")}
        </span>
      </div>
    );
  }

  // [9] 위치가 있거나 지역·전국이면 카드 목록
  // 고른 활동의 해변이 없음: 전국 0곳이면 안내 + 미리보기, 지역에만 없으면 안내 한 줄. 둘 다 '대신 찾아보기'(노션 D18-6)
  if (
    shown.length === 0 &&
    (activityEmpty || (byRegion && activity !== "swimming"))
  ) {
    return (
      <ActivityEmpty
        locale={locale}
        activity={activity}
        place={place}
        nationwideZero={activityEmpty}
        alternatives={alternatives}
      />
    );
  }
  if (shown.length === 0) {
    return (
      <p className="text-body-s text-text-muted">
        {byRegion ? t("region.noBeach") : t("near.noBeach")}
      </p>
    );
  }
  return (
    <ul id="home-near-list" className="grid grid-cols-1 gap-3 lg:grid-cols-4">
      {shown.map((beach, index) => (
        // 모바일은 첫 카드만(모두 보기로 펼치면 전부), PC는 4장(펼치면 전부)
        <li
          key={beach.id}
          className={index > 0 && !expanded ? "hidden lg:block" : ""}
        >
          <NearCard
            locale={locale}
            beach={beach}
            distanceKm={beach.distanceKm}
            view={deriveBeachView({ id: beach.id, hidden: false }, snapshot)}
            nowMs={snapshot.nowMs}
            activity={activity}
            changedFrom={changedFromById.get(beach.id) ?? null}
          />
        </li>
      ))}
    </ul>
  );
}
