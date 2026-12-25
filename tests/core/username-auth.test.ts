// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { afterEach, describe, expect, test } from "bun:test";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { twoFactor, username } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { createDrizzleDb } from "../../database/drizzle";
import { schema } from "../../database/drizzle/schema";
import {
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  isValidUsername,
  isUsernamePlaceholderEmail,
  usernamePlaceholderEmail,
} from "../../lib/username-account";
import { createTestDatabase } from "../helpers/sqlite-d1";

const BASE_URL = "https://shop.example.com";
// Test-only secret for the in-memory auth instance below.
const TEST_SECRET = "username-auth-test-secret-0123456789";

const databases: Array<ReturnType<typeof createTestDatabase>> = [];

afterEach(() => {
  for (const { close } of databases.splice(0)) close();
});

// Mirrors the auth options in server/better-auth.ts that matter for
// username accounts (that module imports cloudflare:workers, so tests
// rebuild the same configuration from the shared helpers).
function createTestAuth() {
  const testDb = createTestDatabase();
  databases.push(testDb);
  const db = createDrizzleDb(testDb.database);
  const sentMail: string[] = [];
  const auth = betterAuth({
    secret: TEST_SECRET,
    baseURL: BASE_URL,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: { ...schema, user: schema.user },
    }),
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      requireEmailVerification: false,
      sendResetPassword: async ({ user }) => {
        if (isUsernamePlaceholderEmail(user.email)) return;
        sentMail.push(user.email);
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendVerificationEmail: async ({ user }) => {
        if (isUsernamePlaceholderEmail(user.email)) return;
        sentMail.push(user.email);
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (isUsernamePlaceholderEmail(user.email)) {
              return { data: { ...user, emailVerified: true } };
            }
          },
        },
      },
    },
    rateLimit: { enabled: false },
    appName: "CFFK Test",
    plugins: [
      twoFactor({ issuer: "CFFK Test" }),
      username({
        minUsernameLength: USERNAME_MIN_LENGTH,
        maxUsernameLength: USERNAME_MAX_LENGTH,
        usernameValidator: isValidUsername,
      }),
    ],
  });
  return { auth, db, sentMail };
}

async function postAuth(
  auth: ReturnType<typeof createTestAuth>["auth"],
  path: string,
  body: Record<string, unknown>,
) {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify(body),
    }),
  );
}

describe("username + password buyer accounts", () => {
  test("registers with username only, no verification mail, verified flag set", async () => {
    const { auth, db, sentMail } = createTestAuth();
    const res = await postAuth(auth, "/sign-up/email", {
      name: "zhangyu01",
      username: "zhangyu01",
      email: usernamePlaceholderEmail("zhangyu01"),
      password: "password-1234",
    });
    expect(res.status).toBe(200);
    expect(sentMail).toEqual([]);

    const [row] = await db.select().from(schema.user).where(eq(schema.user.username, "zhangyu01")).limit(1);
    expect(row).toBeDefined();
    expect(row!.email).toBe("zhangyu01@account.local");
    expect(row!.emailVerified).toBe(true);
  });

  test("signs in with username and password; wrong password rejected", async () => {
    const { auth } = createTestAuth();
    await postAuth(auth, "/sign-up/email", {
      name: "buyer_a",
      username: "buyer_a",
      email: usernamePlaceholderEmail("buyer_a"),
      password: "password-1234",
    });

    const ok = await postAuth(auth, "/sign-in/username", { username: "buyer_a", password: "password-1234" });
    expect(ok.status).toBe(200);

    const bad = await postAuth(auth, "/sign-in/username", { username: "buyer_a", password: "wrong-password" });
    expect(bad.status).not.toBe(200);
  });

  test("duplicate username is rejected", async () => {
    const { auth } = createTestAuth();
    const first = await postAuth(auth, "/sign-up/email", {
      name: "same_name",
      username: "same_name",
      email: usernamePlaceholderEmail("same_name"),
      password: "password-1234",
    });
    expect(first.status).toBe(200);

    const second = await postAuth(auth, "/sign-up/email", {
      name: "same_name",
      username: "same_name",
      email: usernamePlaceholderEmail("same_name"),
      password: "password-5678",
    });
    expect(second.status).not.toBe(200);
  });

  test("invalid usernames are rejected", async () => {
    const { auth } = createTestAuth();
    for (const bad of ["ab", "1abcde", "has space", "has-dash", "a".repeat(21)]) {
      const res = await postAuth(auth, "/sign-up/email", {
        name: bad,
        username: bad,
        email: usernamePlaceholderEmail("placeholder"),
        password: "password-1234",
      });
      expect(res.status).not.toBe(200);
    }
  });

  test("email-registered admin can still sign in with email", async () => {
    const { auth, db } = createTestAuth();
    await auth.api.signUpEmail({
      body: { name: "Admin", email: "admin@example.com", password: "admin-password-1" },
    });
    await db.update(schema.user).set({ emailVerified: true }).where(eq(schema.user.email, "admin@example.com"));

    const res = await postAuth(auth, "/sign-in/email", {
      email: "admin@example.com",
      password: "admin-password-1",
    });
    expect(res.status).toBe(200);

    const [row] = await db.select().from(schema.user).where(eq(schema.user.email, "admin@example.com")).limit(1);
    expect(row!.username).toBeNull();
  });
});
