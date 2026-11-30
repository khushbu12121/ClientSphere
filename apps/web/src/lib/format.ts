export const cn = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const fmtMoney = (v: number | null | undefined) => (v == null ? "—" : money.format(v));
export const fmtCompactMoney = (v: number | null | undefined) => (v == null ? "—" : `$${compact.format(v)}`);
export const fmtPercent = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 100)}%`);

/** "2026-12-15" (calendar date from the API) — formatted without any timezone conversion. */
export function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    const [y, m, day] = d.split("-").map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  }
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function fmtDateTime(d: string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function fmtRelative(d: string): string {
  const diff = (Date.now() - new Date(d).getTime()) / 1000;
  const abs = Math.abs(diff);
  const unit = abs < 3600 ? [Math.round(abs / 60), "min"] : abs < 86400 ? [Math.round(abs / 3600), "h"] : [Math.round(abs / 86400), "d"];
  return diff >= 0 ? `${unit[0]} ${unit[1]} ago` : `in ${unit[0]} ${unit[1]}`;
}

export const titleCase = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;
