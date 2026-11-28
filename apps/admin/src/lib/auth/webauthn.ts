// 패스키(WebAuthn) 브라우저 쪽 변환 (GH-572)
// Cognito는 등록·로그인 옵션을 JSON(base64url 문자열)으로 주고, 결과도 JSON으로 받음
// 브라우저 API는 ArrayBuffer를 쓰므로 그 사이를 바꿈. parse*FromJSON·toJSON이 없는 브라우저도 있어 직접 바꿈
// 키·서명은 브라우저(기기)가 만들고, 이 코드는 모양만 바꿈

export interface CredentialDescriptorJson {
  readonly id: string;
  readonly type: string;
  readonly transports?: readonly string[];
}

export interface CreationOptionsJson {
  readonly challenge: string;
  readonly rp: { readonly id?: string; readonly name: string };
  readonly user: {
    readonly id: string;
    readonly name: string;
    readonly displayName: string;
  };
  readonly pubKeyCredParams: readonly { type: string; alg: number }[];
  readonly timeout?: number;
  readonly excludeCredentials?: readonly CredentialDescriptorJson[];
  readonly authenticatorSelection?: AuthenticatorSelectionCriteria;
  readonly attestation?: string;
  readonly extensions?: Record<string, unknown>;
}

export interface RequestOptionsJson {
  readonly challenge: string;
  readonly rpId?: string;
  readonly timeout?: number;
  readonly allowCredentials?: readonly CredentialDescriptorJson[];
  readonly userVerification?: string;
  readonly extensions?: Record<string, unknown>;
}

export function toBase64Url(buffer: ArrayBuffer | ArrayBufferView): string {
  // instanceof ArrayBuffer는 다른 realm(iframe·시험 환경)의 버퍼를 놓치므로 isView로 가름
  const bytes = ArrayBuffer.isView(buffer)
    ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new Uint8Array(buffer);
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const text = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes.buffer;
}

function descriptor(
  d: CredentialDescriptorJson,
): PublicKeyCredentialDescriptor {
  return {
    id: fromBase64Url(d.id),
    type: d.type as PublicKeyCredentialType,
    ...(d.transports
      ? { transports: d.transports as AuthenticatorTransport[] }
      : {}),
  };
}

export function creationOptionsFromJson(
  json: CreationOptionsJson,
): PublicKeyCredentialCreationOptions {
  return {
    challenge: fromBase64Url(json.challenge),
    rp: json.rp,
    user: { ...json.user, id: fromBase64Url(json.user.id) },
    pubKeyCredParams: json.pubKeyCredParams.map((p) => ({
      type: p.type as PublicKeyCredentialType,
      alg: p.alg,
    })),
    ...(json.timeout !== undefined ? { timeout: json.timeout } : {}),
    excludeCredentials: (json.excludeCredentials ?? []).map(descriptor),
    ...(json.authenticatorSelection
      ? { authenticatorSelection: json.authenticatorSelection }
      : {}),
    ...(json.attestation
      ? { attestation: json.attestation as AttestationConveyancePreference }
      : {}),
    ...(json.extensions
      ? {
          extensions: json.extensions as AuthenticationExtensionsClientInputs,
        }
      : {}),
  };
}

export function requestOptionsFromJson(
  json: RequestOptionsJson,
): PublicKeyCredentialRequestOptions {
  return {
    challenge: fromBase64Url(json.challenge),
    ...(json.rpId ? { rpId: json.rpId } : {}),
    ...(json.timeout !== undefined ? { timeout: json.timeout } : {}),
    allowCredentials: (json.allowCredentials ?? []).map(descriptor),
    ...(json.userVerification
      ? {
          userVerification:
            json.userVerification as UserVerificationRequirement,
        }
      : {}),
    ...(json.extensions
      ? {
          extensions: json.extensions as AuthenticationExtensionsClientInputs,
        }
      : {}),
  };
}

// 등록 결과(attestation) → Cognito CompleteWebAuthnRegistration의 Credential
export function registrationToJson(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAttestationResponse;
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      attestationObject: toBase64Url(response.attestationObject),
      transports:
        typeof response.getTransports === "function"
          ? response.getTransports()
          : [],
    },
  };
}

// 로그인 결과(assertion) → Cognito RespondToAuthChallenge(WEB_AUTHN)의 CREDENTIAL
export function assertionToJson(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    clientExtensionResults: credential.getClientExtensionResults(),
    response: {
      clientDataJSON: toBase64Url(response.clientDataJSON),
      authenticatorData: toBase64Url(response.authenticatorData),
      signature: toBase64Url(response.signature),
      userHandle: response.userHandle ? toBase64Url(response.userHandle) : null,
    },
  };
}

// 이 브라우저가 패스키 API를 갖고 있는지. 기기에 생체 인증이 있는지는 브라우저가 등록·로그인 때 직접 물음
export function passkeySupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential === "function" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function"
  );
}

// 브라우저·Cognito 패스키 오류 → 화면 사유
// - cancelled: 사용자가 취소, 시간 초과, 이 기기에 맞는 패스키 없음(브라우저가 셋을 구분해 알려 주지 않음)
// - exists: 이 기기(인증기)에 이미 등록한 패스키가 있음
// - unavailable: 이 주소(RP ID)·풀 설정으로는 패스키를 쓸 수 없음
// - unsupported: 브라우저가 패스키를 지원하지 않음
// 그 밖(네트워크·요청 한도·세션 만료 등)은 null → 호출한 곳이 authFailureOf로 나눔
// - authenticator: 브라우저는 되지만 이 기기·보안 키(인증기)를 Cognito가 받지 않음
export type PasskeyFailure =
  "cancelled" | "exists" | "unavailable" | "unsupported" | "authenticator";

// 주소(RP ID·출처)·풀 설정 때문에 이 주소에서 패스키를 쓸 수 없다는 Cognito 오류만
const UNAVAILABLE_CODES = new Set([
  "WebAuthnOriginNotAllowedException",
  "WebAuthnRelyingPartyMismatchException",
  "WebAuthnClientMismatchException",
  "WebAuthnNotEnabledException",
  "WebAuthnConfigurationMissingException",
]);

export function passkeyFailureOf(error: unknown): PasskeyFailure | null {
  if (typeof error !== "object" || error === null) return null;
  const name = String((error as { name?: unknown }).name ?? "");
  const code = String((error as { code?: unknown }).code ?? "");
  if (code === "NoPasskeyChallenge") return "cancelled";
  if (code === "PasskeyUnsupported") return "unsupported";
  // 등록 챌린지가 만료되거나 없음(확인 창을 오래 둠) → 시간 초과로 안내
  if (code === "WebAuthnChallengeNotFoundException") return "cancelled";
  if (code === "WebAuthnCredentialNotSupportedException")
    return "authenticator";
  if (UNAVAILABLE_CODES.has(code)) return "unavailable";
  switch (name) {
    case "NotAllowedError":
    case "AbortError":
      return "cancelled";
    case "InvalidStateError":
      return "exists";
    case "SecurityError":
      return "unavailable";
    case "NotSupportedError":
      return "unsupported";
    default:
      return null;
  }
}
