import React, { useRef, useState } from 'react';
import ConsentCheckbox from './ConsentCheckbox';
import LegalNotices from './LegalNotices';
import PaymentMethodSelector from './PaymentMethodSelector';
import { rememberOrder, trackBeginCheckout } from '../lib/analytics';
import { BINDING_ORDER_LABEL, COMPANY } from '../lib/legal';
import {
  CHRISTMAS_BOX_CATEGORY,
  MAX_QTY,
  PICKUP_DATE,
  PICKUP_DATE_LABEL,
  PICKUP_STORES,
  PRODUCT_NAME,
  UNIT_PRICE,
  boxTotal,
  isOrderingClosed,
} from '../lib/christmasBox';
import { ONLINE_PAYMENTS_ENABLED, formatCzk, generateOrderId, type PaymentMethod } from '../lib/payments/config';
import { startOnlinePayment } from '../lib/payments/client';
import { useToday } from '../lib/useToday';

/**
 * Objednávkový blok vánoční krabičky. Používá stejný tok jako košík:
 *  1) odeslání do Netlify Forms (formulář „objednavka“ → webhook → Apps Script → Pohoda, e-mail obchodu, potvrzení zákazníkovi),
 *  2) při volbě „Online“ založení platby v Comgate (funkce create-payment) a přesměrování na bránu,
 *  3) jinak přesměrování na /dekujeme/ (platba při převzetí).
 * Cenu na serveru přepočítává create-payment podle src/data/vanocniKrabicka.mjs.
 */

const fieldClass =
  'w-full p-4 bg-white border border-cream-300 rounded-2xl outline-none focus:ring-2 focus:ring-berry-600 font-bold text-zinc-900 disabled:opacity-60 disabled:cursor-not-allowed';
const labelClass = 'block text-xs font-bold uppercase tracking-widest text-zinc-700 mb-2 ml-1';
const stepClass =
  'w-14 h-14 shrink-0 flex items-center justify-center rounded-2xl bg-white border border-cream-300 text-2xl font-bold text-zinc-900 hover:border-berry-600 hover:text-berry-700 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:border-cream-300 disabled:hover:text-zinc-900 transition-colors cursor-pointer';

