import type { Beach } from "@baradun/contracts";
import { useTranslations } from "next-intl";

import { joinMeta } from "@/lib/meta-join";

// 장소 종류 안내 (BRD-73, 결정 기록 11장 10/21 ⑧). 분류·배지와 관계없이 안내만 붙임(G1)
// 2026 해수부 지정 목록에 없는 해변은 '지정 해수욕장 아님'(안전요원이 없을 수 있음)
export function isUndesignated(kind: Beach["kind"]): boolean {
  return kind === "undesignated_beach";
}

// 목록·카드의 지역 줄 "충남 태안군 · 지정 해수욕장 아님". 지정 해수욕장은 지역 그대로
// (2026-12-03 사용자 결정: 안내는 상세와 목록에 모두 둠)
export function usePlaceRegion() {
  const t = useTranslations("place");

  return (region: string, kind: Beach["kind"]): string =>
    joinMeta([region, isUndesignated(kind) ? t("undesignatedShort") : null]) ??
    region;
}
