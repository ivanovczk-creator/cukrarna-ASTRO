/**
 * Evidence plateb (Netlify Blobs) a propsání výsledku platby do zpracování objednávek (Apps Script → XML pro Pohodu).
 * Používají ho create-payment, comgate-notify a payment-status.
 */
import { getStore } from '@netlify/blobs';
import { FINAL_STATUSES, applyStatus, normalizeStatus } from './comgate.mjs';
import { PAID_SIGNATURE_HEADER, signPaidOrder } from './paid-order.mjs';

const STORE_NAME = 'payments';
const FORWARD_TIMEOUT_MS = 6000;

const store = () => getStore({ name: STORE_NAME, consistency: 'strong' });

export const readPayment = (orderId) => store().get(orderId, { type: 'json' });
export const writePayment = (record) => store().setJSON(record.orderId, record);

/**
 * Pošle výsledek platby do Apps Scriptu (přes pohoda-webhook, který řeší přesměrování a token).
 * Apps Script přepíše poznámku/text v XML objednávky a pošle interní e-mail. Operace je idempotentní.
 * @throws Error když se nepodaří doručit nebo Apps Script vrátí chybu (např. XML objednávky ještě neexistuje)
 */
export async function forwardPaymentUpdate(cfg, record, status) {
  const payload = {
    action: 'payment-update',
    orderId: record.orderId,
    status,
    transId: record.paidTransId ?? (record.transIds ?? []).at(-1) ?? null,
    amount: record.amount,
    currency: record.curr,
    paidAt: record.paidAt ?? null,
    test: record.test,
  };

  const res = await fetch(`${cfg.siteUrl}/.netlify/functions/pohoda-webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok !== true) {
    throw new Error(`Propsání platby do objednávky selhalo (HTTP ${res.status}): ${data.error ?? 'bez detailu'}`);
  }
  return data;
}

/**
 * Založí objednávku, která čekala jen v evidenci platby (vánoční krabička: nic se nezapisuje,
 * dokud Comgate platbu nepotvrdí). Tělo má tvar odeslání Netlify Forms, takže Apps Script
 * vytvoří XML a pošle e-maily. U duplicity (XML už existuje) Apps Script nic nepošle znovu.
 */
export async function submitStoredOrder(cfg, record) {
  if (!record.orderForm) throw new Error('chybí uložené údaje objednávky');

  const formData = {
    ...record.orderForm,
    'Platba-Stav': 'PAID',
    'Platba-Transakce': String(record.paidTransId ?? record.transId ?? ''),
  };

  const res = await fetch(`${cfg.siteUrl}/.netlify/functions/pohoda-webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // podpis, podle kterého pohoda-webhook pozná, že „zaplaceno“ potvrdila naše funkce, ne návštěvník webu
      [PAID_SIGNATURE_HEADER]: signPaidOrder(cfg.secret, record.orderId),
    },
    body: JSON.stringify({
      form_name: 'objednavka',
      created_at: new Date().toISOString(),
      data: formData,
    }),
    signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok !== true) {
    throw new Error(`Založení zaplacené objednávky selhalo (HTTP ${res.status}): ${data.error ?? 'bez detailu'}`);
  }
  return data;
}

/**
 * Uloží nový stav platby a (u PAID / CANCELLED) ho propíše do objednávky.
 * @returns {{ record: object, synced: boolean, syncError?: string }}
 *   synced=false znamená, že stav je uložený, ale do objednávky se ho nepodařilo propsat –
 *   push notifikace pak vrací chybu, aby ji Comgate zopakoval.
 */
export async function settlePayment(cfg, record, rawStatus, transId) {
  const status = normalizeStatus(rawStatus);
  if (!status) return { record, synced: true };

  let { record: next } = applyStatus(record, status, transId);
  await writePayment(next);

  const target = next.status;
  if (!FINAL_STATUSES.includes(target) || next.syncedStatus === target) {
    return { record: next, synced: true };
  }

  // Předplacená objednávka (vánoční krabička): do zrušené platby se nic nezakládá a nic se neposílá.
  // Zaplacená se založí rovnou jako uhrazená (e-maily odcházejí až tady, ne při otevření brány).
  if (next.prepaidOnly) {
    if (target === 'CANCELLED') {
      next = { ...next, syncedStatus: target, syncError: null };
      await writePayment(next);
      return { record: next, synced: true };
    }
    try {
      const created = await submitStoredOrder(cfg, next);
      // starší Apps Script stav „už zaplaceno“ nezná a založí objednávku jako čekající na platbu –
      // v tom případě ji hned doznačíme (přijde druhý e-mail „ZAPLACENO ONLINE“)
      if (!String(created.version ?? '').includes('xmas-prepaid')) {
        await forwardPaymentUpdate(cfg, next, target);
      }
      next = { ...next, syncedStatus: target, orderSubmitted: true, syncError: null };
      await writePayment(next);
      return { record: next, synced: true };
    } catch (err) {
      next = { ...next, syncError: String(err.message ?? err).slice(0, 300) };
      await writePayment(next).catch(() => {});
      return { record: next, synced: false, syncError: next.syncError };
    }
  }

  try {
    await forwardPaymentUpdate(cfg, next, target);
    next = { ...next, syncedStatus: target, syncError: null };
    await writePayment(next);
    return { record: next, synced: true };
  } catch (err) {
    next = { ...next, syncError: String(err.message ?? err).slice(0, 300) };
    await writePayment(next).catch(() => {});
    return { record: next, synced: false, syncError: next.syncError };
  }
}
