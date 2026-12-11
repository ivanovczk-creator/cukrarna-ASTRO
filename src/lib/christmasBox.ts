import { MAX_QTY, PICKUP_DATE, PICKUP_LEAD_DAYS, PICKUP_STORES as PICKUP_STORE_VALUES, PRODUCT_NAME, UNIT_PRICE } from '../data/vanocniKrabicka.mjs';
import { addDaysIso, formatPickupDate } from './pickupRules';

export { MAX_QTY, PICKUP_DATE, PRODUCT_NAME, UNIT_PRICE };

/** „úterý 22. 12. 2026“ */
export const PICKUP_DATE_LABEL = formatPickupDate(PICKUP_DATE);

/** Kategorie položky v objednávce: stejná jako u ostatních zákusků, takže ji zpracuje stávající Apps Script beze změn. */
export const CHRISTMAS_BOX_CATEGORY = 'zakusky';

/** Pobočky nabízené u vánoční krabičky (value = hodnota pole „Prodejna“ shodná s košíkem a Apps Scriptem). */
const PICKUP_STORE_LABELS = ['Ostrava-Zábřeh', 'Karviná', 'Petřvald', 'Píšť (výrobna)'];

export const PICKUP_STORES = PICKUP_STORE_VALUES.map((value, i) => ({
  value,
  label: PICKUP_STORE_LABELS[i],
}));

/**
 * Objednávky jsou uzavřené, když se krabičku už nestihne připravit do termínu vyzvednutí
 * (dnes + PICKUP_LEAD_DAYS je později než PICKUP_DATE). Bez znalosti dnešního data (před hydratací) je otevřeno.
 */
export function isOrderingClosed(today: string | undefined, pickupDate: string = PICKUP_DATE): boolean {
  if (!today) return false;
  return addDaysIso(today, PICKUP_LEAD_DAYS) > pickupDate;
}

/** Celková cena za počet krabiček, nebo null, když počet není celé číslo 1–MAX_QTY. */
export function boxTotal(qty: number): number | null {
  return Number.isInteger(qty) && qty >= 1 && qty <= MAX_QTY ? qty * UNIT_PRICE : null;
}
