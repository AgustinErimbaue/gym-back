import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Op } from "sequelize";
import { AdminSession } from "../models/index.js";

const cookieName = "gym_admin_session";
const sessionDurationSeconds = 8 * 60 * 60;

function sessionSecret() {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("ADMIN_SESSION_SECRET debe tener al menos 32 bytes.");
  }
  return secret;
}

function signature(value) {
  const password = process.env.ADMIN_PASSWORD;
  if (!password || Buffer.byteLength(password) < 16) {
    throw new Error("ADMIN_PASSWORD debe tener al menos 16 bytes.");
  }
  return createHmac("sha256", sessionSecret())
    .update(JSON.stringify([password, value]))
    .digest("base64url");
}

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function createAdminSession(email) {
  const payload = Buffer.from(
    JSON.stringify({
      email,
      expiresAt: Math.floor(Date.now() / 1000) + sessionDurationSeconds,
      nonce: randomBytes(32).toString("base64url"),
    }),
  ).toString("base64url");
  return `${payload}.${signature(payload)}`;
}

export async function clearAdminSession(res, tokenHash) {
  await AdminSession.destroy({ where: { tokenHash } });
  res.clearCookie(cookieName, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/api/admin",
  });
}

export async function setAdminSession(res, email) {
  const token = createAdminSession(email);
  const payload = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
  await AdminSession.destroy({ where: { expiresAt: { [Op.lte]: new Date() } } });
  await AdminSession.create({ tokenHash: hashToken(token), expiresAt: new Date(payload.expiresAt * 1000) });
  res.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: sessionDurationSeconds * 1000,
    path: "/api/admin",
  });
}

export async function requireAdminSession(req, res, next) {
  try {
    const cookies = (req.get("cookie") ?? "").split(";").map((cookie) => cookie.trim());
    const sessionCookie = cookies.find((cookie) => cookie.startsWith(`${cookieName}=`));
    const token = sessionCookie?.slice(cookieName.length + 1);
    if (!token) {
      return res.status(401).json({ error: "Inicia sesión para acceder al panel del gimnasio." });
    }

    const [payload, providedSignature, extra] = token.split(".");
    if (!payload || !providedSignature || extra !== undefined) {
      return res.status(401).json({ error: "La sesión no es válida." });
    }

    const expectedSignature = Buffer.from(signature(payload));
    const actualSignature = Buffer.from(providedSignature);
    if (
      expectedSignature.length !== actualSignature.length ||
      !timingSafeEqual(expectedSignature, actualSignature)
    ) {
      return res.status(401).json({ error: "La sesión no es válida." });
    }

    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (
      typeof session.email !== "string" ||
      session.email !== process.env.ADMIN_EMAIL ||
      !Number.isInteger(session.expiresAt) ||
      session.expiresAt <= Math.floor(Date.now() / 1000)
    ) {
      return res.status(401).json({ error: "La sesión venció. Inicia sesión nuevamente." });
    }

    const tokenHash = hashToken(token);
    const activeSession = await AdminSession.findOne({
      where: { tokenHash, expiresAt: { [Op.gt]: new Date() } },
    });
    if (!activeSession) {
      return res.status(401).json({ error: "La sesión venció. Inicia sesión nuevamente." });
    }

    req.admin = { email: session.email };
    req.adminSessionTokenHash = tokenHash;
    return next();
  } catch (error) {
    return next(error);
  }
}

export { sessionDurationSeconds };
