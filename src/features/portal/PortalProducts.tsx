import { useCallback, useEffect, useMemo, useState } from "react";

import { fnPath } from "../../data/functions";
import { credQuery, type PortalCred } from "./CustomerPortal";

/**
 * The products a customer can browse and ask us to quote for.
 *
 * ── WHAT THE PRICES ARE ──────────────────────────────────────────────
 *
 * The same ones published on techzoidtechnologies.com, synced daily.
 * They are list prices, not a quotation: the page says so in as many
 * words, because a customer who reads a total here as a commitment and
 * then gets a different figure has been misled by us, however carefully
 * the backend avoided committing anything.
 *
 * ── WHY THE BASKET IS NOT SAVED ANYWHERE ─────────────────────────────
 *
 * It lives in this component and nowhere else until it is sent. A
 * half-filled basket persisted across sessions is a thing that goes
 * stale — prices move, products are withdrawn — and a customer coming
 * back a month later to a basket of last month's prices is worse off
 * than one starting again.
 */

export interface CatalogueOffer {
  id: string;
  sku: string;
  label: string;
  price: number;
  currency: string;
  unit: string;
}

export interface CatalogueProduct {
  id: string;
  name: string;
  description: string;
  category: string;
  brand: string;
  url: string;
  image: string;
  currency: string;
  fromPrice: number | null;
  toPrice: number | null;
  offers: CatalogueOffer[];
}

interface Line {
  offerId: string;
  quantity: number;
  /* Held for display only. What is SENT is the offer id and the
     quantity; the server prices it from its own rows. See
     netlify/lib/portalBasket.mjs. */
  name: string;
  tier: string;
  price: number;
  currency: string;
  unit: string;
}

const money = (n: number, currency: string): string =>
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", {
    style: "currency", currency: currency || "INR", maximumFractionDigits: 2,
  }).format(n);

