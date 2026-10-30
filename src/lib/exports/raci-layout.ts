/**
 * Layout helpers for the RACI matrix in the PDF. Pure.
 *
 * Column headers are narrow, so a long stakeholder name is never cut off ("Project Spons"): a long name gets a short code
 * (its initials) and the matrix is followed by a legend that spells every code out.
 */
export interface RaciHeader {
  /** What the column header shows. */
  label: string;
  /** The full name, when `label` is a code for it; null when the header already is the name. */
  full: string | null;
}

const MAX_HEADER = 12;

const initials = (name: string) =>
  name
    .split(/[\s/&,-]+/)
    .filter((w) => /[A-Za-z0-9]/.test(w))
    .map((w) => w.replace(/[^A-Za-z0-9]/g, "")[0]?.toUpperCase() ?? "")
    .join("");

export function raciHeaders(names: readonly string[]): RaciHeader[] {
  const used = new Set(names.filter((n) => n.length <= MAX_HEADER));
  return names.map((name) => {
    if (name.length <= MAX_HEADER) return { label: name, full: null };
    let code = initials(name) || name.slice(0, 3).toUpperCase();
    let candidate = code;
    for (let n = 2; used.has(candidate); n++) candidate = `${code}${n}`;
    code = candidate;
    used.add(code);
    return { label: code, full: name };
  });
}

/**
 * Splits `items` into pages of at most `max`, as evenly as possible, so the last page is never a lone row: 31 rows are
 * 16 + 15, not 30 + 1.
 */
export function balancedPages<T>(items: readonly T[], max: number): T[][] {
  if (items.length === 0) return [[]];
  const pages = Math.ceil(items.length / max);
  const per = Math.ceil(items.length / pages);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += per) out.push(items.slice(i, i + per));
  return out;
}
