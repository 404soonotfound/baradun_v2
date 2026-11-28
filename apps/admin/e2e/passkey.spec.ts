import type { Page } from "@playwright/test";
import {
  COGNITO_ERRORS,
  ME_OK,
  type CognitoHandler,
  expect,
  expectNoA11yViolations,
  localhostUrl,
  mockCognito,
  mockOps,
  openAccountMenu,
  PASSKEY_RP_ID,
  srpScript,
  test,
  tokensFor,
  virtualAuthenticator,
} from "./fixtures";

// 운영자 패스키 로그인·등록 (GH-572, 화면 ADM-LOGIN·ADM-ME)
// Cognito는 가짜 응답. 브라우저 패스키 창은 Chromium 가상 인증기(CDP)가 대신함 → 인증기가 필요한 시험은 Chromium만
// WebAuthn은 IP 주소를 RP ID로 받지 않아 같은 정적 서버를 localhost로 엶(fixtures localhostUrl)

const OPS = "ops@example.test";
const chromiumOnly = "가상 인증기는 Chromium CDP로만 쓸 수 있음";

// 패스키 로그인 대본: USER_AUTH 시작 → WEB_AUTHN 챌린지(허용 목록에 그 패스키) → 서명 응답이면 토큰
function passkeySignInScript(
  credentialId: () => string | null,
): CognitoHandler {
  return (target, body) => {
    if (target === "InitiateAuth" && body.AuthFlow === "USER_AUTH") {
      const id = credentialId();
      if (!id)
        return {
          body: {
            ChallengeName: "SELECT_CHALLENGE",
            Session: "p0",
            AvailableChallenges: ["PASSWORD", "PASSWORD_SRP"],
          },
        };
      return {
        body: {
          ChallengeName: "WEB_AUTHN",
          Session: "p1",
          ChallengeParameters: {
            CREDENTIAL_REQUEST_OPTIONS: JSON.stringify({
              challenge: Buffer.from("challenge-1").toString("base64url"),
              rpId: PASSKEY_RP_ID,
              timeout: 10_000,
              userVerification: "required",
              allowCredentials: [{ id, type: "public-key" }],
            }),
          },
        },
      };
    }
    if (
      target === "RespondToAuthChallenge" &&
      body.ChallengeName === "WEB_AUTHN"
    ) {
      const credential = JSON.parse(
        body.ChallengeResponses?.CREDENTIAL ?? "{}",
      );
      return credential.id === credentialId() && credential.response?.signature
        ? { body: { AuthenticationResult: tokensFor(OPS, ["publisher"]) } }
        : COGNITO_ERRORS.error("NotAuthorizedException", "Invalid credential");
    }
    return undefined;
  };
}

async function openLogin(page: Page) {
  await page.goto(localhostUrl(page, "/login/"));
  await expect(
    page.getByRole("heading", { name: "운영자 로그인" }),
  ).toBeVisible();
}

const passkeyButton = (page: Page) =>
  page.getByRole("button", { name: "패스키로 로그인" });

