import { describe, expect, it, vi } from "vitest";
import { CognitoError } from "./cognito-api";
import {
  deletePasskey,
  listPasskeys,
  recentlySignedIn,
  registerPasskey,
  signInWithPasskey,
  type CredentialCreator,
  type CredentialGetter,
} from "./passkey";

describe("패스키 추가 전 최근 로그인 확인", () => {
  const now = Date.UTC(2026, 10, 29, 3);
  const minute = 60 * 1000;

  it("로그인한 지 10분까지는 추가할 수 있다", () => {
    expect(recentlySignedIn(now - 10 * minute, now)).toBe(true);
    expect(recentlySignedIn(now, now)).toBe(true);
  });

  it("10분이 지났거나 최초 인증 시각이 미래면 다시 로그인해야 한다", () => {
    expect(recentlySignedIn(now - 10 * minute - 1, now)).toBe(false);
    expect(recentlySignedIn(now + minute, now)).toBe(false);
  });
});

// 패스키 로그인·등록 Cognito 호출 (GH-572). 브라우저 패스키 창과 Cognito 응답은 가짜

type Call = { target: string; body: Record<string, unknown> };

function fakeCognito(
  reply: (
    target: string,
    body: Record<string, unknown>,
  ) => {
    status?: number;
    body: unknown;
  },
) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const target = (headers.get("x-amz-target") ?? "").split(".").pop() ?? "";
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<
      string,
      unknown
    >;
    calls.push({ target, body });
    const r = reply(target, body);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

const REQUEST_OPTIONS = JSON.stringify({
  challenge: "AQID",
  rpId: "admin.baradun.app",
  userVerification: "required",
  allowCredentials: [{ id: "Bgc", type: "public-key" }],
});

const TOKENS = {
  AccessToken: "access",
  IdToken: "id",
  RefreshToken: "refresh",
};

const fakeAssertion = {
  id: "Bgc",
  rawId: new Uint8Array([6, 7]).buffer,
  type: "public-key",
  authenticatorAttachment: "platform",
  getClientExtensionResults: () => ({}),
  response: {
    clientDataJSON: new Uint8Array([1]).buffer,
    authenticatorData: new Uint8Array([2]).buffer,
    signature: new Uint8Array([3]).buffer,
    userHandle: null,
  },
} as unknown as PublicKeyCredential;

