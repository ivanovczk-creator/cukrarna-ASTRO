/**
 * Ochrana „zaplaceno“ a předplacených produktů (vánoční krabička) proti podvržení.
 *
 * Formulář „objednavka“ v Netlify Forms je veřejný: kdokoli může odeslat libovolná pole. Proto:
 *  - pole Platba-Stav / Platba-Transakce se do Apps Scriptu pustí jen s platným podpisem, který umí vytvořit jen naše
 *    serverová funkce po potvrzení platby z Comgate (HMAC s COMGATE_SECRET),
 *  - objednávka obsahující předplacený produkt bez platného podpisu se vůbec nezpracuje (platba na místě ani rezervace nejsou možné).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { PRODUCT_NAME } from '../../src/data/vanocniKrabicka.mjs';

export const PAID_SIGNATURE_HEADER = 'x-paid-order-signature';

const sign = (secret, orderId) => createHmac('sha256', String(secret)).update(`paid|${orderId}`).digest('hex');

/** Podpis pro zaplacenou objednávku (volá jen serverový kód po potvrzení platby). */
export const signPaidOrder = (secret, orderId) => sign(secret, orderId);

export function verifyPaidOrder(secret, orderId, signature) {
  if (!secret || !orderId || !signature) return false;
  const a = Buffer.from(sign(secret, orderId));
  const b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}

const PAID_FIELDS = ['Platba-Stav', 'Platba-Transakce'];

/**
 * Zkontroluje tělo webhooku s odeslaným formulářem.
 * @returns {{ body: string, blocked: boolean, reason?: string, verified: boolean }}
 *   body = tělo bez podvržených polí o platbě; blocked = objednávku nezpracovávat.
 */
export function guardOrderBody(rawBody, contentType, signature, secret) {
  const type = String(contentType || '').toLowerCase();
  const isJson = type.includes('json') || /^\s*[{[]/.test(rawBody);

  let fields;
  let write;
  if (isJson) {
    let parsed;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return { body: rawBody, blocked: false, verified: false };
    }
    if (!parsed || typeof parsed !== 'object') return { body: rawBody, blocked: false, verified: false };
    // akce mezi našimi funkcemi (payment-update, confirmation-failed) nejsou formulář
    if (parsed.action) return { body: rawBody, blocked: false, verified: false };
    fields = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    write = () => JSON.stringify(parsed);
  } else {
    const params = new URLSearchParams(rawBody);
    fields = Object.fromEntries(params.entries());
    write = (cleaned) => {
      const next = new URLSearchParams(rawBody);
      for (const key of PAID_FIELDS) if (!(key in cleaned)) next.delete(key);
      return next.toString();
    };
  }

  const orderId = String(fields['Cislo-Objednavky'] ?? '');
  const verified =
    String(fields['Platba-Stav'] ?? '').toUpperCase() === 'PAID' && verifyPaidOrder(secret, orderId, signature);

  const productsText = `${fields['Produkty-JSON'] ?? ''} ${fields['Produkty-Seznam'] ?? ''}`;
  const hasPrepaidProduct = productsText.includes(PRODUCT_NAME);

  if (hasPrepaidProduct && !verified) {
    return {
      body: rawBody,
      blocked: true,
      verified: false,
      reason: 'předplacený produkt bez potvrzené online platby',
    };
  }

  if (!verified) {
    for (const key of PAID_FIELDS) delete fields[key];
    return { body: write(fields), blocked: false, verified: false };
  }
  return { body: rawBody, blocked: false, verified: true };
}
