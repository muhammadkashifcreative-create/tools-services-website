const API_ROOT = "https://api.telegram.org";

export function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

/**
 * Sends a Telegram message. Throws with Telegram's own error description on
 * failure (bad token, bad chat id, bot not a member of the chat, etc.) —
 * callers already do `.catch(console.error)`, so this makes real failures
 * show up in server logs instead of vanishing silently.
 */
export async function notifyTelegram(message: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.error("Telegram notify skipped: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set");
    return;
  }

  // Up to 3 tries: a dropped connection or Telegram rate limit/5xx shouldn't lose an alert.
  let res: Response | null = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      res = await fetch(`${API_ROOT}/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: "HTML" }),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok || (res.status < 500 && res.status !== 429)) break;
    } catch (e) {
      if (attempt === 3) throw e;
    }
    await new Promise((r) => setTimeout(r, attempt * 700));
  }
  if (!res) throw new Error("Telegram notify failed: no response");

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = (body as { description?: string }).description ?? `HTTP ${res.status}`;
    console.error(`Telegram notify failed: ${detail}`);
    throw new Error(`Telegram notify failed: ${detail}`);
  }
}

// Mask email: "user@example.com" → "use***@example.com"
function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  const visible = local.slice(0, Math.min(3, local.length));
  return `${visible}***@${domain}`;
}

// Escape user-provided text so it can't break Telegram's HTML parse mode
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function tgSignup(email: string, name: string) {
  return notifyTelegram(
    `🆕 <b>New Signup</b>\n👤 ${maskEmail(email)}\n📛 ${esc(name)}\n🕐 ${new Date().toUTCString()}`,
  );
}

export function tgCaseOpened(
  email: string,
  subject: string,
  category: string,
  priority: string,
  caseId: string,
) {
  return notifyTelegram(
    `🎫 <b>New Support Case</b>\n👤 ${maskEmail(email)}\n📋 ${esc(subject)}\n🏷 ${esc(category)} · ${esc(priority)}\n🆔 #${caseId.slice(0, 8).toUpperCase()}`,
  );
}

export function tgCaseReply(email: string, subject: string, caseId: string) {
  return notifyTelegram(
    `💬 <b>Customer Replied to Case</b>\n👤 ${maskEmail(email)}\n📋 ${esc(subject)}\n🆔 #${caseId.slice(0, 8).toUpperCase()}`,
  );
}

/**
 * Admin alert for a paid book order: who paid, how much, and what that
 * customer has spent with us so far (all paid, non-refunded orders).
 */
export async function tgBookSale(sale: {
  purchaseId: string;
  userId: string;
  bookTitle: string;
  paidUsd: number;
  quantity: number;
  instantDelivery: boolean;
}) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { contactLabel } = await import("@/lib/guest-contact");
  const { bookPurchasesTable } = await import("@/lib/book-purchases.server");

  const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(sale.userId);
  const meta = (authUser?.user?.user_metadata ?? {}) as { name?: string; guest?: boolean };
  const contact = contactLabel(authUser?.user?.email) || "unknown";
  const name = meta.name && meta.name !== contact ? meta.name : "";

  let orders = 0;
  let spent = 0;
  try {
    const purchases = await bookPurchasesTable();
    const { data } = await purchases.select("amount_usd, refund_status").eq("user_id", sale.userId).eq("status", "paid");
    for (const r of (data ?? []) as Array<{ amount_usd: number; refund_status?: string | null }>) {
      if (r.refund_status === "refunded") continue;
      orders += 1;
      spent += Number(r.amount_usd ?? 0);
    }
  } catch { /* totals are a nice-to-have */ }

  const lines = [
    `💰 <b>Payment received — $${sale.paidUsd.toFixed(2)}</b>`,
    `📚 ${esc(sale.bookTitle)}${sale.quantity > 1 ? ` ×${sale.quantity}` : ""}`,
    `👤 ${name ? `${esc(name)} · ` : ""}${esc(contact)}${meta.guest ? " (guest)" : ""}`,
    `📊 Customer total: $${spent.toFixed(2)} across ${orders} order${orders === 1 ? "" : "s"}`,
    `🆔 #${sale.purchaseId.slice(0, 8).toUpperCase()}`,
  ];
  if (!sale.instantDelivery) lines.push("⚠️ NEEDS DELIVERY — fulfil it in Admin → Sales");
  return notifyTelegram(lines.join("\n"));
}
