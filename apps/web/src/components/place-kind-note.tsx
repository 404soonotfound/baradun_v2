import type { Beach } from "@baradun/contracts";
import { Info } from "lucide-react";
import { useTranslations } from "next-intl";

import { isUndesignated } from "@/lib/place-kind";

// 상세 판단 카드 바로 위 안내 줄(BRD-73). 지정 해수욕장이 아닌 해변에만 보임
// 상황 배너(화면당 하나)와 겹치지 않게 배너 대신 회색 정보 줄로 둠. 분류·배지는 바꾸지 않음
export function PlaceKindNote({ kind }: { kind: Beach["kind"] }) {
  const t = useTranslations("place");

  if (!isUndesignated(kind)) {
    return null;
  }

  return (
    <p
      role="note"
      className="flex items-start gap-2 rounded-card bg-bg-subtle px-4 py-3 text-body-s text-text-body"
    >
      <Info
        aria-hidden="true"
        size={16}
        className="mt-0.5 shrink-0 text-text-muted"
      />
      {t("undesignatedNotice")}
    </p>
  );
}
