import assert from "node:assert/strict";
import test from "node:test";
import nodemailer from "nodemailer";
import {
  buildRegistrationReceivedEmail,
  buildRegistrationVerificationEmail,
  isReservedEmailAddress,
  sendPasswordResetEmail,
  sendRegistrationReceivedEmail,
  sendRegistrationVerificationEmail,
} from "../src/services/welcomeEmail.js";

test("todos los correos exigen TLS y propagan errores de envío", async (t) => {
  const options = [];
  t.mock.method(nodemailer, "createTransport", (config) => {
    options.push(config);
    return { sendMail: async () => { throw new Error("TLS unavailable"); } };
  });
  const member = { firstName: "Ana", lastName: "Prueba", email: "ana@example.invalid" };
  const plan = { name: "Prueba", price: 0, durationDays: 30 };

  await assert.rejects(sendRegistrationReceivedEmail({ member, plan }), /TLS unavailable/);
  await assert.rejects(sendRegistrationVerificationEmail({ member, verificationUrl: "https://example.invalid" }), /TLS unavailable/);
  await assert.rejects(sendPasswordResetEmail({ member, code: "123456" }), /TLS unavailable/);
  assert.equal(options.length, 3);
  for (const config of options) assert.equal(config.requireTLS, true);
});

test("detecta destinatarios .invalid que no pueden recibir correo", () => {
  assert.equal(isReservedEmailAddress("test@example.invalid"), true);
  assert.equal(isReservedEmailAddress("test@subdomain.invalid"), true);
  assert.equal(isReservedEmailAddress("person@example.com"), false);
});

test("marca el enlace ficticio como una demostración que no procesa pagos", () => {
  const email = buildRegistrationReceivedEmail({
    member: { firstName: "Ana", lastName: "Prueba", email: "ana@example.invalid" },
    plan: { name: "Esencial", description: "Acceso al gimnasio.", price: "79.00", durationDays: 30 },
    paymentUrl: "https://pago-de-prueba.ironcore.invalid/checkout/test-reference",
  });

  assert.equal(email.to, "ana@example.invalid");
  assert.match(email.text, /enlace ficticio de demostración/i);
  assert.match(email.text, /No ingreses datos de pago/);
  assert.match(email.text, /pago-de-prueba\.ironcore\.invalid/);
  assert.match(email.html, /enlace ficticio de demostración/i);
  assert.match(email.html, /Ver enlace ficticio de prueba/);
  assert.match(email.html, /No ingreses datos de pago/);
  assert.doesNotMatch(email.html, /Continuar al pago seguro/);
});

test("conserva el texto de pago seguro para enlaces reales", () => {
  const email = buildRegistrationReceivedEmail({
    member: { firstName: "Ana", lastName: "Prueba", email: "ana@example.invalid" },
    plan: { name: "Esencial", description: "Acceso al gimnasio.", price: "79.00", durationDays: 30 },
    paymentUrl: "https://www.mercadopago.com.ar/subscriptions/checkout",
  });

  assert.match(email.text, /enlace seguro de Mercado Pago/);
  assert.match(email.html, /Continuar al pago seguro/);
  assert.doesNotMatch(email.text, /enlace ficticio/);
});

test("escapa datos personales y mantiene el token de verificación solo en el enlace", () => {
  const email = buildRegistrationVerificationEmail({
    member: {
      firstName: "<script>alert(1)</script>",
      lastName: "Prueba",
      email: "ana@example.com",
    },
    verificationUrl: "https://gym.example/#verify-registration=secret-token",
  });

  assert.match(email.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /href="https:\/\/gym\.example\/#verify-registration=secret-token"/);
  assert.match(email.text, /secret-token/);
  assert.equal(email.to, "ana@example.com");
});
