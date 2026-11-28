import {
  callCognito,
  CognitoError,
  type AuthenticationResult,
  type Fetcher,
} from "./cognito-api";
import { PASSKEY_ADD_RECENT_AUTH_MS } from "./policy";
import type { Tokens } from "./srp";
import {
  assertionToJson,
  creationOptionsFromJson,
  passkeySupported,
  registrationToJson,
  requestOptionsFromJson,
  type CreationOptionsJson,
  type RequestOptionsJson,
} from "./webauthn";

// 운영자 패스키 로그인·등록 (GH-572). Cognito 공개 API 직접 부르기(결정 기록 D17-1, SRP가 필요 없는 호출)
// - 로그인: USER_AUTH(PREFERRED_CHALLENGE=WEB_AUTHN) → 브라우저 패스키 확인 → WEB_AUTHN 응답 → 토큰
//   운영자 풀은 MFA 필수이고 사용자 확인 패스키를 MFA로 인정함(WebAuthnFactorConfiguration=MULTI_FACTOR_WITH_USER_VERIFICATION)
//   2026-11-29 임시 풀 실증: 인증 앱 코드를 다시 묻지 않고 토큰이 옴, 사용자 확인 없는 패스키·다른 출처·다른 RP ID는 거부
// - 등록·목록·삭제: 로그인한 운영자의 access token으로만(관리자용 패스키 API는 없음)
// - 요청·응답 본문(토큰·서명)은 로그에 남기지 않음

// 테스트에서 브라우저 패스키 창을 바꿔 끼움
export type CredentialGetter = (
  options: PublicKeyCredentialRequestOptions,
) => Promise<PublicKeyCredential>;
export type CredentialCreator = (
  options: PublicKeyCredentialCreationOptions,
) => Promise<PublicKeyCredential>;

function unsupported(): never {
  throw new CognitoError("PasskeyUnsupported", "passkey unsupported");
}

const browserGet: CredentialGetter = async (publicKey) => {
  if (!passkeySupported()) unsupported();
  const credential = await navigator.credentials.get({ publicKey });
  if (!credential) throw new DOMException("no credential", "NotAllowedError");
  return credential as PublicKeyCredential;
};

const browserCreate: CredentialCreator = async (publicKey) => {
  if (!passkeySupported()) unsupported();
  const credential = await navigator.credentials.create({ publicKey });
  if (!credential) throw new DOMException("no credential", "NotAllowedError");
  return credential as PublicKeyCredential;
};

interface ChallengeResponse {
  readonly ChallengeName?: string;
  readonly Session?: string;
  readonly ChallengeParameters?: Record<string, string>;
  readonly AuthenticationResult?: AuthenticationResult;
}

function tokensOf(result: AuthenticationResult | undefined): Tokens {
  if (!result?.AccessToken || !result.IdToken || !result.RefreshToken) {
    throw new CognitoError("InvalidResponse", "no tokens");
  }
  return {
    accessToken: result.AccessToken,
    idToken: result.IdToken,
    refreshToken: result.RefreshToken,
  };
}

export async function signInWithPasskey(
  clientId: string,
  email: string,
  get: CredentialGetter = browserGet,
  fetcher?: Fetcher,
): Promise<Tokens> {
  // 브라우저가 패스키를 못 쓰면 Cognito에 로그인 시작을 보내지 않음(남는 챌린지 세션 없게)
  if (get === browserGet && !passkeySupported()) unsupported();
  const start = await callCognito<ChallengeResponse>(
    "InitiateAuth",
    {
      ClientId: clientId,
      AuthFlow: "USER_AUTH",
      AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: "WEB_AUTHN" },
    },
    fetcher,
  );
  const raw = start.ChallengeParameters?.CREDENTIAL_REQUEST_OPTIONS;
  // 등록한 패스키가 없으면 다른 챌린지(비밀번호 등)가 옴. 계정이 있는지 드러내지 않게 '취소'와 같은 사유로 다룸
  if (start.ChallengeName !== "WEB_AUTHN" || !start.Session || !raw) {
    throw new CognitoError("NoPasskeyChallenge", "no passkey challenge");
  }
  let options: RequestOptionsJson;
  try {
    options = JSON.parse(raw) as RequestOptionsJson;
  } catch {
    throw new CognitoError("InvalidResponse", "bad request options");
  }
  const credential = await get(requestOptionsFromJson(options));
  const result = await callCognito<ChallengeResponse>(
    "RespondToAuthChallenge",
    {
      ClientId: clientId,
      ChallengeName: "WEB_AUTHN",
      Session: start.Session,
      ChallengeResponses: {
        USERNAME: start.ChallengeParameters?.USERNAME ?? email,
        CREDENTIAL: JSON.stringify(assertionToJson(credential)),
      },
    },
    fetcher,
  );
  return tokensOf(result.AuthenticationResult);
}

