import { describe, expect, it } from "vitest";
import {
  assertionToJson,
  creationOptionsFromJson,
  fromBase64Url,
  passkeyFailureOf,
  registrationToJson,
  requestOptionsFromJson,
  toBase64Url,
} from "./webauthn";

// 패스키 JSON ↔ 브라우저 값 변환 (GH-572)

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

describe("base64url", () => {
  it("패딩 없이 바꾸고 되돌린다", () => {
    const raw = bytes(0xfb, 0xff, 0x00, 0x10);
    const text = toBase64Url(raw);
    expect(text).toBe("-_8AEA");
    expect(new Uint8Array(fromBase64Url(text))).toEqual(new Uint8Array(raw));
  });

  it("길이가 4의 배수가 아닌 값도 읽는다", () => {
    expect(new Uint8Array(fromBase64Url("AQ"))).toEqual(new Uint8Array([1]));
  });
});

describe("옵션 변환", () => {
  it("등록 옵션의 challenge·user.id·제외 목록을 바이트로 바꾼다", () => {
    const options = creationOptionsFromJson({
      challenge: "AQID",
      rp: { id: "admin.baradun.app", name: "admin.baradun.app" },
      user: { id: "BAU", name: "ops@example.test", displayName: "ops" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      excludeCredentials: [
        { id: "Bgc", type: "public-key", transports: ["internal"] },
      ],
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required",
      },
    });
    expect(new Uint8Array(options.challenge as ArrayBuffer)).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(new Uint8Array(options.user.id as ArrayBuffer)).toEqual(
      new Uint8Array([4, 5]),
    );
    expect(options.rp.id).toBe("admin.baradun.app");
    expect(options.excludeCredentials?.[0]?.transports).toEqual(["internal"]);
    expect(options.authenticatorSelection?.userVerification).toBe("required");
  });

  it("로그인 옵션의 RP ID·사용자 확인 요구를 그대로 넘긴다", () => {
    const options = requestOptionsFromJson({
      challenge: "AQID",
      rpId: "admin.baradun.app",
      userVerification: "required",
      allowCredentials: [{ id: "Bgc", type: "public-key" }],
    });
    expect(options.rpId).toBe("admin.baradun.app");
    expect(options.userVerification).toBe("required");
    expect(options.allowCredentials).toHaveLength(1);
  });
});

describe("결과 변환", () => {
  const base = {
    id: "Bgc",
    rawId: bytes(6, 7),
    type: "public-key",
    authenticatorAttachment: "platform",
    getClientExtensionResults: () => ({}),
  };

  it("등록 결과를 Cognito가 받는 모양으로 바꾼다", () => {
    const json = registrationToJson({
      ...base,
      response: {
        clientDataJSON: bytes(1),
        attestationObject: bytes(2),
        getTransports: () => ["internal", "hybrid"],
      },
    } as unknown as PublicKeyCredential);
    expect(json).toEqual({
      id: "Bgc",
      rawId: "Bgc",
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: "AQ",
        attestationObject: "Ag",
        transports: ["internal", "hybrid"],
      },
    });
  });

  it("로그인 결과의 userHandle이 없으면 null로 보낸다", () => {
    const json = assertionToJson({
      ...base,
      response: {
        clientDataJSON: bytes(1),
        authenticatorData: bytes(2),
        signature: bytes(3),
        userHandle: null,
      },
    } as unknown as PublicKeyCredential);
    expect(json.response).toEqual({
      clientDataJSON: "AQ",
      authenticatorData: "Ag",
      signature: "Aw",
      userHandle: null,
    });
  });
});

describe("오류 분류", () => {
  it.each([
    [new DOMException("x", "NotAllowedError"), "cancelled"],
    [new DOMException("x", "AbortError"), "cancelled"],
    [new DOMException("x", "InvalidStateError"), "exists"],
    [new DOMException("x", "SecurityError"), "unavailable"],
    [new DOMException("x", "NotSupportedError"), "unsupported"],
    [{ code: "NoPasskeyChallenge" }, "cancelled"],
    [{ code: "PasskeyUnsupported" }, "unsupported"],
    [{ code: "WebAuthnChallengeNotFoundException" }, "cancelled"],
    [{ code: "WebAuthnOriginNotAllowedException" }, "unavailable"],
    [{ code: "WebAuthnRelyingPartyMismatchException" }, "unavailable"],
    [{ code: "WebAuthnNotEnabledException" }, "unavailable"],
    [{ code: "WebAuthnCredentialNotSupportedException" }, "authenticator"],
    // 모르는 WebAuthn 오류를 주소 문제로 단정하지 않음(알 수 없는 오류로 안내)
    [{ code: "WebAuthnSomethingNewException" }, null],
  ])("%o → %s", (error, expected) => {
    expect(passkeyFailureOf(error)).toBe(expected);
  });

  it("네트워크·잠금 같은 오류는 패스키 사유로 나누지 않는다", () => {
    expect(passkeyFailureOf({ code: "NetworkError" })).toBeNull();
    expect(
      passkeyFailureOf({
        code: "NotAuthorizedException",
        message: "Password attempts exceeded",
      }),
    ).toBeNull();
    expect(passkeyFailureOf(null)).toBeNull();
  });
});
