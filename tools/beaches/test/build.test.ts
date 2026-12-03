import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// 생성기 회귀는 외부 원자료 없이 고정된 검증 결과를 주입함.
// 실제 원자료 해시·GIS 판정은 저장본 재생성 검증에서 별도로 확인함.
vi.mock("../zone-proof.mjs", () => ({
  stationSourceOk: () => true,
  zoneProofVerified: (e, kind) => e?.[`${kind}_status`] === "VERIFIED",
}));
import { buildBeaches, writeBuild } from "../build.mjs";
import { checkDraft } from "../check.mjs";
import { idKey, validateIdentity, preserveManual, preserveManualAliases, reserveSlug } from "../identity.mjs";
import { assignMetric, loadAssignContext } from "../station-assign.mjs";
import { slimMatrix } from "../slim-matrix.mjs";
import { validateCoverage } from "../../../packages/contracts/scripts/coverage-rules.mjs";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((p) => rmSync(p, { recursive: true, force: true })));
const source = (name = "강문", sigungu = "강릉시", sido = "강원") => ({ sido_nm: sido, gugun_nm: sigungu, sta_nm: name, lat: "37.796618", lon: "128.917591" });
const metrics = ["waveHeight", "waterTemp", "wind", "wavePeriod", "waveDirection"];
function fixture(sources = [source()]) {
  const root = mkdtempSync(join(tmpdir(), "brd80-"));
  roots.push(root);
  const put = (p, v) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), typeof v === "string" ? v : JSON.stringify(v)); };
  put("input/out/beaches.csv", "sido_nm,gugun_nm,sta_nm,lat,lon\n" + sources.map((s) => Object.values(s).join(",")).join("\n") + "\n");
  put("input/out/stations.csv", "stn_id,tp,lat,lon\n");
  put("input/out/freshness/sea_obs_72h.csv", "req_tm,stn,wh,tw\n2026102000,99999,1,20\n");
  put("input/out/freshness/kma_buoy2_7d.csv", "tm,stn,wp,wo\n");
  put("input/responses/metric-matrix.json", {
    stations: [],
    sources: {
      sea_obs: { status: "RECEIVED", http_status: 200, request_url: "https://apihub.kma.go.kr/api/typ01/url/sea_obs.php?tm=202610210000&stn=0&help=0" },
      kma_buoy: { status: "RECEIVED", http_status: 200, request_url: "https://apihub.kma.go.kr/api/typ01/url/kma_buoy.php?tm=202610210000&stn=0&help=0" },
    },
  });
  put("input/station-zone-evidence.json", { stations: [] });
  put("input/beach-zone-evidence.json", { beaches: sources.map((s) => ({
    key: `${s.gugun_nm}|${s.sta_nm}`, address_status: "UNVERIFIED", land_status: "VERIFIED", sea_status: "VERIFIED",
    land_zone: "L1022510", sea_zone: "S1151200", land_basis: "고정 픽스처", sea_basis: "고정 픽스처",
    land_rule_url: "https://example.org/land", sea_rule_url: "https://example.org/sea",
    land_checked_at_kst: "2026-10-22T10:00:00+09:00", sea_checked_at_kst: "2026-10-22T10:00:00+09:00",
    station_absence: Object.fromEntries(metrics.map((m) => [m, { status: "VERIFIED", basis: "20km 안 후보 없음", checked_at_kst: "2026-10-22T10:00:00+09:00" }])),
    official_address_2026: { basis: "고정 픽스처", source: { name: "고정 공식 현황", url: "https://example.org/season" }, season2026: { status: "미개장", openDate: null, closeDate: null } },
  })) });
  put("ids-input.json", { ids: {} });
  mkdirSync(join(root, "existing/beaches"), { recursive: true });
  const options = { coverageDir: join(root, "input"), existingDataDir: join(root, "existing"), idsInput: join(root, "ids-input.json"), outputDir: join(root, "output"), dataOutputDir: join(root, "output/data"), idsOutput: join(root, "output/ids.json"), regions: ["강원", "부산"], publish: true, verifySources() {} };
  const build = () => buildBeaches(options);
  const seed = () => {
    const p = build();
    const b = JSON.parse(p.files.get(join(root, "output/data/beaches/b0001.json")));
    put("existing/beaches/b0001.json", b);
    put("existing/beach-coverage.csv", p.files.get(join(root, "output/data/beach-coverage.csv")));
    put("ids-input.json", p.files.get(join(root, "output/ids.json")));
    return b;
  };
  return { root, put, options, build, seed };
}
const fingerprint = (root) => {
  const hash = createHash("sha256");
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else hash.update(p).update(readFileSync(p)); } };
  walk(root); return hash.digest("hex");
};