const ChristmasBoxOrderForm = () => {
  const [qty, setQty] = useState(1);
  const [store, setStore] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(ONLINE_PAYMENTS_ENABLED ? 'online' : 'cash');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const checkoutTracked = useRef(false);

  const today = useToday();
  const closed = isOrderingClosed(today);
  const total = boxTotal(qty);
  const onlineAvailable = ONLINE_PAYMENTS_ENABLED && total !== null;

  const changeQty = (next: number) => setQty(Math.min(MAX_QTY, Math.max(1, next)));

  // GA4 begin_checkout – jednou, při první práci s formulářem
  const handleFirstInteraction = () => {
    if (checkoutTracked.current) return;
    checkoutTracked.current = true;
    trackBeginCheckout([{ name: PRODUCT_NAME, price: UNIT_PRICE, quantity: qty, category: CHRISTMAS_BOX_CATEGORY }]);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSubmitting) return;
    setSubmitError(null);

    if (total === null) {
      setSubmitError(`Zadejte počet krabiček (1–${MAX_QTY}).`);
      return;
    }
    if (closed) {
      setSubmitError('Objednávky na tento termín už nepřijímáme. Zavolejte nám prosím.');
      return;
    }

    const formData = new FormData(e.currentTarget);
    const orderId = generateOrderId();
    const wantsOnline = paymentMethod === 'online' && onlineAvailable;
    const item = { name: PRODUCT_NAME, price: UNIT_PRICE, quantity: qty, category: CHRISTMAS_BOX_CATEGORY };

    formData.set('Datum', PICKUP_DATE);
    formData.set('Zpusob-Platby', wantsOnline ? 'online' : 'cash');
    formData.set('Cislo-Objednavky', orderId);
    formData.set('Celkem-Kc', String(total));
    formData.set('Typ-Pozadavku', 'Objednávka z košíku');
    formData.set('Kategorie-Objednavky', CHRISTMAS_BOX_CATEGORY);
    formData.set('Produkty-JSON', JSON.stringify([item]));
    formData.set('Produkty-Seznam', `${qty}x ${PRODUCT_NAME} (${formatCzk(UNIT_PRICE)})`);

    setIsSubmitting(true);
    try {
      const res = await fetch('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(formData as unknown as Record<string, string>).toString(),
      });
      if (!res.ok) throw new Error(`Server vrátil ${res.status}`);

      // GA4: purchase se pošle na /dekujeme/ (u online platby až po potvrzení zaplacení)
      rememberOrder({ orderId, value: total, payment: wantsOnline ? 'online' : 'cash', items: [item] });

      if (wantsOnline) {
        try {
          const redirect = await startOnlinePayment({
            orderId,
            email: String(formData.get('Email') || ''),
            name: String(formData.get('Jmeno') || ''),
            phone: String(formData.get('Telefon') || ''),
            items: [{ name: PRODUCT_NAME, price: UNIT_PRICE, quantity: qty }],
          });
          window.location.href = redirect;
          return;
        } catch (payErr) {
          console.error(payErr);
          alert('Objednávku jsme přijali, ale online platbu se nepodařilo zahájit. Ozveme se vám, nebo zaplatíte při převzetí.');
        }
      }
      window.location.href = '/dekujeme/';
    } catch (err) {
      console.error(err);
      setSubmitError(
        `Objednávku se nepodařilo odeslat. Zkuste to prosím znovu, nebo nám zavolejte na ${COMPANY.phone}.`,
      );
      setIsSubmitting(false);
    }
  };

  return (
    <form
      name="objednavka"
      method="POST"
      onSubmit={handleSubmit}
      onFocusCapture={handleFirstInteraction}
      className="space-y-8"
    >
      <input type="hidden" name="form-name" value="objednavka" />

      {/* 1) počet */}
      <div>
        <p id="xmas-qty-label" className={labelClass}>1. Počet krabiček</p>
        <div className="flex items-center gap-3" role="group" aria-labelledby="xmas-qty-label">
          <button type="button" className={stepClass} onClick={() => changeQty(qty - 1)} disabled={qty <= 1} aria-label="Ubrat jednu krabičku">
            −
          </button>
          <input
            id="xmas-qty"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_QTY}
            step={1}
            value={Number.isNaN(qty) ? '' : qty}
            onChange={(e) => setQty(e.target.value === '' ? NaN : parseInt(e.target.value, 10))}
            onBlur={() => changeQty(Number.isNaN(qty) ? 1 : qty)}
            aria-label="Počet krabiček"
            className="w-20 h-14 text-center text-2xl font-black bg-white border border-cream-300 rounded-2xl outline-none focus:ring-2 focus:ring-berry-600"
          />
          <button type="button" className={stepClass} onClick={() => changeQty((Number.isNaN(qty) ? 0 : qty) + 1)} disabled={qty >= MAX_QTY} aria-label="Přidat jednu krabičku">
            +
          </button>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 bg-cream-100 border border-cream-200 rounded-2xl px-4 py-3" aria-live="polite">
          <div>
            <p className="text-[10px] uppercase tracking-widest font-bold text-zinc-600">Celkem k úhradě</p>
            {total !== null && (
              <p className="text-[11px] font-bold text-zinc-600">
                {qty} × {formatCzk(UNIT_PRICE)}
              </p>
            )}
          </div>
          <p className="text-3xl font-black text-berry-700 leading-none">{total !== null ? formatCzk(total) : '—'}</p>
        </div>
        <p className="mt-2 ml-1 text-[11px] font-bold text-zinc-600">V jedné objednávce až {MAX_QTY} krabiček. Větší množství nám prosím zavolejte.</p>
      </div>

      {/* 2) odběr */}
      <div className="space-y-4">
        <p className={labelClass}>2. Kde si krabičku vyzvednete</p>
        <div>
          <label htmlFor="xmas-store" className="block text-sm font-bold text-zinc-800 mb-1 ml-1">Výdejní místo</label>
          <select
            id="xmas-store"
            name="Prodejna"
            required
            value={store}
            onChange={(e) => setStore(e.target.value)}
            className={fieldClass}
          >
            <option value="">Vyberte pobočku…</option>
            {PICKUP_STORES.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </div>
        <div>
          <span id="xmas-date-label" className="block text-sm font-bold text-zinc-800 mb-1 ml-1">Termín vyzvednutí</span>
          {/* pevný termín: nejde změnit, do objednávky odchází jako pole „Datum“ (viz handleSubmit) */}
          <p
            id="xmas-date"
            aria-labelledby="xmas-date-label"
            className="w-full p-4 bg-cream-100 border border-cream-300 rounded-2xl font-bold text-zinc-900"
          >
            {PICKUP_DATE_LABEL} <span className="font-normal text-zinc-700">(poslední den otevření)</span>
          </p>
          {closed && (
            <p role="alert" className="mt-2 ml-1 text-xs font-bold text-red-600 leading-snug">
              Objednávky na tento termín už nepřijímáme. Zavolejte nám prosím na {COMPANY.phone}.
            </p>
          )}
        </div>
      </div>

      {/* 3) kontakt */}
      <div className="space-y-4">
        <p className={labelClass}>3. Kontaktní údaje</p>
        <div>
          <label htmlFor="xmas-name" className="block text-sm font-bold text-zinc-800 mb-1 ml-1">Jméno a příjmení</label>
          <input id="xmas-name" type="text" name="Jmeno" autoComplete="name" required className={fieldClass} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="xmas-email" className="block text-sm font-bold text-zinc-800 mb-1 ml-1">E-mail</label>
            <input id="xmas-email" type="email" name="Email" autoComplete="email" inputMode="email" required className={fieldClass} />
          </div>
          <div>
            <label htmlFor="xmas-phone" className="block text-sm font-bold text-zinc-800 mb-1 ml-1">Telefon</label>
            <input id="xmas-phone" type="tel" name="Telefon" autoComplete="tel" inputMode="tel" required className={fieldClass} />
          </div>
        </div>
        <div>
          <label htmlFor="xmas-note" className="block text-sm font-bold text-zinc-800 mb-1 ml-1">Poznámka k objednávce <span className="font-normal text-zinc-600">(nepovinné)</span></label>
          <textarea id="xmas-note" name="Poznamka" rows={3} className={`${fieldClass} resize-none`}></textarea>
        </div>
      </div>

      {/* 4) platba */}
      <div>
        <p className={labelClass}>4. Platba</p>
        <PaymentMethodSelector
          value={onlineAvailable ? paymentMethod : 'cash'}
          onChange={setPaymentMethod}
          onlineAvailable={onlineAvailable}
          total={total}
        />
      </div>

      <div className="space-y-4">
        <LegalNotices variant="cart" />
        <ConsentCheckbox id="xmas-consent" />
        {submitError && (
          <p role="alert" className="text-sm font-bold text-red-600 text-center leading-snug">{submitError}</p>
        )}
        <button
          type="submit"
          disabled={isSubmitting || closed}
          className="w-full disabled:opacity-60 disabled:cursor-not-allowed bg-berry-600 text-white py-5 rounded-2xl font-bold hover:bg-berry-700 hover:text-white transition-all shadow-lg text-base md:text-lg uppercase tracking-widest cursor-pointer"
        >
          {isSubmitting ? 'Odesílám…' : BINDING_ORDER_LABEL}
        </button>
        {total !== null && (
          <p className="text-center text-xs font-bold text-zinc-600">
            K úhradě: {formatCzk(total)} · osobní odběr bez poplatku za dopravu
          </p>
        )}
      </div>
    </form>
  );
};

export default ChristmasBoxOrderForm;
