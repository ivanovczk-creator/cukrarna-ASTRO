/**
 * Konfigurace limitované edice „Vánoční krabička zákusků“ (stránka /vanocni-krabicka/).
 *
 * Soubor je záměrně prostý .mjs bez závislostí: čte ho stránka i formulář v prohlížeči
 * a zároveň serverová funkce create-payment (netlify/lib/catalog.mjs), která podle něj
 * přepočítává částku k zaplacení. Cena se tedy mění jen na jednom místě.
 *
 * Po každé změně je potřeba web znovu nasadit (push do main).
 */

// ---------------------------------------------------------------------------------------------
// 1) PŘEPÍNAČ „VYPRODÁNO“
// ---------------------------------------------------------------------------------------------
/** true = stránka místo formuláře ukáže „Vyprodáno / Kapacita naplněna“ (a banner na úvodní stránce také). */
export const IS_SOLD_OUT = false;

// ---------------------------------------------------------------------------------------------
// 2) TERMÍN VYZVEDNUTÍ
// ---------------------------------------------------------------------------------------------
/**
 * Jediný den vyzvednutí (YYYY-MM-DD) – úterý 22. 12. 2026, poslední den otevření.
 * Zákazník ho nevybírá, ve formuláři je napevno a odchází s objednávkou v poli „Datum“.
 */
export const PICKUP_DATE = '2026-12-22';

/**
 * Minimální předstih objednání ve dnech (shodně s ostatními zákusky na webu): objednávky se přijímají
 * nejpozději do PICKUP_DATE − PICKUP_LEAD_DAYS (tj. do 20. 12.), potom formulář ukáže, že objednávky jsou uzavřené.
 */
export const PICKUP_LEAD_DAYS = 2;

// ---------------------------------------------------------------------------------------------
// 3) PRODUKT A CENA
// ---------------------------------------------------------------------------------------------
/** Přesný název položky – objeví se v objednávce, v e-mailech i v Pohodě. Podle něj se na serveru hledá cena. */
export const PRODUCT_NAME = 'Vánoční krabička zákusků (12 ks)';
/** Cena za 1 krabičku v Kč (konečná cena). */
export const UNIT_PRICE = 590;
/** Nejvíc krabiček v jedné objednávce. */
export const MAX_QTY = 10;

/** Hodnoty pole „Prodejna“ (shodné s košíkem). Kontroluje je i server při založení platby. */
export const PICKUP_STORES = ['Ostrava (Zábřeh)', 'Karviná', 'Petřvald', 'Píšť'];