describe("대표 측정기 공통 규칙을 적용하는 초안 검사", () => {
  it.each([["99999", 20, false], ["99999", 20.1, true], ["99999", NaN, true], ["22460", 1, true], ["22501", 1, true]])("%s 거리 %s의 상한·대표 제외 판정", (id, distanceKm, rejected) => {
    const f = fixture(); const { draft } = f.build();
    draft.beaches[0].stations.waveHeight = { id, distanceKm };
    const results = checkDraft({ draft, coverageDir: f.options.coverageDir, regions: f.options.regions, quiet: true });
    const result = results.find((r) => r.name.includes("초과 관측소·대표 제외"));
    expect(result.errors.length > 0).toBe(rejected);
  });
  it.each([[0.179, true], [0.181, false]])("위도 차이 %s도인 미검증 후보의 20km 경계를 대원거리로 검사", (delta, blocked) => {
    const f = fixture(); const { draft } = f.build();
    const b = draft.beaches[0];
    f.put("input/station-zone-evidence.json", { stations: [{ stn_id: "99999", lat: b.coords.lat + delta, lon: b.coords.lng, status: "UNVERIFIED", metrics: { waveHeight: { live_state: "VALUE_PRESENT" } } }] });
    const results = checkDraft({ draft, coverageDir: f.options.coverageDir, regions: f.options.regions, quiet: true });
    const result = results.find((r) => r.name === "독립 검증 입력·구역 미검증 표시·자동 제외");
    expect(result.errors.some((e) => e.includes("20km 안 미검증 관측소"))).toBe(blocked);
  });
  it("C 파고부이 72시간 미수신은 바람에서 지연 후보로 세지 않되 실응답 값 있음이면 지연 후보로 판정함", () => {
    const f = fixture();
    const hours = Array.from({ length: 30 }, (_, i) => `20261020${String(i).padStart(2, "0")}`);
    f.put("input/out/stations.csv", "stn_id,name,tp,lat,lon,in_kma_buoy\n22500,조도,C,37.796618,128.917591,False\n22527,슬도,C,37.800000,128.920000,False\n");
    f.put("input/out/freshness/sea_obs_72h.csv", "req_tm,stn,wh,tw\n" + hours.map((h) => `${h},22500,1,20`).join("\n") + "\n");
    f.put("input/station-zone-evidence.json", {
      stations: [
        { stn_id: "22500", status: "VERIFIED", zone: "S1151200", metrics: { wind: { live_state: "MISSING", status: "UNVERIFIED" } } },
        { stn_id: "22527", status: "VERIFIED", zone: "S1151200", metrics: { wind: { live_state: "MISSING", status: "UNVERIFIED" } } },
      ],
    });
    const ctx = loadAssignContext(f.options.coverageDir);
    const absent = assignMetric(ctx, { lat: 37.796618, lng: 128.917591, seaZone: "S1151200", seaVerified: true }, "wind");
    expect(absent).toMatchObject({ state: "ABSENT", reason: "20km 안 후보가 모두 C 풍속계 없음·72h 미수신" });
    expect(slimMatrix([{ sea_basis: "", land_basis: "", station_excluded: "", station_basis: `wind[sea_obs]: 22500 조도(C) 0km / 22527 슬도(C) 0.4km → null(가까운 관측 없음: ${absent.reason})` }])[0].station_basis)
      .toContain("바람 null(C 풍속계 없음·72h 미수신)");

    f.put("input/station-zone-evidence.json", {
      stations: [
        { stn_id: "22500", status: "VERIFIED", zone: "S1151200", metrics: { wind: { live_state: "MISSING", status: "UNVERIFIED" } } },
        { stn_id: "22527", status: "VERIFIED", zone: "S1151200", metrics: { wind: { live_state: "VALUE_PRESENT", status: "VERIFIED" } } },
      ],
    });
    const ctxPresent = loadAssignContext(f.options.coverageDir);
    const undetermined = assignMetric(ctxPresent, { lat: 37.796618, lng: 128.917591, seaZone: "S1151200", seaVerified: true }, "wind");
    expect(undetermined.state).toBe("UNDETERMINED");
    expect(undetermined.reason).toContain("22527 슬도(C)");
  });
  it("response_check 문구를 저장본 sources 메타의 요청 시각·HTTP 상태에서 만들고 시각 불일치·깨진 시각·시각 누락은 거부함", () => {
    const f = fixture();
    const plan = f.build();
    expect(plan.matrix[0].response_check).toBe("실응답 저장본 재사용(2026-10-20T15:00:00Z, sea_obs·kma_buoy HTTP 200, 새 호출 없음)");
    expect(plan.files.get(join(f.root, "output/data/beach-coverage.csv"))).toContain("실응답 2026-10-20T15:00Z HTTP 200");

    for (const sources of [
      {
        sea_obs: { status: "RECEIVED", http_status: 200, request_url: "https://apihub.kma.go.kr/api/typ01/url/sea_obs.php?tm=202610210000&stn=0&help=0" },
        kma_buoy: { status: "RECEIVED", http_status: 200, request_url: "https://apihub.kma.go.kr/api/typ01/url/kma_buoy.php?tm=202610210100&stn=0&help=0" },
      },
      {
        sea_obs: { status: "RECEIVED", http_status: 200, request_url: "https://apihub.kma.go.kr/api/typ01/url/sea_obs.php?tm=202613210000&stn=0&help=0" },
        kma_buoy: { status: "RECEIVED", http_status: 200, request_url: "https://apihub.kma.go.kr/api/typ01/url/kma_buoy.php?tm=202613210000&stn=0&help=0" },
      },
      {
        sea_obs: { status: "RECEIVED", http_status: 200 },
        kma_buoy: { status: "RECEIVED", http_status: 200 },
      },
    ]) {
      f.put("input/responses/metric-matrix.json", { stations: [], sources });
      expect(f.build).toThrow(/요청 시각이 서로 다르거나 읽지 못함/);
    }
  });
  it("배정 지표가 보충 저장본에서 왔으면 그 행의 response_check에 보충 시각을 붙이고 출처를 못 찾으면 공개를 멈춤", () => {
    const f = fixture();
    const hours = Array.from({ length: 30 }, (_, i) => `20261020${String(i).padStart(2, "0")}`);
    f.put("input/out/stations.csv", "stn_id,name,tp,lat,lon,in_kma_buoy\n22471,토성,C,37.796618,128.917591,False\n");
    f.put("input/out/freshness/sea_obs_72h.csv", "req_tm,stn,wh,tw\n" + hours.map((h) => `${h},22471,1,20`).join("\n") + "\n");
    f.put("input/station-zone-evidence.json", {
      stations: [{
        stn_id: "22471", status: "VERIFIED", zone: "S1151200", lat: 37.796618, lon: 128.917591,
        boundary_source_url: "https://example.org/annex", boundary_rule_item: "고정 픽스처", checked_at_kst: "2026-10-22T10:00:00+09:00", basis: "고정 픽스처",
        metrics: { waveHeight: { live_state: "VALUE_PRESENT", status: "VERIFIED" }, waterTemp: { live_state: "VALUE_PRESENT", status: "VERIFIED" } },
      }],
    });
    // 파고·수온은 22471 배정, 나머지는 20km 안 부재
    const evidence = JSON.parse(readFileSync(join(f.root, "input/beach-zone-evidence.json"), "utf8"));
    for (const m of ["waveHeight", "waterTemp"]) delete evidence.beaches[0].station_absence[m];
    f.put("input/beach-zone-evidence.json", evidence);
    const url = (k, tm) => `https://apihub.kma.go.kr/api/typ01/url/${k}.php?tm=${tm}&stn=0&help=0`;
    const meta = (tm, n) => Object.fromEntries(["sea_obs", "kma_buoy"].map((k) => [k, { status: "RECEIVED", http_status: 200, request_url: url(k, tm), response_file: `responses/${k}-attempt-${n}.txt` }]));
    const matrix = (file, supplements) => ({
      sources: meta("202610210000", 1),
      supplements,
      stations: [{ stn_id: "22471", metrics: {
        waveHeight: { source: "sea_obs", state: "VALUE_PRESENT", response_file: file },
        waterTemp: { source: "sea_obs", state: "VALUE_PRESENT", response_file: "responses/sea_obs-attempt-1.txt" },
      } }],
    });
    f.put("input/responses/metric-matrix.json", matrix("responses/sea_obs-attempt-1.txt", [meta("202611131100", 2)]));
    expect(f.build().matrix[0].response_check).toBe("실응답 저장본 재사용(2026-10-20T15:00:00Z, sea_obs·kma_buoy HTTP 200, 새 호출 없음)");

    f.put("input/responses/metric-matrix.json", matrix("responses/sea_obs-attempt-2.txt", [meta("202611131100", 2)]));
    const plan = f.build();
    expect(plan.matrix[0].response_check).toBe("실응답 저장본 재사용(2026-10-20T15:00:00Z, sea_obs·kma_buoy HTTP 200, 새 호출 없음) + 보충 저장본(2026-11-13T02:00:00Z, sea_obs·kma_buoy HTTP 200)");
    expect(plan.files.get(join(f.root, "output/data/beach-coverage.csv"))).toContain("실응답 2026-10-20T15:00Z HTTP 200 + 보충 2026-11-13T02:00Z HTTP 200");

    // 보충 메타가 없거나(출처 모름) 요청 시각이 서로 다르면 행 칸이 비고 공개 파일을 쓰지 않음
    f.put("input/responses/metric-matrix.json", matrix("responses/sea_obs-attempt-2.txt", []));
    expect(f.build).toThrow(/실응답 저장본 출처 확인 안 됨/);
    const broken = meta("202611131100", 2);
    broken.kma_buoy.request_url = url("kma_buoy", "202611131200");
    f.put("input/responses/metric-matrix.json", matrix("responses/sea_obs-attempt-2.txt", [broken]));
    expect(f.build).toThrow(/실응답 저장본 출처 확인 안 됨/);
  });
});

