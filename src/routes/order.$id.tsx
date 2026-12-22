import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { BookOpen, Bookmark, Check, CheckCircle2, Clock, Copy, Download, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { SiteHeader } from "@/components/SiteHeader";
import { SiteFooter } from "@/components/SiteFooter";
import { getOrderStatus, type OrderStatus } from "@/lib/books.functions";

/**
 * A customer's private order page — where guests (and everyone else) land
 * after paying. The `t` token in the link is what grants access, so there is
 * no login: bookmark the page to come back for the download.
 */
export const Route = createFileRoute("/order/$id")({
  validateSearch: (search: Record<string, unknown>): { t?: string } =>
    typeof search.t === "string" ? { t: search.t } : {},
  head: () => ({
    meta: [{ title: "Your order — Social Padu" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: OrderPage,
});

function OrderPage() {
  const { id } = Route.useParams();
  const { t } = Route.useSearch();
  const fetchOrder = useServerFn(getOrderStatus);

  // After a 3-D Secure redirect Stripe adds its own params; keep only our link.
  useEffect(() => {
    if (typeof window === "undefined" || !t) return;
    if (new URLSearchParams(window.location.search).has("payment_intent")) {
      window.history.replaceState(null, "", `/order/${id}?t=${encodeURIComponent(t)}`);
    }
  }, [id, t]);

  const { data: order, error, isLoading } = useQuery({
    queryKey: ["order", id, t],
    queryFn: () => fetchOrder({ data: { purchaseId: id, token: t ?? "" } }),
    enabled: !!t,
    retry: 1,
    // Keep checking while the payment settles or the book is being prepared.
    refetchInterval: (q) => {
      const o = q.state.data as OrderStatus | undefined;
      if (!o) return false;
      if (o.status === "pending") return 3000;
      if (o.status === "paid" && o.delivery_status !== "delivered") return 30000;
      return false;
    },
  });

  return (
    <div className="min-h-dvh bg-background">
      <SiteHeader />
      <Toaster />
      <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6 sm:py-16">
        {!t || error ? (
          <Notice
            icon={<XCircle className="h-10 w-10 text-destructive" />}
            title="Order not found"
            text={error ? (error as Error).message : "This order link is incomplete. Use the full link from your checkout."}
          />
        ) : isLoading || !order ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-sm text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin text-primary" />
            Loading your order…
          </div>
        ) : (
          <OrderCard order={order} />
        )}
      </div>
      <SiteFooter />
    </div>
  );
}

function OrderCard({ order }: { order: OrderStatus }) {
  const paid = order.status === "paid" && !order.refunded;
  const ready = paid && !!order.download_url;

  const header = order.refunded
    ? { icon: <XCircle className="h-10 w-10 text-muted-foreground" />, title: "This order was refunded", text: "The payment was returned, so the download is no longer available." }
    : order.status === "failed"
      ? { icon: <XCircle className="h-10 w-10 text-destructive" />, title: "Payment didn't go through", text: "You haven't been charged. You can try again from the book page." }
      : order.status === "pending"
        ? { icon: <Loader2 className="h-10 w-10 animate-spin text-primary" />, title: "Confirming your payment…", text: "This usually takes a few seconds. Keep this page open." }
        : ready
          ? { icon: <CheckCircle2 className="h-10 w-10 text-emerald-500" />, title: "Thank you — your book is ready!", text: "Your payment was received. Download your book below." }
          : { icon: <Clock className="h-10 w-10 text-primary" />, title: "Payment received — thank you!", text: "We're preparing your book now. This page updates by itself as soon as it's ready." };

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-soft sm:p-8">
      <div className="flex flex-col items-center text-center">
        {header.icon}
        <h1 className="mt-4 text-2xl font-bold tracking-tight">{header.title}</h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">{header.text}</p>
      </div>

      <div className="mt-8 flex gap-4 rounded-xl border border-border/60 p-4">
        <div className="w-16 shrink-0 overflow-hidden rounded-lg border border-border/60">
          {order.book.cover_url ? (
            <img src={order.book.cover_url} alt={`${order.book.title} cover`} className="aspect-3/4 w-full object-cover" />
          ) : (
            <div className="flex aspect-3/4 w-full items-center justify-center" style={{ background: "var(--gradient-card)" }}>
              <BookOpen className="h-5 w-5 text-primary/60" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-bold leading-snug">{order.book.title}</p>
          {order.book.author && <p className="text-xs text-muted-foreground">by {order.book.author}</p>}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Order #{order.id.slice(0, 8).toUpperCase()}</span>
            {order.quantity > 1 && <span>{order.quantity} copies</span>}
            <span className="font-semibold text-foreground tabular-nums">${order.amount_usd.toFixed(2)} USD</span>
          </div>
        </div>
      </div>

      {ready && (
        <a
          href={order.download_url!}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl px-6 py-3.5 text-sm font-bold text-white shadow-glow transition hover:opacity-90"
          style={{ background: "var(--gradient-accent)" }}
        >
          <Download className="h-4 w-4" /> Download your book
        </a>
      )}

      {paid && <SaveLink />}

      {(order.status === "failed" || order.refunded) && order.book.slug && (
        <Link
          to="/books/$slug"
          params={{ slug: order.book.slug }}
          className="mt-6 flex w-full items-center justify-center rounded-xl border border-border/60 px-6 py-3 text-sm font-semibold hover:bg-accent"
        >
          Back to the book
        </Link>
      )}

      <p className="mt-6 text-center text-xs text-muted-foreground">
        Need help? <Link to="/contact" className="font-semibold text-primary hover:underline">Contact us</Link> with your order number.
      </p>
    </div>
  );
}

/** Guests have no account, so this link is how they get back to their download. */
function SaveLink() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      toast.success("Order link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy — bookmark this page instead.");
    }
  };
  return (
    <div className="mt-6 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
      <p className="flex items-center gap-1.5 font-semibold">
        <Bookmark className="h-4 w-4 text-primary" /> Save this page
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        This private link is your access to your order — bookmark it or copy it to download your book again later.
      </p>
      <button
        type="button"
        onClick={copy}
        className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-background px-3 py-2 text-xs font-semibold hover:bg-accent"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy order link"}
      </button>
    </div>
  );
}

function Notice({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="py-16 text-center">
      <div className="flex justify-center">{icon}</div>
      <h1 className="mt-4 text-2xl font-bold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{text}</p>
      <Link to="/books" className="mt-6 inline-block text-sm font-semibold text-primary hover:underline">Browse books</Link>
    </div>
  );
}
