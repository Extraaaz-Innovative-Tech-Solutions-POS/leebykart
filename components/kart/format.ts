/** Paise as rupees, Indian grouping, paise shown only when there are any. */
export function rupees(paise: number | null | undefined): string {
  const value = (paise ?? 0) / 100;
  const whole = Number.isInteger(value);
  return value.toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

/** Short form for tight spaces: ₹950, ₹12.4K, ₹3.2L, ₹1.1Cr. */
export function compactRupees(paise: number | null | undefined): string {
  const value = (paise ?? 0) / 100;
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${trim(abs / 1e7)}Cr`;
  if (abs >= 1e5) return `${sign}₹${trim(abs / 1e5)}L`;
  if (abs >= 1e4) return `${sign}₹${trim(abs / 1e3)}K`;
  return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
}

function trim(n: number) {
  return n.toFixed(1).replace(/\.0$/, "");
}

export function relativeDay(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  const days = Math.floor((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return `Today, ${date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}`;
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}