test.describe("패스키 로그인", () => {
  test("등록한 패스키로 인증 앱 코드 없이 운영 홈에 들어간다 @smoke", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", chromiumOnly);
    const authenticator = await virtualAuthenticator(page);
    const id = await authenticator.addCredential();
    const calls = await mockCognito(
      page,
      passkeySignInScript(() => id),
    );
    await mockOps(page, ME_OK);

    await openLogin(page);
    await page.getByLabel("이메일").fill(OPS);
    await passkeyButton(page).click();

    await expect(page.getByRole("heading", { name: "운영 홈" })).toBeVisible();
    // 비밀번호·인증 앱 코드 단계 없이 패스키 시작·응답 두 번만 부름
    expect(calls.map((c) => c.target)).toEqual([
      "InitiateAuth",
      "RespondToAuthChallenge",
    ]);
    expect(calls[0]!.body.AuthParameters).toEqual({
      USERNAME: OPS,
      PREFERRED_CHALLENGE: "WEB_AUTHN",
    });
  });

  test("기기에 맞는 패스키가 없으면 안내하고 비밀번호 로그인은 그대로 쓸 수 있다", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", chromiumOnly);
    await virtualAuthenticator(page); // 등록한 패스키 없음 → 브라우저가 NotAllowedError
    await mockCognito(
      page,
      passkeySignInScript(() => "bm90LW9uLXRoaXMtZGV2aWNl"),
      srpScript({ email: OPS, after: "totp" }),
    );

    await openLogin(page);
    await page.getByLabel("이메일").fill(OPS);
    await passkeyButton(page).click();

    const alert = page
      .getByRole("alert")
      .filter({ hasText: "패스키로 로그인하지 못했어요" });
    await expect(alert).toContainText("비밀번호와 인증 앱 코드로 로그인");
    await expectNoA11yViolations(page);

    await page.getByLabel("비밀번호", { exact: true }).fill("test-password-1");
    await page.getByRole("button", { name: "다음" }).click();
    await expect(
      page.getByRole("heading", { name: "인증 앱 코드" }),
    ).toBeVisible();
  });

  test("등록한 패스키가 없는 계정은 브라우저 창을 열지 않고 같은 안내를 보인다", async ({
    page,
  }) => {
    const calls = await mockCognito(
      page,
      passkeySignInScript(() => null),
    );
    await openLogin(page);
    await page.getByLabel("이메일").fill(OPS);
    await passkeyButton(page).click();

    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "패스키로 로그인하지 못했어요" }),
    ).toBeVisible();
    expect(calls.map((c) => c.target)).toEqual(["InitiateAuth"]);
  });

  test("이메일 없이 누르면 이메일 칸에 안내하고 Cognito를 부르지 않는다", async ({
    page,
  }) => {
    const calls = await mockCognito(
      page,
      passkeySignInScript(() => null),
    );
    await openLogin(page);
    await passkeyButton(page).click();

    await expect(
      page.getByText("패스키로 로그인하려면 이메일을 넣어 주세요"),
    ).toBeVisible();
    expect(calls).toHaveLength(0);
  });

  test("패스키를 지원하지 않는 브라우저는 버튼 대신 비밀번호 로그인 안내를 보인다", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      // @ts-expect-error 지원하지 않는 브라우저 흉내
      delete window.PublicKeyCredential;
    });
    await openLogin(page);
    await expect(passkeyButton(page)).toHaveCount(0);
    await expect(
      page.getByText("이 브라우저에서는 패스키를 쓸 수 없어요"),
    ).toBeVisible();
  });

  test("데모 로그인에는 패스키가 없다", async ({ page }) => {
    await page.goto(localhostUrl(page, "/login/demo/"));
    await expect(
      page.getByRole("heading", { name: "데모 계정 로그인" }),
    ).toBeVisible();
    await expect(passkeyButton(page)).toHaveCount(0);
  });
});

// 내 계정 패스키 칸: 목록 · 이 기기에 추가 · 지우기
type Item = {
  CredentialId: string;
  FriendlyCredentialName?: string;
  CreatedAt: number;
};

function passkeyAccountScript(state: {
  items: Item[];
  listFails?: boolean;
}): CognitoHandler {
  return (target, body) => {
    switch (target) {
      case "ListWebAuthnCredentials":
        return state.listFails
          ? { status: 500, body: { __type: "InternalErrorException" } }
          : { body: { Credentials: state.items } };
      case "StartWebAuthnRegistration":
        return {
          body: {
            CredentialCreationOptions: {
              challenge: Buffer.from("register-1").toString("base64url"),
              rp: { id: PASSKEY_RP_ID, name: PASSKEY_RP_ID },
              user: {
                id: Buffer.from("user-1").toString("base64url"),
                name: OPS,
                displayName: OPS,
              },
              pubKeyCredParams: [
                { type: "public-key", alg: -7 },
                { type: "public-key", alg: -257 },
              ],
              timeout: 10_000,
              authenticatorSelection: {
                residentKey: "required",
                userVerification: "required",
              },
              excludeCredentials: [],
            },
          },
        };
      case "CompleteWebAuthnRegistration":
        if (
          !body.Credential?.id ||
          !body.Credential.response?.attestationObject
        )
          return COGNITO_ERRORS.error("InvalidParameterException");
        state.items.push({
          CredentialId: body.Credential.id,
          FriendlyCredentialName: "Chrome 가상 인증기",
          CreatedAt: Date.UTC(2026, 10, 29, 3) / 1000,
        });
        return { body: {} };
      case "DeleteWebAuthnCredential":
        state.items = state.items.filter(
          (i) => i.CredentialId !== body.CredentialId,
        );
        return { body: {} };
      default:
        return undefined;
    }
  };
}

// authTime: 최초 인증 시각(초). 패스키 추가의 '최근 로그인' 확인을 시험할 때만
async function openAccount(
  page: Page,
  handler: CognitoHandler,
  authTime?: number,
) {
  const calls = await mockCognito(
    page,
    srpScript({
      email: OPS,
      after: "tokens",
      ...(authTime !== undefined ? { authTime } : {}),
    }),
    handler,
  );
  await mockOps(page, ME_OK);
  await openLogin(page);
  await page.getByLabel("이메일").fill(OPS);
  await page.getByLabel("비밀번호", { exact: true }).fill("test-password-1");
  await page.getByRole("button", { name: "다음" }).click();
  await expect(page.getByRole("heading", { name: "운영 홈" })).toBeVisible();
  await openAccountMenu(page);
  await page.getByRole("link", { name: "내 계정" }).click();
  await expect(page.getByRole("heading", { name: "내 계정" })).toBeVisible();
  return calls;
}