export async function registerPasskey(
  accessToken: string,
  create: CredentialCreator = browserCreate,
  fetcher?: Fetcher,
): Promise<void> {
  if (create === browserCreate && !passkeySupported()) unsupported();
  const start = await callCognito<{
    CredentialCreationOptions?: CreationOptionsJson;
  }>("StartWebAuthnRegistration", { AccessToken: accessToken }, fetcher);
  if (!start.CredentialCreationOptions) {
    throw new CognitoError("InvalidResponse", "no creation options");
  }
  const credential = await create(
    creationOptionsFromJson(start.CredentialCreationOptions),
  );
  await callCognito(
    "CompleteWebAuthnRegistration",
    { AccessToken: accessToken, Credential: registrationToJson(credential) },
    fetcher,
  );
}

// 패스키를 더할 만큼 최근에 로그인했는지. 시계가 거꾸로 가 있으면(미래 시각) 최근으로 보지 않음
export function recentlySignedIn(
  authTimeMs: number,
  nowMs: number,
  windowMs: number = PASSKEY_ADD_RECENT_AUTH_MS,
): boolean {
  const elapsed = nowMs - authTimeMs;
  return elapsed >= 0 && elapsed <= windowMs;
}

export interface Passkey {
  readonly id: string;
  // 브라우저·기기가 알려 준 이름(예: iCloud 키체인). 없으면 null
  readonly name: string | null;
  readonly createdAtMs: number | null;
}

interface CredentialItem {
  readonly CredentialId?: string;
  readonly FriendlyCredentialName?: string;
  readonly CreatedAt?: number | string;
}

function createdAtMs(value: number | string | undefined): number | null {
  if (typeof value === "number") return value * 1000; // AWS JSON 1.1 시각은 초
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

// 한 사람의 패스키는 많지 않음. 페이지가 이어져도 5쪽(100개)에서 멈춤
const LIST_PAGE = 20;
const LIST_MAX_PAGES = 5;

export async function listPasskeys(
  accessToken: string,
  fetcher?: Fetcher,
): Promise<Passkey[]> {
  const items: Passkey[] = [];
  let next: string | undefined;
  for (let page = 0; page < LIST_MAX_PAGES; page += 1) {
    const result = await callCognito<{
      Credentials?: CredentialItem[];
      NextToken?: string;
    }>(
      "ListWebAuthnCredentials",
      {
        AccessToken: accessToken,
        MaxResults: LIST_PAGE,
        ...(next ? { NextToken: next } : {}),
      },
      fetcher,
    );
    for (const c of result.Credentials ?? []) {
      if (!c.CredentialId) continue;
      items.push({
        id: c.CredentialId,
        name: c.FriendlyCredentialName?.trim() || null,
        createdAtMs: createdAtMs(c.CreatedAt),
      });
    }
    next = result.NextToken;
    if (!next) break;
  }
  return items;
}

export async function deletePasskey(
  accessToken: string,
  credentialId: string,
  fetcher?: Fetcher,
): Promise<void> {
  await callCognito(
    "DeleteWebAuthnCredential",
    { AccessToken: accessToken, CredentialId: credentialId },
    fetcher,
  );
}