describe("쓰기 없는 생성·최종 객체 검증", () => {
  it("import·검증·두 번 생성은 저장소와 임시 입력을 바꾸지 않고 쓰기는 명시적으로 실행함", () => {
    const f = fixture();
    const repoIds = readFileSync(new URL("../ids.json", import.meta.url));
    const before = fingerprint(f.root);
    const a = f.build(); const b = f.build();
    expect([...a.files]).toEqual([...b.files]);
    expect(fingerprint(f.root)).toBe(before);
    expect(readFileSync(new URL("../ids.json", import.meta.url))).toEqual(repoIds);
    expect(existsSync(join(f.root, "output"))).toBe(false);
    writeBuild(a);
    expect(existsSync(join(f.root, "output/ids.json"))).toBe(true);
    expect(readFileSync(f.options.idsInput, "utf8")).toContain('"ids":{}');
  });
  it("잘못된 초안은 ID 대장과 출력 폴더를 쓰지 않음", () => {
    const f = fixture();
    f.put("input/responses/metric-matrix.json", { stations: [] });
    const before = fingerprint(f.root);
    expect(f.build).toThrow(/실응답/);
    expect(fingerprint(f.root)).toBe(before);
  });
  it("출력 폴더만 지정해도 ID 대장과 공개 데이터 출력은 그 폴더 안에 생김", () => {
    const f = fixture();
    const { idsOutput, dataOutputDir, ...options } = f.options;
    const plan = buildBeaches(options);
    expect([...plan.files.keys()].every((p) => p.startsWith(join(f.root, "output/")))).toBe(true);
    expect(plan.files.has(join(f.root, "output/ids.json"))).toBe(true);
    expect(plan.files.has(join(f.root, "output/data/beaches/b0001.json"))).toBe(true);
  });
  it("수정한 영문명·활동·사진·CCTV와 수동 숨김을 보존함", () => {
    const f = fixture(); const prev = f.seed();
    Object.assign(prev, { name: { ...prev.name, en: "Edited English Beach" }, activities: ["swimming", "surfing"], photo: { url: "https://example.org/p.jpg", source: "공공누리 사진", license: "kogl-type1" }, cctv: { url: "https://example.org/cctv", source: "고정 CCTV" }, hidden: true });
    f.put("existing/beaches/b0001.json", prev);
    const plan = f.build();
    expect(JSON.parse(plan.files.get(join(f.root, "output/data/beaches/b0001.json")))).toEqual(prev);
    expect(plan.files.get(join(f.root, "output/data/beach-coverage.csv"))).toContain("gangmun,true,");
  });
  it("좌표 보정표는 수집본 raw가 같을 때만 공식 출처 좌표로 채우고 출처를 남김", () => {
    const f = fixture([{ ...source("송전", "양양군"), lat: "", lon: "" }]);
    const plan = f.build();
    expect(JSON.parse(plan.files.get(join(f.root, "output/data/beaches/b0001.json"))).coords).toEqual({ lat: 38.092625, lng: 128.661116 });
    expect(plan.draft.beaches[0]._draft.coordsSource).toContain("TourAPI");
    expect(plan.files.get(join(f.root, "output/data/beach-coverage.csv"))).toContain("한국관광공사 TourAPI");
    // 다시 수집한 원자료에 좌표가 생기면 보정표가 덮지 않고 중단
    expect(fixture([source("송전", "양양군")]).build).toThrow(/좌표 보정표 raw와 수집본 좌표 다름/);
  });
  it("판정 입력 좌표가 생성 좌표와 다르면(보정표만 고치고 재판정 안 함) 중단함", () => {
    const f = fixture();
    const evidence = JSON.parse(readFileSync(join(f.root, "input/beach-zone-evidence.json"), "utf8"));
    evidence.beaches[0].land_proof = { coords: { lat: 37.7, lon: 128.9 } };
    f.put("input/beach-zone-evidence.json", evidence);
    expect(f.build).toThrow(/spatial-judge 다시 실행/);
  });
  it("beach-meta.json의 수동 별칭(manualAliases)을 보존하고 생성 별칭 삭제·공백·중복·공식 이름을 정리함", () => {
    expect(
      preserveManualAliases(["강문"], { aliases: ["강문"], manualAliases: [" 강릉 강문 ", "강릉 강문", " 강문해수욕장 "] }, "강문해수욕장", "b0001"),
    ).toEqual({ aliases: ["강문", "강릉 강문"], manualAliases: ["강릉 강문"] });

    // NAMES/이전 생성 별칭에서 빠진 값은 수동 별칭이 아니면 다음 생성 때 사라짐
    expect(
      preserveManualAliases(["강문"], { aliases: ["강문", "옛생성별칭"], manualAliases: ["강릉 강문"] }, "강문해수욕장", "b0001"),
    ).toEqual({ aliases: ["강문", "강릉 강문"], manualAliases: ["강릉 강문"] });
    const f = fixture(); f.seed();
    f.put("existing/beach-meta.json", { beaches: { b0001: { aliases: ["강문", "옛생성별칭"], manualAliases: [" 강릉 강문 ", "강문해수욕장"] } } });
    const plan1 = f.build();
    const meta1 = JSON.parse(plan1.files.get(join(f.root, "output/data/beach-meta.json")));
    expect(meta1.beaches.b0001.aliases).toEqual(["강문", "강릉 강문"]);
    expect(meta1.beaches.b0001.manualAliases).toEqual(["강릉 강문"]);

    // 멱등성: 같은 입력과 생성된 meta로 다시 빌드해도 결과가 동일함
    f.put("existing/beach-meta.json", meta1);
    const plan2 = f.build();
    expect(plan2.files.get(join(f.root, "output/data/beach-meta.json"))).toBe(plan1.files.get(join(f.root, "output/data/beach-meta.json")));
  });
  it("beach-meta.json이 손상되었거나 별칭 형식이 잘못되면 오류로 중단함", () => {
    expect(() => preserveManualAliases(["강문"], { aliases: "강문" }, "강문해수욕장", "b0001")).toThrow(/b0001.*aliases 형식 오류/);
    expect(() => preserveManualAliases(["강문"], { manualAliases: ["", "강릉 강문"] }, "강문해수욕장", "b0001")).toThrow(/b0001.*manualAliases 형식 오류/);
    expect(() => preserveManualAliases(["강문"], { manualAliases: [123] }, "강문해수욕장", "b0001")).toThrow(/b0001.*manualAliases 형식 오류/);
    expect(() => preserveManualAliases(["강문"], "bad", "강문해수욕장", "b0001")).toThrow(/b0001.*항목 형식 오류/);

    const f = fixture(); f.seed();
    f.put("existing/beach-meta.json", "{invalid-json");
    expect(f.build).toThrow(/beach-meta\.json 파싱 실패/);
  });
  it("신규 해변에는 수영·null 사진·null CCTV·숨김 false 기본값을 사용함", () => {
    const f = fixture(); const b = f.build().draft.beaches[0];
    expect(b).toMatchObject({ name: { en: "Gangmun Beach" }, activities: ["swimming"], photo: null, cctv: null, hidden: false });
  });
  it.each([ ["activities", null], ["activities", ["snorkeling"]], ["photo", { url: "http://example.org/p", source: "x", license: "kogl-type1" }], ["cctv", { url: "http://example.org/c", source: "x" }], ["hidden", null], ["name", { ko: "강문해수욕장", en: "" }] ])("잘못된 보존값 %s는 최종 계약에서 거부하고 출력하지 않음", (key, value) => {
    const f = fixture(); const prev = f.seed(); prev[key] = value;
    f.put("existing/beaches/b0001.json", prev);
    const before = fingerprint(f.root);
    expect(f.build).toThrow(/최종 Beach 계약/);
    expect(fingerprint(f.root)).toBe(before);
  });
});

