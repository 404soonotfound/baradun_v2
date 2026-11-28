// 운영자 로그인 고정값 (BRD-148·172, 결정 기록 D16-A3·A4·A5·E1, 아키텍처 18.2)

// 세션 시간: 활동 없이 60분이면 로그아웃, 최초 인증 8시간이 되면 연장 없이 다시 로그인, 둘 다 2분 전 경고
// access token(15분)은 만료 1분 전에 refresh token(회전)으로 갱신함
export const SESSION = {
  idleMs: 60 * 60 * 1000,
  maxMs: 8 * 60 * 60 * 1000,
  warnBeforeMs: 2 * 60 * 1000,
  refreshEarlyMs: 60 * 1000,
} as const;

// Cognito 사용자 풀 공개 엔드포인트(서울). 운영자 사이트 CSP connect-src와 같음(infra/lib/admin/admin-site.ts)
export const COGNITO_REGION = "ap-northeast-2";
export const COGNITO_ENDPOINT = `https://cognito-idp.${COGNITO_REGION}.amazonaws.com/`;

// 비밀번호 규칙 안내(D16-A4). 실제 검사는 Cognito 풀 정책이 함(infra operator-auth.ts)
export const PASSWORD_RULE = { minLength: 12, reuseBlocked: 5 } as const;

// 운영 API 토큰 헤더. services/src/admin/policy.ts ACCESS_TOKEN_HEADER와 같음
export const ACCESS_TOKEN_HEADER = "x-baradun-access-token";

// 탭 사이 로그인 채널 이름. 로그아웃 신호, 새 탭 넘겨받기, 갱신 토큰·활동 시각 나누기(결정 기록 D17-9)
export const LOGOUT_CHANNEL = "baradun-admin-auth";
// 새로고침해도 로그인을 잇는 이 탭의 저장 키(sessionStorage). refresh token·최초 인증·활동 시각만(결정 기록 D17-11)
export const SESSION_STORE_KEY = "baradun-admin-session";
// 탭 사이 토큰 갱신 잠금 이름(Web Locks). refresh token 회전 유예가 0초라 한 탭씩 갱신
export const REFRESH_LOCK = "baradun-admin-refresh";
// 갱신 잠금을 기다리는 최대 시간. Cognito 호출 시간 제한(COGNITO_TIMEOUT_MS)·실패 뒤 기다림(1.5초)보다 길게
export const REFRESH_LOCK_WAIT_MS = 30_000;
// Cognito 호출 하나의 시간 제한. 응답이 없으면 네트워크 오류로 다룸(갱신 잠금을 오래 쥐지 않게)
export const COGNITO_TIMEOUT_MS = 15_000;
// 패스키 추가는 최근 로그인한 세션에서만(GH-572 자체 리뷰). 패스키는 비밀번호·인증 앱 없이 들어오는 수단이라
// 자리를 비운 화면에서 다른 사람이 자기 패스키를 더하지 못하게 함. 최초 인증 시각(auth_time) 기준 10분
// 훔친 토큰으로 Cognito를 직접 부르는 경우는 막지 못함(Cognito가 등록 때 최근 인증을 요구하지 않음, infra/README '패스키')
export const PASSKEY_ADD_RECENT_AUTH_MS = 10 * 60 * 1000;
