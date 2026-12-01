// Проверка подписи ЭЦП (CMS/PKCS#7), выданной через NCALayer. Поддерживаются RSA-сертификаты НУЦ РК.
// Доверенные корневые сертификаты берутся из папки EDS_ROOTS_DIR (по умолчанию certs/nuc).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { ROOT } from './db.js';

pkijs.setEngine('node', new pkijs.CryptoEngine({ name: 'node', crypto: crypto.webcrypto, subtle: crypto.webcrypto.subtle }));

const OID = { cn: '2.5.4.3', sn: '2.5.4.4', serial: '2.5.4.5', given: '2.5.4.42', signedData: '1.2.840.113549.1.7.2' };
const toAB = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

let cache = null;
function parseCertFile(file) {
  const raw = fs.readFileSync(file);
  const txt = raw.toString('latin1');
  const out = [];
  if (txt.includes('-----BEGIN CERTIFICATE-----')) {
    for (const m of txt.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)) out.push(Buffer.from(m[1].replace(/\s+/g, ''), 'base64'));
  } else out.push(raw);
  return out.map(b => { const asn = asn1js.fromBER(toAB(b)); if (asn.offset === -1) throw new Error(`Не удалось разобрать сертификат ${file}`); return new pkijs.Certificate({ schema: asn.result }); });
}

export function loadTrust(force = false) {
  if (cache && !force) return cache;
  const dir = path.resolve(ROOT, process.env.EDS_ROOTS_DIR || 'certs/nuc');
  const roots = [], intermediates = [];
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!/\.(crt|cer|pem|der)$/i.test(f)) continue;
      try {
        for (const c of parseCertFile(path.join(dir, f))) {
          const selfSigned = Buffer.compare(Buffer.from(c.issuer.toSchema().toBER()), Buffer.from(c.subject.toSchema().toBER())) === 0;
          (selfSigned ? roots : intermediates).push(c);
        }
      } catch (e) { console.error('[DAISAR] ЭЦП: пропущен файл', f, '-', e.message); }
    }
  }
  cache = { roots, intermediates, dir };
  return cache;
}
export const edsEnabled = () => loadTrust().roots.length > 0;

const attr = (cert, oid) => {
  const a = cert.subject.typesAndValues.find(t => t.type === oid);
  return a ? String(a.value.valueBlock.value || '').trim() : '';
};

export function certIdentity(cert) {
  const serial = attr(cert, OID.serial);
  const m = serial.match(/IIN(\d{12})/i);
  const cn = attr(cert, OID.cn), sn = attr(cert, OID.sn), given = attr(cert, OID.given);
  let first = '';
  if (cn && sn && cn.toUpperCase().startsWith(sn.toUpperCase())) first = cn.slice(sn.length).trim();
  return { iin: m ? m[1] : null, bin: (serial.match(/BIN(\d{12})/i) || [])[1] || null, last_name: sn || cn.split(' ')[0] || '', first_name: first || cn.split(' ')[1] || '', middle_name: given, cn };
}

/** Проверяет CMS-подпись challenge. Возвращает { iin, name, cert } или бросает Error с понятным текстом. */
export async function verifyChallengeSignature(cmsBase64, challengeBytes) {
  const { roots, intermediates } = loadTrust();
  if (!roots.length) throw new Error('На сервере не настроены корневые сертификаты НУЦ РК');
  const der = Buffer.from(String(cmsBase64 || '').replace(/\s+/g, ''), 'base64');
  if (der.length < 100) throw new Error('Пустая подпись');
  const asn = asn1js.fromBER(toAB(der));
  if (asn.offset === -1) throw new Error('Подпись повреждена');
  let content;
  try {
    const ci = new pkijs.ContentInfo({ schema: asn.result });
    if (ci.contentType !== OID.signedData) throw new Error('not signedData');
    content = new pkijs.SignedData({ schema: ci.content });
  } catch { throw new Error('Неверный формат подписи (ожидался CMS)'); }
  if (!content.signerInfos?.length) throw new Error('В подписи нет данных подписанта');

  const si = content.signerInfos[0];
  const algOid = si.signatureAlgorithm?.algorithmId || '';
  // ГОСТ 34.310-2004 и 34.311 имеют OID 1.3.6.1.4.1.6801.1.* / 1.2.398.3.10.*
  if (algOid.startsWith('1.2.398.') || algOid.startsWith('1.3.6.1.4.1.6801')) throw new Error('Ключ ГОСТ не поддерживается. Используйте RSA-ключ (RSA256_*.p12 или AUTH_RSA256_*.p12)');

  // eContent (если подпись присоединённая) должен совпадать с выданным challenge
  const attached = content.encapContentInfo?.eContent;
  let data = challengeBytes;
  if (attached) {
    const bytes = Buffer.from(attached.getValue ? attached.getValue() : attached.valueBlock.valueHexView);
    if (Buffer.compare(bytes, Buffer.from(challengeBytes)) !== 0) throw new Error('Подписаны не те данные');
  }
  // добавляем промежуточные сертификаты НУЦ, чтобы построить цепочку
  content.certificates = [...(content.certificates || []), ...intermediates];
  let res;
  try {
    res = await content.verify({
      signer: 0, data: toAB(Buffer.from(data)), trustedCerts: roots, checkDate: new Date(), checkChain: true,
      extendedMode: true, passedWhenNotRevValues: true,
    });
  } catch (e) { throw new Error('Не удалось проверить подпись: ' + (e.message || e)); }
  if (!res.signatureVerified) throw new Error('Подпись недействительна');
  if (!res.signerCertificateVerified) throw new Error('Сертификат не прошёл проверку цепочки доверия или просрочен');
  const cert = res.signerCertificate;
  if (!cert) throw new Error('Не найден сертификат подписанта');
  const now = Date.now();
  if (cert.notBefore.value.getTime() > now || cert.notAfter.value.getTime() < now) throw new Error('Срок действия сертификата истёк');
  const id = certIdentity(cert);
  if (!id.iin) throw new Error('В сертификате нет ИИН (возможно, это сертификат организации)');
  return { ...id, cert };
}

// ---- Одноразовые вызовы (challenge) и билеты регистрации ----------------------------------------------------
const challenges = new Map();
const tickets = new Map();
const sweep = (m) => { const t = Date.now(); for (const [k, v] of m) if (v.exp < t) m.delete(k); };

export function newChallenge() {
  sweep(challenges);
  const id = crypto.randomBytes(16).toString('hex');
  const nonce = crypto.randomBytes(24).toString('hex');
  const text = `ARLAN-LOGIN:${nonce}:${new Date().toISOString()}`;
  challenges.set(id, { text, exp: Date.now() + 5 * 60 * 1000 });
  return { id, data: Buffer.from(text).toString('base64'), bytes: Buffer.from(text) };
}
export function takeChallenge(id) {
  sweep(challenges);
  const c = challenges.get(String(id));
  challenges.delete(String(id)); // одноразовый
  return c ? Buffer.from(c.text) : null;
}
export function issueTicket(identity) {
  sweep(tickets);
  const t = crypto.randomBytes(24).toString('hex');
  tickets.set(t, { iin: identity.iin, exp: Date.now() + 30 * 60 * 1000 });
  return t;
}
export function consumeTicket(t, iin) {
  sweep(tickets);
  const v = tickets.get(String(t));
  if (!v || v.iin !== iin) return false;
  tickets.delete(String(t));
  return true;
}