test.describe("내 계정 패스키", () => {
  test("이 기기에 패스키를 추가하면 목록에 보이고, 지우면 사라진다", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", chromiumOnly);
    const authenticator = await virtualAuthenticator(page);
    const state = { items: [] as Item[] };
    await openAccount(page, passkeyAccountScript(state));

    await expect(page.getByText("등록한 패스키가 없어요.")).toBeVisible();
    await page.getByRole("button", { name: "이 기기에 패스키 추가" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "패스키를 추가했어요" }),
    ).toBeVisible();
    expect(await authenticator.count()).toBe(1);
    const list = page.getByRole("list", { name: "등록한 패스키" });
    await expect(list).toContainText("Chrome 가상 인증기");
    await expect(list).toContainText("2026. 11. 29. 등록");
    await expectNoA11yViolations(page);

    await page
      .getByRole("button", { name: "Chrome 가상 인증기 지우기" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("이 패스키를 지울까요?");
    await expect(dialog).toContainText("기기 설정에서 따로 지워 주세요");
    await dialog.getByRole("button", { name: "지우기" }).click();
    await expect(page.getByText("패스키를 지웠어요.")).toBeVisible();
    await expect(page.getByRole("list", { name: "등록한 패스키" })).toHaveCount(
      0,
    );
    expect(state.items).toHaveLength(0);
  });

  test("패스키 목록을 못 불러오면 안내하고, 다시 불러올 수 있다", async ({
    page,
  }) => {
    const state = {
      items: [
        {
          CredentialId: "a1",
          CreatedAt: Date.UTC(2026, 10, 1) / 1000,
        },
      ] as Item[],
      listFails: true,
    };
    await openAccount(page, passkeyAccountScript(state));

    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "등록한 패스키를 불러오지 못했어요" }),
    ).toBeVisible();
    state.listFails = false;
    await page.getByRole("button", { name: "다시 불러오기" }).click();
    await expect(
      page.getByRole("list", { name: "등록한 패스키" }),
    ).toContainText("이름 없는 패스키");
  });

  test("로그인한 지 10분이 지났으면 다시 로그인하게 하고, 다시 로그인하면 내 계정으로 돌아온다", async ({
    page,
  }) => {
    const twentyMinutesAgo = Math.floor(Date.now() / 1000) - 20 * 60;
    const calls = await openAccount(
      page,
      passkeyAccountScript({ items: [] }),
      twentyMinutesAgo,
    );

    await page.getByRole("button", { name: "이 기기에 패스키 추가" }).click();
    await expect(
      page.getByText("다시 로그인한 뒤 추가할 수 있어요"),
    ).toBeVisible();
    // 브라우저 패스키 창도, Cognito 등록 시작도 부르지 않음
    expect(calls.map((c) => c.target)).not.toContain(
      "StartWebAuthnRegistration",
    );
    await expectNoA11yViolations(page);

    await page.getByRole("button", { name: "다시 로그인하기" }).click();
    await expect(
      page.getByRole("heading", { name: "운영자 로그인" }),
    ).toBeVisible();
    await page.getByLabel("이메일").fill(OPS);
    await page.getByLabel("비밀번호", { exact: true }).fill("test-password-1");
    await page.getByRole("button", { name: "다음" }).click();
    await expect(page.getByRole("heading", { name: "내 계정" })).toBeVisible();
  });

  test("등록 날짜가 없는 패스키도 지우기 확인 문구가 끊기지 않는다", async ({
    page,
  }) => {
    await openAccount(
      page,
      passkeyAccountScript({
        items: [{ CredentialId: "a1" } as unknown as Item],
      }),
    );
    await page.getByRole("button", { name: "이름 없는 패스키 지우기" }).click();
    await expect(page.getByRole("dialog")).toContainText(
      "지울 패스키: 이름 없는 패스키",
    );
    await expect(page.getByRole("dialog")).not.toContainText(" · ");
  });

  test("다른 운영자의 2단계 인증 초기화 확인 창은 패스키가 남는다고 알린다", async ({
    page,
  }) => {
    await openAccount(page, passkeyAccountScript({ items: [] }));
    await page
      .getByRole("textbox", { name: "초기화할 운영자 이메일" })
      .fill("lost@example.test");
    await page.getByRole("button", { name: "초기화하기" }).click();
    await expect(page.getByRole("dialog")).toContainText(
      "등록한 패스키는 지워지지 않아요",
    );
  });
});