export function PortalProducts({ cred }: { cred: PortalCred }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [products, setProducts] = useState<CatalogueProduct[]>([]);
  const [brands, setBrands] = useState<string[]>([]);

  const [brand, setBrand] = useState("");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");

  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ reference: string; total: number; currency: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch(`${fnPath("portal-catalogue")}?${credQuery(cred)}`);
        const body = await res.json() as { valid?: boolean; products?: CatalogueProduct[]; brands?: string[] };
        if (!live) return;
        if (!body.valid) { setState("failed"); return; }
        setProducts(body.products ?? []);
        setBrands(body.brands ?? []);
        setState("ready");
      } catch {
        if (live) setState("failed");
      }
    })();
    return () => { live = false; };
  }, [cred]);

  const categories = useMemo(() => {
    const within = brand ? products.filter((p) => p.brand === brand) : products;
    return [...new Set(within.map((p) => p.category).filter(Boolean))].sort();
  }, [products, brand]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return products.filter((p) => {
      if (brand && p.brand !== brand) return false;
      if (category && p.category !== category) return false;
      if (!needle) return true;
      return `${p.name} ${p.description} ${p.category} ${p.brand}`.toLowerCase().includes(needle);
    });
  }, [products, brand, category, search]);

  const add = useCallback((product: CatalogueProduct, offer: CatalogueOffer, quantity: number) => {
    setSent(null);
    setError("");
    setLines((current) => {
      const at = current.findIndex((l) => l.offerId === offer.id);
      if (at >= 0) {
        /* Adding the same tier twice adds up, rather than listing it
           twice — which is what the server does too, so the basket on
           screen and the request that arrives agree. */
        const next = [...current];
        next[at] = { ...next[at]!, quantity: Math.min(10_000, next[at]!.quantity + quantity) };
        return next;
      }
      return [...current, {
        offerId: offer.id, quantity,
        name: product.name, tier: offer.label,
        price: offer.price, currency: offer.currency, unit: offer.unit,
      }];
    });
  }, []);

  const total = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
  const currency = lines[0]?.currency ?? "INR";

  const send = async () => {
    if (!lines.length || sending) return;
    setSending(true);
    setError("");
    try {
      const res = await fetch(`${fnPath("portal-order")}?${credQuery(cred)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          /* THE IDS AND THE COUNTS, AND NOTHING THAT COSTS MONEY. */
          items: lines.map((l) => ({ offerId: l.offerId, quantity: l.quantity })),
          note: note.trim(),
        }),
      });
      const body = await res.json() as { ok?: boolean; error?: string; reference?: string; total?: number; currency?: string };
      if (!res.ok || !body.ok) {
        setError(body.error || "We couldn't send that. Please try again, or email us.");
        return;
      }
      setSent({
        reference: body.reference ?? "",
        total: body.total ?? 0,
        currency: body.currency ?? "INR",
      });
      setLines([]);
      setNote("");
    } catch {
      setError("We couldn't reach our system. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  };

  if (state === "loading") return <div className="cp-card"><p className="muted">Loading the catalogue…</p></div>;
  if (state === "failed") {
    return (
      <div className="cp-card">
        <p>We couldn&apos;t load the product list just now. Please try again in a moment,
          or email <a href="mailto:sales@techzoidtechnologies.com">sales@techzoidtechnologies.com</a>.</p>
      </div>
    );
  }

  return (
    <div className="cp-products">
      <header className="cp-products-head">
        <h2>Products</h2>
        <p className="muted">
          Microsoft, Adobe and Autodesk licences, at our published list prices.
          Add what you need and send it over — we will come back with a formal
          quotation, which is what you would order against.
        </p>
      </header>

      <div className="cp-filters">
        <label className="cp-filter">
          <span>Brand</span>
          <select value={brand} onChange={(e) => { setBrand(e.target.value); setCategory(""); }}>
            <option value="">All brands</option>
            {brands.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>

        <label className="cp-filter">
          <span>Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>

        <label className="cp-filter grow">
          <span>Search</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Acrobat, AutoCAD, Business Premium…"
          />
        </label>
      </div>

      <p className="cp-count muted">
        {shown.length === products.length
          ? `${products.length} products`
          : `${shown.length} of ${products.length} products`}
      </p>

      <div className="cp-grid">
        {shown.map((p) => <ProductCard key={p.id} product={p} onAdd={add} />)}
      </div>

      {shown.length === 0 ? (
        <div className="cp-card"><p className="muted">Nothing matches that. Try a different search.</p></div>
      ) : null}

      <Basket
        lines={lines}
        total={total}
        currency={currency}
        note={note}
        sending={sending}
        error={error}
        sent={sent}
        onNote={setNote}
        onQuantity={(offerId, quantity) => setLines((cur) =>
          quantity < 1
            ? cur.filter((l) => l.offerId !== offerId)
            : cur.map((l) => (l.offerId === offerId ? { ...l, quantity } : l)))}
        onClear={() => setLines([])}
        onSend={() => void send()}
      />
    </div>
  );
}

function ProductCard({
  product, onAdd,
}: {
  product: CatalogueProduct;
  onAdd: (p: CatalogueProduct, o: CatalogueOffer, q: number) => void;
}) {
  const [offerId, setOfferId] = useState(product.offers[0]?.id ?? "");
  const [quantity, setQuantity] = useState(1);

  const offer = product.offers.find((o) => o.id === offerId) ?? product.offers[0];
  if (!offer) return null;

  return (
    <article className="cp-product">
      <div className="cp-product-top">
        {/* 40 of the 155 pages carry no tile. A broken image icon looks
            like a fault; the brand's initial does not. */}
        {product.image
          ? <img src={product.image} alt="" className="cp-product-pic" loading="lazy" />
          : <span className="cp-product-pic cp-product-pic-none" aria-hidden="true">{product.brand.slice(0, 1)}</span>}
        <div>
          <h3>{product.name}</h3>
          <p className="cp-product-meta">{product.brand}{product.category ? ` · ${product.category}` : ""}</p>
        </div>
      </div>

      {product.description ? <p className="cp-product-desc">{product.description}</p> : null}

      {product.offers.length > 1 ? (
        <label className="cp-product-tier">
          <span>Plan</span>
          <select value={offerId} onChange={(e) => setOfferId(e.target.value)}>
            {product.offers.map((o) => (
              <option key={o.id} value={o.id}>{o.label} — {money(o.price, o.currency)}</option>
            ))}
          </select>
        </label>
      ) : (
        <p className="cp-product-tier-one muted">{offer.label}</p>
      )}

      <div className="cp-product-buy">
        <div className="cp-product-price">
          <strong>{money(offer.price, offer.currency)}</strong>
          <span className="muted">{offer.unit ? ` per ${offer.unit}` : ""}</span>
        </div>

        <label className="cp-qty">
          <span className="sr-only">Quantity</span>
          <input
            type="number"
            min={1}
            max={10000}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Math.min(10000, Math.floor(Number(e.target.value) || 1))))}
          />
        </label>

        <button type="button" className="cp-add" onClick={() => onAdd(product, offer, quantity)}>
          Add
        </button>
      </div>

      {product.url ? (
        <a className="cp-product-more" href={product.url} target="_blank" rel="noreferrer">
          Read more about this
        </a>
      ) : null}
    </article>
  );
}

function Basket({
  lines, total, currency, note, sending, error, sent,
  onNote, onQuantity, onClear, onSend,
}: {
  lines: Line[];
  total: number;
  currency: string;
  note: string;
  sending: boolean;
  error: string;
  sent: { reference: string; total: number; currency: string } | null;
  onNote: (v: string) => void;
  onQuantity: (offerId: string, quantity: number) => void;
  onClear: () => void;
  onSend: () => void;
}) {
  if (sent) {
    return (
      <div className="cp-card cp-basket-done">
        <h3>Thank you — that is with our team</h3>
        <p>
          Your reference is <strong>{sent.reference}</strong>. We will come back
          with a formal quotation, usually the same working day.
        </p>
        <p className="muted">
          The list price of what you asked for came to {money(sent.total, sent.currency)},
          before tax. Your quotation may differ — that is the figure to order against.
        </p>
      </div>
    );
  }

  if (!lines.length) return null;

  return (
    <div className="cp-basket">
      <div className="cp-basket-head">
        <h3>Your list</h3>
        <button type="button" className="cp-basket-clear" onClick={onClear}>Clear</button>
      </div>

      <ul className="cp-basket-lines">
        {lines.map((l) => (
          <li key={l.offerId}>
            <div className="cp-basket-what">
              <strong>{l.name}</strong>
              <span className="muted">{l.tier}</span>
            </div>
            <label className="cp-qty">
              <span className="sr-only">Quantity of {l.name}</span>
              <input
                type="number"
                min={0}
                max={10000}
                value={l.quantity}
                onChange={(e) => onQuantity(l.offerId, Math.floor(Number(e.target.value) || 0))}
              />
            </label>
            <span className="cp-basket-money">{money(l.price * l.quantity, l.currency)}</span>
          </li>
        ))}
      </ul>

      <label className="cp-basket-note">
        <span>Anything we should know? (optional)</span>
        <textarea
          rows={2}
          value={note}
          maxLength={2000}
          onChange={(e) => onNote(e.target.value)}
          placeholder="A PO number, when you need it by, or who to address the quotation to."
        />
      </label>

      <div className="cp-basket-foot">
        <div>
          <span className="muted">List price, before tax</span>
          <strong className="cp-basket-total">{money(total, currency)}</strong>
        </div>
        <button type="button" className="cp-basket-send" disabled={sending} onClick={onSend}>
          {sending ? "Sending…" : "Ask for a quotation"}
        </button>
      </div>

      {error ? <div className="notice notice-bad"><span>{error}</span></div> : null}

      <p className="cp-basket-small muted">
        This is a request, not an order. Nothing is charged and nothing is
        ordered until you accept a quotation from us.
      </p>
    </div>
  );
}