describe("패스키 로그인", () => {
  it("USER_AUTH로 패스키 확인을 시작하고 서명을 보내 토큰을 받는다", async () => {
    const { calls, fetcher } = fakeCognito((target) =>
      target === "InitiateAuth"
        ? {
            body: {
              ChallengeName: "WEB_AUTHN",
              Session: "s1",
              ChallengeParameters: {
                CREDENTIAL_REQUEST_OPTIONS: REQUEST_OPTIONS,
              },
            },
          }
        : { body: { AuthenticationResult: TOKENS } },
    );
    const get = vi.fn<CredentialGetter>(async () => fakeAssertion);

    const tokens = await signInWithPasskey(
      "client",
      "ops@example.test",
      get,
      fetcher,
    );

    expect(tokens).toEqual({
      accessToken: "access",
      idToken: "id",
      refreshToken: "refresh",
    });
    expect(calls[0]).toEqual({
      target: "InitiateAuth",
      body: {
        ClientId: "client",
        AuthFlow: "USER_AUTH",
        AuthParameters: {
          USERNAME: "ops@example.test",
          PREFERRED_CHALLENGE: "WEB_AUTHN",
        },
      },
    });
    expect(get.mock.calls[0]?.[0].rpId).toBe("admin.baradun.app");
    expect(get.mock.calls[0]?.[0].userVerification).toBe("required");
    const respond = calls[1]!;
    expect(respond.target).toBe("RespondToAuthChallenge");
    expect(respond.body.ChallengeName).toBe("WEB_AUTHN");
    expect(respond.body.Session).toBe("s1");
    const responses = respond.body.ChallengeResponses as Record<string, string>;
    expect(responses.USERNAME).toBe("ops@example.test");
    expect(JSON.parse(responses.CREDENTIAL!).response.signature).toBe("Aw");
  });

  it("패스키 챌린지가 오지 않으면(등록한 패스키 없음) 브라우저 창을 열지 않고 실패한다", async () => {
    const { calls, fetcher } = fakeCognito(() => ({
      body: {
        ChallengeName: "SELECT_CHALLENGE",
        Session: "s1",
        AvailableChallenges: ["PASSWORD", "PASSWORD_SRP"],
      },
    }));
    const get = vi.fn<CredentialGetter>();
    await expect(
      signInWithPasskey("client", "ops@example.test", get, fetcher),
    ).rejects.toMatchObject({ code: "NoPasskeyChallenge" });
    expect(get).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("사용자가 패스키 확인을 취소하면 Cognito에 응답을 보내지 않는다", async () => {
    const { calls, fetcher } = fakeCognito(() => ({
      body: {
        ChallengeName: "WEB_AUTHN",
        Session: "s1",
        ChallengeParameters: { CREDENTIAL_REQUEST_OPTIONS: REQUEST_OPTIONS },
      },
    }));
    const get = vi.fn<CredentialGetter>(async () => {
      throw new DOMException("cancelled", "NotAllowedError");
    });
    await expect(
      signInWithPasskey("client", "ops@example.test", get, fetcher),
    ).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(calls.map((c) => c.target)).toEqual(["InitiateAuth"]);
  });

  it("서명이 거부되면 Cognito 오류를 그대로 넘긴다", async () => {
    const { fetcher } = fakeCognito((target) =>
      target === "InitiateAuth"
        ? {
            body: {
              ChallengeName: "WEB_AUTHN",
              Session: "s1",
              ChallengeParameters: {
                CREDENTIAL_REQUEST_OPTIONS: REQUEST_OPTIONS,
              },
            },
          }
        : {
            status: 400,
            body: {
              __type: "NotAuthorizedException",
              message: "User should be verified",
            },
          },
    );
    await expect(
      signInWithPasskey(
        "client",
        "ops@example.test",
        async () => fakeAssertion,
        fetcher,
      ),
    ).rejects.toBeInstanceOf(CognitoError);
  });

  it("토큰 셋 중 하나라도 없으면 로그인으로 보지 않는다", async () => {
    const { fetcher } = fakeCognito((target) =>
      target === "InitiateAuth"
        ? {
            body: {
              ChallengeName: "WEB_AUTHN",
              Session: "s1",
              ChallengeParameters: {
                CREDENTIAL_REQUEST_OPTIONS: REQUEST_OPTIONS,
              },
            },
          }
        : { body: { AuthenticationResult: { AccessToken: "access" } } },
    );
    await expect(
      signInWithPasskey(
        "client",
        "ops@example.test",
        async () => fakeAssertion,
        fetcher,
      ),
    ).rejects.toMatchObject({ code: "InvalidResponse" });
  });
});

describe("패스키 등록·목록·삭제", () => {
  it("등록 옵션으로 기기 패스키를 만들고 결과를 Cognito에 보낸다", async () => {
    const { calls, fetcher } = fakeCognito((target) =>
      target === "StartWebAuthnRegistration"
        ? {
            body: {
              CredentialCreationOptions: {
                challenge: "AQID",
                rp: { id: "admin.baradun.app", name: "admin.baradun.app" },
                user: { id: "BAU", name: "ops", displayName: "ops" },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
              },
            },
          }
        : { body: {} },
    );
    const create = vi.fn<CredentialCreator>(
      async () =>
        ({
          id: "Bgc",
          rawId: new Uint8Array([6, 7]).buffer,
          type: "public-key",
          authenticatorAttachment: "platform",
          getClientExtensionResults: () => ({}),
          response: {
            clientDataJSON: new Uint8Array([1]).buffer,
            attestationObject: new Uint8Array([2]).buffer,
            getTransports: () => ["internal"],
          },
        }) as unknown as PublicKeyCredential,
    );

    await registerPasskey("access", create, fetcher);

    expect(create.mock.calls[0]?.[0].rp.id).toBe("admin.baradun.app");
    expect(calls.map((c) => c.target)).toEqual([
      "StartWebAuthnRegistration",
      "CompleteWebAuthnRegistration",
    ]);
    expect(calls[1]!.body).toMatchObject({
      AccessToken: "access",
      Credential: { id: "Bgc", response: { attestationObject: "Ag" } },
    });
  });

  it("목록은 다음 쪽까지 이어 읽고 이름·등록 시각을 정리한다", async () => {
    const { calls, fetcher } = fakeCognito((_target, body) =>
      body.NextToken
        ? {
            body: {
              Credentials: [{ CredentialId: "b", CreatedAt: 1795884529 }],
            },
          }
        : {
            body: {
              Credentials: [
                {
                  CredentialId: "a",
                  FriendlyCredentialName: " iCloud 키체인 ",
                  CreatedAt: 1795800000,
                },
                { FriendlyCredentialName: "id 없음" },
              ],
              NextToken: "n1",
            },
          },
    );

    const list = await listPasskeys("access", fetcher);

    expect(list).toEqual([
      { id: "a", name: "iCloud 키체인", createdAtMs: 1795800000000 },
      { id: "b", name: null, createdAtMs: 1795884529000 },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.body.NextToken).toBe("n1");
  });

  it("삭제는 그 패스키 id만 보낸다", async () => {
    const { calls, fetcher } = fakeCognito(() => ({ body: {} }));
    await deletePasskey("access", "a", fetcher);
    expect(calls).toEqual([
      {
        target: "DeleteWebAuthnCredential",
        body: { AccessToken: "access", CredentialId: "a" },
      },
    ]);
  });
});
