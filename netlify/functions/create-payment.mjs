/**
 * POST /api/create-payment
 * Zaregistruje objednávku jako „čeká na platbu“ a založí platbu v Comgate (REST API v2.0).
 *
 * Body (JSON): { orderId, email, name, phone?, items: [{ name, quantity }] }
 * Odpověď:     { redirect: "https://pay1.comgate.cz/...", transId }
 *
 * Částka se vždy přepočítá na serveru z data.json (cena z prohlížeče se nepoužije), v haléřích, měna CZK.
 * Platba při převzetí tuto funkci nevolá – web ji volá jen při volbě „Online“.
 * Vánoční krabička (předplacený produkt) jde jen touto cestou: s polem `order` se objednávka ani e-maily
 * nezakládají, dokud Comgate platbu nepotvrdí (viz prepaidOnly v netlify/lib/payment-flow.mjs).
 *
 * Potřebné ENV: COMGATE_MERCHANT_ID (524485), COMGATE_SECRET, COMGATE_TEST – viz netlify/lib/comgate.mjs.
 */
import { priceItems } from '../lib/catalog.mjs';
import { ORDER_ID_RE, createPayment, getConfig, isConfigured } from '../lib/comgate.mjs';
import { readPayment, settlePayment, writePayment } from '../lib/payment-flow.mjs';
import { PICKUP_DATE, PICKUP_STORES, PRODUCT_NAME } from '../../src/data/vanocniKrabicka.mjs';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Údaje vánoční krabičky, které se uloží k platbě a do objednávky se propíšou až po zaplacení.
 * Cenu a položky bere ze serverového přepočtu, ne z prohlížeče.
 * @returns {Record<string, string>}
 */
function prepaidOrderForm(body, priced, orderId) {
  const order = body?.order;
  const hasPrepaidProduct = priced.lines.some((l) => l.name === PRODUCT_NAME);
  if (hasPrepaidProduct && (!order || typeof order !== 'object')) {
    throw new Error('Vánoční krabičku lze objednat jen s online platbou na stránce /vanocni-krabicka/');
  }
  if (!order || typeof order !== 'object') return null;

  const name = String(order.name ?? body.name ?? '').trim();
  const email = String(order.email ?? body.email ?? '').trim();
  const phone = String(order.phone ?? body.phone ?? '').trim();
  const store = String(order.store ?? '').trim();
  const date = String(order.date ?? '').trim();
  const note = String(order.note ?? '').trim().slice(0, 1000);
  const consent = String(order.consent ?? '').trim();

  if (name.length < 2 || name.length > 80) throw new Error('Vyplňte jméno a příjmení');
  if (!EMAIL_RE.test(email)) throw new Error('Neplatný e-mail');
  if (!/^[0-9 +()-]{6,20}$/.test(phone)) throw new Error('Vyplňte telefon');
  if (!PICKUP_STORES.includes(store)) throw new Error('Vyberte výdejní místo');
  if (date !== PICKUP_DATE) throw new Error('Termín vyzvednutí nelze změnit');
  if (consent !== 'ano') throw new Error('Chybí souhlas s obchodními podmínkami');
  if (priced.lines.length !== 1 || priced.lines[0].name !== PRODUCT_NAME) {
    throw new Error('Tuhle platbu lze založit jen pro vánoční krabičku');
  }

  const line = priced.lines[0];
  return {
    'form-name': 'objednavka',
    Jmeno: name,
    Email: email,
    Telefon: phone,
    Prodejna: store,
    Datum: date,
    Poznamka: note,
    'Zpusob-Platby': 'online',
    // objednávka se zakládá až po potvrzení Comgate, takže rovnou jako zaplacená
    'Platba-Stav': 'PAID',
    'Cislo-Objednavky': orderId,
    'Celkem-Kc': String(priced.total),
    'Typ-Pozadavku': 'Objednávka z košíku',
    'Kategorie-Objednavky': 'zakusky',
    'Produkty-JSON': JSON.stringify([{ name: line.name, price: line.unitPrice, quantity: line.quantity, category: 'zakusky' }]),
    'Produkty-Seznam': `${line.quantity}x ${line.name} (${line.unitPrice} Kč)`,
    'Souhlas-VOP-GDPR': 'ano',
  };
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const cfg = getConfig();
  if (!isConfigured(cfg)) return json({ error: 'Online platby nejsou nakonfigurovány' }, 503);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Neplatný JSON' }, 400);
  }

  const { orderId, email, name, items } = body ?? {};
  if (!ORDER_ID_RE.test(orderId ?? '')) return json({ error: 'Neplatné číslo objednávky' }, 400);
  if (!EMAIL_RE.test(email ?? '')) return json({ error: 'Neplatný e-mail' }, 400);

  let priced;
  let orderForm = null;
  try {
    priced = priceItems(items);
    orderForm = prepaidOrderForm(body, priced, orderId);
  } catch (e) {
    return json({ error: e.message }, 400);
  }
  const amount = Math.round(priced.total * 100); // haléře
  if (amount < 100 || amount > 100000000) return json({ error: 'Částka je mimo povolený rozsah online platby' }, 400);

  // 1) evidence: objednávka čeká na platbu
  const now = new Date().toISOString();
  let record = await readPayment(orderId);
  if (record?.status === 'PAID') return json({ error: 'Objednávka je již zaplacena' }, 409);
  if (record && record.amount !== amount) return json({ error: 'Částka objednávky se liší od založené platby' }, 409);

  record = {
    orderId,
    status: record?.status === 'AUTHORIZED' ? 'AUTHORIZED' : 'PENDING',
    amount,
    curr: 'CZK',
    test: cfg.test,
    transIds: record?.transIds ?? [],
    createdAt: record?.createdAt ?? now,
    updatedAt: now,
    syncedStatus: null,
    // vánoční krabička: objednávka ani e-maily nevzniknou, dokud Comgate platbu nepotvrdí
    ...(orderForm ? { prepaidOnly: true, orderForm } : {}),
  };
  await writePayment(record);

  // 2) založení platby v Comgate
  let created;
  try {
    created = await createPayment(cfg, { orderId, amount, email, name });
  } catch (e) {
    console.error('[create-payment]', orderId, e.message);
    if (record.transIds.length === 0) {
      // objednávku je potřeba v Pohodě označit, že online platba nezačala (best-effort)
      await settlePayment(cfg, record, 'CANCELLED').catch(() => {});
    }
    return json({ error: 'Platbu se nepodařilo založit' }, 502);
  }

  record = {
    ...record,
    transIds: [...record.transIds, created.transId],
    transId: created.transId,
    redirect: created.redirect,
    updatedAt: new Date().toISOString(),
  };
  await writePayment(record);

  console.log('[create-payment] založeno', JSON.stringify({ orderId, transId: created.transId, amount, test: cfg.test }));
  return json({ redirect: created.redirect, transId: created.transId });
};

export const config = {
  path: '/api/create-payment',
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
