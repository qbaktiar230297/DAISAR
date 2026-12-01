import nodemailer from 'nodemailer';

let transport = null;

export const mailConfigured = () => !!process.env.SMTP_HOST;

function getTransport() {
  if (transport) return transport;
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port, secure,
    ignoreTLS: process.env.SMTP_INSECURE === 'true', // только для локальной отладки
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  });
  return transport;
}

export async function sendMail({ to, subject, text, html }) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER || 'noreply@arlan.local';
  return getTransport().sendMail({ from, to, subject, text, html });
}

export async function sendResetCode(to, name, code) {
  const app = process.env.APP_NAME || 'DAISAR';
  return sendMail({
    to, subject: `${app}: код восстановления пароля`,
    text: `Здравствуйте, ${name}!\n\nКод для восстановления пароля: ${code}\nОн действует 15 минут. Если вы не запрашивали смену пароля, просто проигнорируйте это письмо.\n\n${app}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px"><h2>${app}</h2><p>Здравствуйте, ${escapeHtml(name)}!</p><p>Код для восстановления пароля:</p><p style="font-size:30px;letter-spacing:6px;font-weight:bold">${code}</p><p>Он действует 15 минут. Если вы не запрашивали смену пароля, просто проигнорируйте это письмо.</p></div>`,
  });
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function sendEmailCode(to, name, code) {
  const app = process.env.APP_NAME || 'DAISAR';
  return sendMail({
    to, subject: `${app}: подтверждение e-mail`,
    text: `Здравствуйте, ${name}!\n\nКод подтверждения e-mail: ${code}\nОн действует 15 минут.\n\n${app}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px"><h2>${app}</h2><p>Здравствуйте, ${escapeHtml(name)}!</p><p>Код подтверждения e-mail:</p><p style="font-size:30px;letter-spacing:6px;font-weight:bold">${code}</p><p>Он действует 15 минут.</p></div>`,
  });
}
