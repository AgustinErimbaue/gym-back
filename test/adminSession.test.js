import assert from "node:assert/strict";
import test from "node:test";

process.env.DATABASE_URL = "postgres://test:test@localhost:5432/test";
process.env.ADMIN_EMAIL = "admin@example.invalid";
process.env.ADMIN_PASSWORD = "temporary-test-password";
process.env.ADMIN_SESSION_SECRET = "temporary-test-secret-at-least-32-bytes";

const { AdminSession } = await import("../src/models/index.js");
const { clearAdminSession, requireAdminSession, setAdminSession } =
  await import("../src/middleware/requireAdminSession.js");

function response() {
  return {
    statusCode: 200,
    cookie(name, value) { this.token = value; },
    clearCookie() { this.cleared = true; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
}

async function authenticate(token) {
  const req = { get: () => `gym_admin_session=${token}` };
  const res = response();
  let nextCalled = false;
  await requireAdminSession(req, res, (error) => {
    if (error) throw error;
    nextCalled = true;
  });
  return { req, res, nextCalled };
}

test("cerrar sesión revoca solo esa cookie y cambiar la contraseña invalida las demás", async (t) => {
  const sessions = new Map();
  t.mock.method(AdminSession, "create", async (values) => sessions.set(values.tokenHash, values));
  t.mock.method(AdminSession, "findOne", async ({ where }) => sessions.get(where.tokenHash) ?? null);
  t.mock.method(AdminSession, "destroy", async ({ where }) => {
    if (where.tokenHash) return sessions.delete(where.tokenHash) ? 1 : 0;
    return 0;
  });

  const first = response();
  const second = response();
  await setAdminSession(first, process.env.ADMIN_EMAIL);
  await setAdminSession(second, process.env.ADMIN_EMAIL);
  assert.notEqual(first.token, second.token);
  assert.equal(sessions.has(first.token), false);

  const authenticated = await authenticate(first.token);
  assert.equal(authenticated.nextCalled, true);
  await clearAdminSession(response(), authenticated.req.adminSessionTokenHash);
  assert.equal((await authenticate(first.token)).res.statusCode, 401);
  assert.equal((await authenticate(second.token)).nextCalled, true);

  const originalPassword = process.env.ADMIN_PASSWORD;
  try {
    process.env.ADMIN_PASSWORD = "another-temporary-test-password";
    assert.equal((await authenticate(second.token)).res.statusCode, 401);
  } finally {
    process.env.ADMIN_PASSWORD = originalPassword;
  }
});

test("un fallo de base de datos no entrega una cookie de sesión", async (t) => {
  t.mock.method(AdminSession, "destroy", async () => 0);
  t.mock.method(AdminSession, "create", async () => { throw new Error("storage unavailable"); });
  const res = response();
  await assert.rejects(setAdminSession(res, process.env.ADMIN_EMAIL), /storage unavailable/);
  assert.equal(res.token, undefined);
});