describe("ID와 slug 사전검증", () => {
  it("JSON 없는 자동 제외 b0092 일광·b0093 임랑 ID 교환도 쓰기 전에 거부함", () => {
    const sources = [source("일광", "기장군", "부산"), source("임랑", "기장군", "부산")];
    const f = fixture(sources);
    f.put("ids-input.json", { ids: { [idKey(sources[0])]: "b0092", [idKey(sources[1])]: "b0093" } });
    const evidencePath = join(f.root, "input/beach-zone-evidence.json");
    const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
    // 지정 목록 밖 사유만으로는 제외되지 않으므로(BRD-73) L1 미검증 사유를 함께 둠
    for (const e of evidence.beaches) {
      Object.assign(e, { land_status: "UNVERIFIED", land_zone: "" });
      e.release_exclusion = { items: [{ type: "L1_OVER_100M", reason: "자동 제외 고정 픽스처" }, { type: "NOT_DESIGNATED_2026", reason: "자동 제외 고정 픽스처" }] };
    }
    f.put("input/beach-zone-evidence.json", evidence);
    const initial = f.build();
    expect(initial.draft.beaches).toEqual([]);
    expect([...initial.files.keys()].some((p) => /\/beaches\/b009[23]\.json$/.test(p))).toBe(false);
    f.put("existing/beach-coverage.csv", initial.files.get(join(f.root, "output/data/beach-coverage.csv")));
    expect(f.build().matrix.map((r) => r.id)).toEqual(["b0092", "b0093"]);
    f.put("ids-input.json", { ids: { [idKey(sources[0])]: "b0093", [idKey(sources[1])]: "b0092" } });
    const before = fingerprint(f.root);
    expect(f.build).toThrow(/ID 대장·원자료 정체성 불일치/);
    expect(fingerprint(f.root)).toBe(before);
    expect(existsSync(join(f.root, "output"))).toBe(false);
  });
  it("동명 해변끼리 대장 ID를 맞바꾸면 정체성 불일치로 중단하고 파일을 쓰지 않음", () => {
    const sources = [source("송정"), source("송정", "해운대구", "부산")];
    const f = fixture(sources);
    const initial = f.build();
    for (const id of ["b0001", "b0002"])
      f.put(`existing/beaches/${id}.json`, initial.files.get(join(f.root, `output/data/beaches/${id}.json`)));
    f.put("existing/beach-coverage.csv", initial.files.get(join(f.root, "output/data/beach-coverage.csv")));
    f.put("ids-input.json", { ids: { [idKey(sources[0])]: "b0001", [idKey(sources[1])]: "b0002" } });
    expect(f.build().draft.beaches.map((b) => b.slug)).toEqual(["gangneung-songjeong", "haeundae-songjeong"]);
    f.put("ids-input.json", { ids: { [idKey(sources[0])]: "b0002", [idKey(sources[1])]: "b0001" } });
    const before = fingerprint(f.root);
    expect(f.build).toThrow(/ID 대장·원자료 정체성 불일치/);
    expect(fingerprint(f.root)).toBe(before);
    expect(existsSync(join(f.root, "output"))).toBe(false);
  });
  it("새 동명 해변은 시군 접두사, 기존 공개 slug는 그대로 유지함", () => {
    const f = fixture([source("송정"), source("송정", "해운대구", "부산")]);
    const old = f.seed(); old.slug = "songjeong"; f.put("existing/beaches/b0001.json", old);
    const bs = f.build().draft.beaches;
    expect(bs.map((b) => b.slug)).toEqual(["songjeong", "haeundae-songjeong"]);
  });
  it("숨김 slug 충돌과 신규끼리의 로마자 충돌은 쓰기 전에 실패함", () => {
    const f = fixture([source("강문"), source("경포")]);
    const old = f.seed(); old.slug = "gyeongpo"; old.hidden = true; f.put("existing/beaches/b0001.json", old);
    expect(f.build).toThrow(/slug 재사용 금지/);
    const owners = new Map();
    reserveSlug(owners, "same-romanization", "b0001");
    expect(() => reserveSlug(owners, "same-romanization", "b0002")).toThrow(/새 규칙 없이 생성 중단/);
  });
  it("대장 중복·없는 ID·파일명 불일치·원자료 이름 변경을 거부함", () => {
    const src = source(); const ids = { ids: { [idKey(src)]: "b0001" } };
    expect(() => validateIdentity({ ids: { a: "b0001", b: "b0001" } }, [], [src])).toThrow(/ID 대장 중복/);
    expect(() => validateIdentity(ids, [{ file: "b0002.json", beach: { id: "b0001", slug: "a" } }], [src])).toThrow(/파일 이름/);
    expect(() => validateIdentity(ids, [{ file: "b0002.json", beach: { id: "b0002", slug: "a" } }], [src])).toThrow(/대장·기존 파일/);
    expect(() => validateIdentity(ids, [], [source("새 이름")])).toThrow(/사라졌거나 이름이 바뀜/);
  });
  it("같은 ID의 한국어 이름 변경은 명확히 중단함", () => {
    expect(() => preserveManual({ id: "b0001", name: { ko: "새 이름" } }, { name: { ko: "옛 이름" } })).toThrow(/같은 ID 이름 변경/);
  });
  it("원자료에서 기존 해변이 사라지면 숨기지 않고 전체 중단함", () => {
    const f = fixture(); f.seed();
    f.put("input/out/beaches.csv", "sido_nm,gugun_nm,sta_nm,lat,lon\n");
    const before = fingerprint(f.root);
    expect(f.build).toThrow(/자동 숨김·이름 변경 대응 없이 생성 중단/);
    expect(fingerprint(f.root)).toBe(before);
  });
});

