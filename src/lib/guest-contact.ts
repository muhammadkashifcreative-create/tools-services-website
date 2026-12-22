/**
 * Guest checkout contacts — shared by server and client code.
 *
 * Customers can order with just an email or a phone number. Every customer
 * still gets a row in Supabase auth (so purchase history, spend totals, the
 * admin panel and refunds keep working off one user_id). Phone-only
 * customers get a placeholder address on PHONE_EMAIL_DOMAIN, which is never
 * emailed — see sendEmail in email.server.ts.
 */
export const PHONE_EMAIL_DOMAIN = "phone.socialpadu.my";

export type ParsedContact =
  | { kind: "email"; email: string; phone: null }
  | { kind: "phone"; email: string; phone: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Reads what the customer typed as an email or a phone number. Null when it is neither. */
export function parseContact(input: string): ParsedContact | null {
  const raw = input.trim();
  if (!raw) return null;
  if (raw.includes("@")) {
    const email = raw.toLowerCase();
    return EMAIL_RE.test(email) && email.length <= 254 ? { kind: "email", email, phone: null } : null;
  }
  // Phone: digits with optional +, spaces, dashes, dots and brackets.
  if (!/^\+?[\d\s\-().]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return { kind: "phone", email: `${digits}@${PHONE_EMAIL_DOMAIN}`, phone: `+${digits}` };
}

/** True for the placeholder addresses phone-only customers are stored under. */
export function isPhoneEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase().endsWith(`@${PHONE_EMAIL_DOMAIN}`);
}

/** How to show a customer's contact: their email, or "+<phone>" for phone-only customers. */
export function contactLabel(email: string | null | undefined): string {
  if (!email) return "";
  return isPhoneEmail(email) ? `+${email.split("@")[0]}` : email;
}
