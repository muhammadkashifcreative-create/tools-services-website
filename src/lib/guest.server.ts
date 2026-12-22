/**
 * Guest checkout: customers buy without signing up or logging in.
 *
 * - resolveCheckoutCustomer picks who an order belongs to: the logged-in
 *   account when there is one, otherwise the customer found (or created) by
 *   the email or phone number typed at checkout. Repeat customers land on the
 *   same user_id, so their order history and total spend add up.
 * - Order links (/order/<id>?t=<token>) are how a guest gets back to their
 *   order and download. The token is an HMAC of the purchase id, so only the
 *   person who placed the order holds a working link.
 *
 * Typing someone else's email never gives access to that person's account or
 * library: a guest only ever receives the link for the order they just paid.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { getRequest } from "@tanstack/react-start/server";
import { parseContact, type ParsedContact } from "@/lib/guest-contact";

function tokenSecret(): string {
  const secret = process.env.ORDER_LINK_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error("ORDER_LINK_SECRET is not configured");
  return secret;
}

export function orderToken(purchaseId: string): string {
  return createHmac("sha256", tokenSecret()).update(`order:${purchaseId}`).digest("base64url").slice(0, 32);
}

export function verifyOrderToken(purchaseId: string, token: string | null | undefined): boolean {
  if (!token) return false;
  const expected = Buffer.from(orderToken(purchaseId));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function orderPath(purchaseId: string): string {
  return `/order/${purchaseId}?t=${orderToken(purchaseId)}`;
}

/** The logged-in account's Supabase user id, or null for a guest. Never throws. */
export async function currentUserId(): Promise<{ userId: string; email: string } | null> {
  try {
    const { readSession } = await import("@/lib/direct-google-auth.server");
    const session = readSession(getRequest());
    if (!session?.email) return null;
    if (session.supabase_id) return { userId: session.supabase_id, email: session.email };
    const { findUserIdByEmail } = await import("@/lib/direct-auth-middleware.server");
    const id = await findUserIdByEmail(session.email);
    return id ? { userId: id, email: session.email } : null;
  } catch {
    return null;
  }
}

export type CheckoutCustomer = { userId: string; guest: boolean };

/**
 * Who this checkout belongs to. Logged-in shoppers keep using their account;
 * everyone else is matched on the email/phone they typed.
 */
export async function resolveCheckoutCustomer(input: { contact?: string; name?: string }): Promise<CheckoutCustomer> {
  const session = await currentUserId();
  if (session) return { userId: session.userId, guest: false };

  const contact = parseContact(input.contact ?? "");
  if (!contact) throw new Error("Enter a valid email address or phone number.");

  // Guest checkouts create customer records, so cap how fast one visitor can start them.
  const { rateLimit, getClientIp } = await import("@/lib/rate-limit.server");
  const ip = getClientIp(getRequest());
  const rl = await rateLimit(`guest-checkout:${ip}`, 30, 600);
  if (!rl.allowed) throw new Error("Too many checkout attempts. Please wait a few minutes and try again.");

  const userId = await findOrCreateCustomer(contact, (input.name ?? "").trim().slice(0, 80));
  return { userId, guest: true };
}

async function findOrCreateCustomer(contact: ParsedContact, name: string): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { findUserIdByEmail } = await import("@/lib/direct-auth-middleware.server");

  const existing = await findUserIdByEmail(contact.email);
  if (existing) {
    await fillMissingDetails(existing, contact, name);
    return existing;
  }

  const fallbackName = name || (contact.kind === "phone" ? contact.phone : contact.email.split("@")[0]);
  const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
    email: contact.email,
    email_confirm: true, // no verification email — guests never see one
    user_metadata: { name: fallbackName, phone: contact.phone, guest: true },
  });

  let userId = created?.user?.id ?? null;
  if (!userId) {
    // Two checkouts for the same contact can race; the loser picks up the winner's row.
    userId = await findUserIdByEmail(contact.email);
    if (!userId) throw new Error(`Couldn't save your details: ${error?.message ?? "unknown error"}`);
  }

  const { ensureProfile } = await import("@/lib/balance.server");
  await ensureProfile(userId).catch(console.error);
  await supabaseAdmin.from("profiles").update({ full_name: fallbackName }).eq("id", userId).is("full_name", null);
  return userId;
}

/** A returning guest may now give a name we didn't have — store it without overwriting anything. */
async function fillMissingDetails(userId: string, contact: ParsedContact, name: string) {
  if (!name) return;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin.auth.admin.getUserById(userId);
    const meta = (data?.user?.user_metadata ?? {}) as { name?: string; phone?: string | null; guest?: boolean };
    const placeholder = !meta.name || meta.name === contact.phone || meta.name === contact.email.split("@")[0];
    if (meta.guest && placeholder) {
      await supabaseAdmin.auth.admin.updateUserById(userId, { user_metadata: { ...meta, name } });
      await supabaseAdmin.from("profiles").update({ full_name: name }).eq("id", userId);
    }
  } catch { /* best-effort */ }
}