it("매트릭스 hidden과 JSON이 다르거나 칸이 없으면 실패함", () => {
  const f = fixture(); const plan = f.build();
  const beach = JSON.parse(plan.files.get(join(f.root, "output/data/beaches/b0001.json")));
  const meta = JSON.parse(plan.files.get(join(f.root, "output/data/beach-meta.json")));
  expect(validateCoverage({ beaches: [beach], matrix: [{ ...plan.matrix[0], hidden: "true" }], meta }).join()).toContain("hidden 불일치");
  expect(validateCoverage({ beaches: [beach], matrix: [plan.matrix[0]], meta }).join()).toContain("hidden 불일치");
});

it("check:coverage CLI가 최종 출력에서 성공하고 hidden 불일치에서는 실패함", () => {
  const f = fixture();
  writeBuild(f.build());
  const script = fileURLToPath(new URL("../../../packages/contracts/scripts/check-coverage.mjs", import.meta.url));
  const run = () => spawnSync(process.execPath, [script, join(f.root, "output/data")], { encoding: "utf8" });
  const ok = run();
  expect(ok.status, ok.stderr).toBe(0);
  expect(ok.stdout).toContain("매트릭스 검사 통과");
  const csv = readFileSync(join(f.root, "output/data/beach-coverage.csv"), "utf8");
  f.put("output/data/beach-coverage.csv", csv.replace("gangmun,false,", "gangmun,true,"));
  const bad = run();
  expect(bad.status).toBe(1);
  expect(bad.stderr).toContain("hidden 불일치");
});

describe("2026 지정 목록 밖 해변(BRD-73)", () => {
  const notDesignated = (f) => {
    const path = join(f.root, "input/beach-zone-evidence.json");
    const evidence = JSON.parse(readFileSync(path, "utf8"));
    for (const e of evidence.beaches) {
      e.release_exclusion = { items: [{ type: "NOT_DESIGNATED_2026", reason: "지정 목록 밖 고정 픽스처" }] };
      e.official_address_2026 = { basis: "공식 현황 미연결 고정 픽스처" };
    }
    f.put("input/beach-zone-evidence.json", evidence);
  };
  it("지정 목록 밖 사유만 있으면 '○○해변'·undesignated_beach로 공개하고 운영 기간은 null", () => {
    const f = fixture(); notDesignated(f);
    const plan = f.build();
    expect(plan.draft.beaches[0]).toMatchObject({ kind: "undesignated_beach", name: { ko: "강문해변", en: "Gangmun Beach" }, hidden: false });
    expect(plan.matrix[0]).toMatchObject({ stage: "SOURCE_CANDIDATE", exclusion: "" });
    const meta = JSON.parse(plan.files.get(join(f.root, "output/data/beach-meta.json")));
    expect(meta.beaches.b0001).toMatchObject({ aliases: ["강문", "강문해수욕장"], season: { 2026: null } });
  });
  it("지정 해수욕장은 그대로 beach·'○○해수욕장'", () => {
    expect(fixture().build().draft.beaches[0]).toMatchObject({ kind: "beach", name: { ko: "강문해수욕장" } });
  });
  it("장소 종류가 근거와 다르면 초안 검사가 실패함", () => {
    const f = fixture(); notDesignated(f);
    const { draft } = f.build();
    draft.beaches[0].kind = "beach";
    const results = checkDraft({ draft, coverageDir: f.options.coverageDir, regions: f.options.regions, quiet: true });
    expect(results.flatMap((r) => r.errors).join("\n")).toMatch(/b0001: 장소 종류가 지정 목록 연결 결과와 다름\(beach, 근거 undesignated_beach\)/);
  });
});
