/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { MessageCircle, Share2, Copy, Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ProductImage } from "@/components/site/ProductCard";
import { SiteLayout } from "@/components/site/SiteLayout";
import { supabase } from "@/integrations/supabase/client";
import { buildWhatsAppUrl, effectiveBookingAmount, isValidIndianMobile } from "@/lib/booking";
import { formatINR } from "@/lib/format";
import { loadRazorpay } from "@/lib/load-razorpay";
import {
  createRazorpayOrder,
  getPaymentConfig,
  verifyRazorpayPayment,
} from "@/lib/payments.functions";
import { productQuery, siteQuery } from "@/lib/store.queries";
import { parseSpecs } from "@/lib/types";

export const Route = createFileRoute("/product/$slug")({
  loader: async ({ context, params }) => {
    const [, d, pay] = await Promise.all([
      context.queryClient.ensureQueryData(siteQuery()),
      context.queryClient.ensureQueryData(productQuery(params.slug)),
      getPaymentConfig(),
    ]);
    if (!d.product) throw notFound();
    return {
      pay,
      product: d.product,
      name: d.product.name,
      desc: d.product.short_description ?? "",
    };
  },
  head: ({ loaderData, params }) => {
    const product = loaderData?.product;
    const productUrl = `https://ktl-private-limited.onrender.com/product/${params.slug}`;
    const imageUrl = product?.images?.[0] ?? "";
    return {
      links: [{ rel: "canonical", href: productUrl }],
      meta: [
        { title: `${loaderData?.name ?? "Product"} — KTL PRIVATE LIMITED` },
        { name: "description", content: loaderData?.desc ?? "Product details" },
        { property: "og:type", content: "product" },
        { property: "og:title", content: loaderData?.name ?? "Product" },
        { property: "og:description", content: loaderData?.desc ?? "Product details" },
        { property: "og:url", content: productUrl },
        ...(imageUrl
          ? [
              { property: "og:image", content: imageUrl },
              { property: "og:image:alt", content: loaderData?.name ?? "Product" },
            ]
          : []),
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: loaderData?.name ?? "Product" },
        { name: "twitter:description", content: loaderData?.desc ?? "Product details" },
        ...(imageUrl ? [{ name: "twitter:image", content: imageUrl }] : []),
      ],
    };
  },
  component: ProductPage,
});

function ProductPage() {
  const navigate = useNavigate();
  const { slug } = Route.useParams();
  const { pay } = Route.useLoaderData();
  const { data: site } = useSuspenseQuery(siteQuery());
  const { data } = useSuspenseQuery(productQuery(slug));
  const p = data.product!;
  const s = site.settings;
  const [img, setImg] = useState(0);
  const [buyNowQuantity, setBuyNowQuantity] = useState(1);
  const productSpecs = parseSpecs(p.specifications);
  const fashionColors = (
    productSpecs.find((x) => x.label.toLowerCase() === "fashion colors")?.value || ""
  )
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const fashionSizes = (
    productSpecs.find((x) => x.label.toLowerCase() === "fashion sizes")?.value || ""
  )
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const [selectedColor, setSelectedColor] = useState("");
  const [selectedSize, setSelectedSize] = useState("");
  const selectedVariant = {
    ...(selectedColor ? { Color: selectedColor } : {}),
    ...(selectedSize ? { Size: selectedSize } : {}),
  };
  const [wishlisted, setWishlisted] = useState(false);
  const [wishlistBusy, setWishlistBusy] = useState(false);

  const addProductToCart = async (goToCheckout = false) => {
    if (fashionColors.length && !selectedColor) {
      toast.error("Please select a color.");
      return;
    }
    if (fashionSizes.length && !selectedSize) {
      toast.error("Please select a size.");
      return;
    }
    if (goToCheckout) {
      const quantity = Math.min(
        Math.max(1, buyNowQuantity),
        Math.max(1, Number(p.stock_quantity || 1)),
        50,
      );
      const checkoutUrl = `/checkout?mode=single&productId=${encodeURIComponent(p.id)}&quantity=${quantity}&selected_variant=${encodeURIComponent(JSON.stringify(selectedVariant))}`;

      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        window.location.assign(`/customer-login?returnTo=${encodeURIComponent(checkoutUrl)}`);
        return;
      }

      await navigate({ to: checkoutUrl as any });
      return;
    }

    const { addToCustomerCart } = await import("@/lib/customer-cart");
    const result = await addToCustomerCart({ productId: p.id, quantity: 1, selectedVariant });

    if (!result.success) {
      if (result.reason === "login-required") {
        window.location.assign("/customer-login");
        return;
      }

      console.error("Add to cart failed:", result);
      toast.error(`Cart error: ${result.reason}${result.error ? ` - ${result.error}` : ""}`);
      return;
    }

    toast.success("Added to cart!");
  };

  useEffect(() => {
    let active = true;
    const recordView = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !active) return;
      const db = supabase as any;
      await db
        .from("customer_recently_viewed")
        .upsert(
          { user_id: user.id, product_id: p.id, viewed_at: new Date().toISOString() },
          { onConflict: "user_id,product_id" },
        );
      const { data } = await db
        .from("customer_wishlist")
        .select("id")
        .eq("user_id", user.id)
        .eq("product_id", p.id)
        .maybeSingle();
      if (active) setWishlisted(Boolean(data));
    };
    void recordView();
    return () => {
      active = false;
    };
  }, [p.id]);

  async function toggleWishlist() {
    setWishlistBusy(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        window.location.href = "/customer-login";
        return;
      }
      const db = supabase as any;
      if (wishlisted) {
        const { error } = await db
          .from("customer_wishlist")
          .delete()
          .eq("user_id", user.id)
          .eq("product_id", p.id);
        if (error) throw error;
        setWishlisted(false);
        window.dispatchEvent(new Event("ktl-wishlist-updated"));
        toast.success("Removed from wishlist");
      } else {
        const { error } = await db
          .from("customer_wishlist")
          .upsert(
            { user_id: user.id, product_id: p.id },
            { onConflict: "user_id,product_id", ignoreDuplicates: true },
          );
        if (error) throw error;
        setWishlisted(true);
        window.dispatchEvent(new Event("ktl-wishlist-updated"));
        toast.success("Added to wishlist");
      }
    } catch (error) {
      console.error("Wishlist update error:", error);
      const details = error as {
        message?: string;
        code?: string;
        details?: string;
        hint?: string;
      };
      toast.error(
        `Wishlist error: ${details?.message || "Unknown error"} | Code: ${details?.code || "N/A"} | Details: ${details?.details || "N/A"} | Hint: ${details?.hint || "N/A"}`,
      );
    } finally {
      setWishlistBusy(false);
    }
  }
  const [method, setMethod] = useState<"qr" | "razorpay">("qr");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [utr, setUtr] = useState("");
  const [busy, setBusy] = useState(false);
  const [ref, setRef] = useState<string | null>(null);
  const price = Number(p.price);
  const productUrl = `https://ktl-private-limited.onrender.com/product/${p.slug}`;
  const shareText = `${p.name}\nPrice: ${formatINR(price)}\n${productUrl}`;
  const booking = effectiveBookingAmount(
    p.booking_amount_enabled,
    price,
    p.booking_amount != null ? Number(p.booking_amount) : null,
    s ? Number(s.default_booking_amount) : 0,
  );
  const onlineOk = pay.razorpayEnabled && s?.online_payments_enabled;
  const wa = buildWhatsAppUrl(s?.whatsapp_number, {
    greeting: s?.whatsapp_message,
    productName: p.name,
    price,
    bookingAmount: booking ?? undefined,
    orderRef: ref ?? undefined,
  });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!p.booking_amount_enabled) {
      toast.error("Booking is disabled for this product.");
      return;
    }
    if (name.trim().length < 2) {
      toast.error("Please enter your name.");
      return;
    }
    if (!isValidIndianMobile(phone)) {
      toast.error("Enter a valid 10-digit mobile number.");
      return;
    }
    setBusy(true);
    try {
      const { data: r, error } = await supabase.rpc("create_booking", {
        _product_id: p.id,
        _customer_name: name,
        _customer_phone: phone,
        _payment_method: method,
        ...(utr ? { _qr_transaction_ref: utr } : {}),
      });
      if (error) throw new Error(error.message);
      const orderRef = (r as { order_ref: string }).order_ref;
      if (method === "qr") {
        setRef(orderRef);
        toast.success("Booking submitted!");
        return;
      }
      const o = await createRazorpayOrder({ data: { orderRef, phone } });
      if (!(await loadRazorpay()) || !window.Razorpay)
        throw new Error("Could not load payment window.");
      const rz = new window.Razorpay({
        key: o.keyId,
        order_id: o.razorpayOrderId,
        amount: o.amount,
        currency: "INR",
        name: "KTL PRIVATE LIMITED",
        description: o.productName,
        prefill: { name: o.customerName, contact: o.customerPhone },
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            const v = await verifyRazorpayPayment({ data: resp });
            setRef(orderRef);
            toast.success(
              v.status === "paid"
                ? "Payment verified!"
                : "Payment processing — we'll confirm shortly.",
            );
          } catch (err) {
            toast.error((err as Error).message);
          }
        },
      });
      rz.on("payment.failed", () =>
        toast.error("Payment failed. You can retry from Track booking."),
      );
      rz.open();
      setRef(orderRef);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SiteLayout>
      <div className="container-page grid gap-10 py-10 lg:grid-cols-2">
        <div>
          <div className="aspect-square rounded-2xl border border-border bg-card p-6">
            <ProductImage src={p.images[img]} alt={p.name} className="h-full w-full" />
          </div>
          <div className="mt-3 flex gap-2">
            {p.images.map((u, i) => (
              <button
                key={u}
                onClick={() => setImg(i)}
                className={`size-16 rounded-lg border bg-card p-1 ${i === img ? "border-primary" : "border-border"}`}
              >
                <img src={u} alt="" className="h-full w-full object-contain" />
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-5">
          {p.category && (
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              {p.category.name}
            </p>
          )}
          <h1 className="text-3xl font-bold">{p.name}</h1>
          <p className="font-display text-3xl font-bold">
            {formatINR(price)}{" "}
            {p.mrp && (
              <span className="text-base text-muted-foreground line-through">
                {formatINR(Number(p.mrp))}
              </span>
            )}
          </p>
          <p className="text-muted-foreground">{p.short_description}</p>
          {(fashionColors.length > 0 || fashionSizes.length > 0) && (
            <div className="space-y-3 rounded-lg border p-3">
              {fashionColors.length > 0 && (
                <div className="space-y-1">
                  <label className="text-sm font-medium">Color *</label>
                  <select
                    className="h-11 w-full rounded-md border bg-background px-3"
                    value={selectedColor}
                    onChange={(e) => setSelectedColor(e.target.value)}
                  >
                    <option value="">Select Color</option>
                    {fashionColors.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {fashionSizes.length > 0 && (
                <div className="space-y-1">
                  <label className="text-sm font-medium">Size *</label>
                  <select
                    className="h-11 w-full rounded-md border bg-background px-3"
                    value={selectedSize}
                    onChange={(e) => setSelectedSize(e.target.value)}
                  >
                    <option value="">Select Size</option>
                    {fashionSizes.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
          <div className="mb-3 flex items-center gap-3">
            <label htmlFor="buy-now-quantity" className="text-sm font-medium">
              Buy Now Quantity
            </label>
            <input
              id="buy-now-quantity"
              type="number"
              min={1}
              max={Math.min(50, Math.max(1, Number(p.stock_quantity || 1)))}
              value={buyNowQuantity}
              onChange={(event) => {
                const value = Number(event.target.value);
                setBuyNowQuantity(
                  Math.min(
                    50,
                    Math.max(1, Number(p.stock_quantity || 1)),
                    Math.max(1, Number.isFinite(value) ? Math.floor(value) : 1),
                  ),
                );
              }}
              className="h-10 w-20 rounded-md border bg-background px-3 text-sm"
            />
            <span className="text-xs text-muted-foreground">
              Available stock: {p.stock_quantity}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={toggleWishlist}
              disabled={wishlistBusy}
            >
              <Heart className={`mr-2 size-4 ${wishlisted ? "fill-current text-red-500" : ""}`} />
              {wishlisted ? "Remove from Wishlist" : "Add to Wishlist"}
            </Button>
            <Button type="button" onClick={() => void addProductToCart(false)}>
              Add to Cart
            </Button>
            <Button type="button" onClick={() => void addProductToCart(true)}>
              Buy Now
            </Button>
            <Button
              type="button"
              variant="whatsapp"
              onClick={async () => {
                const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

                if (
                  typeof navigator.share !== "function" ||
                  typeof navigator.canShare !== "function"
                ) {
                  window.open(whatsappUrl, "_blank", "noopener,noreferrer");
                  return;
                }

                try {
                  const imageUrl = p.images?.[0];
                  if (!imageUrl) throw new Error("Product photo is not available.");

                  const response = await fetch(imageUrl);
                  if (!response.ok) throw new Error("Could not load product photo.");

                  const blob = await response.blob();
                  const extension = blob.type.split("/")[1]?.split(";")[0] || "jpg";
                  const file = new File([blob], `product.${extension}`, {
                    type: blob.type || "image/jpeg",
                  });

                  if (!navigator.canShare({ files: [file] })) {
                    window.location.href = whatsappUrl;
                    return;
                  }

                  await navigator.share({
                    files: [file],
                    title: p.name,
                    text: shareText,
                  });
                } catch (error) {
                  if (error instanceof Error && error.name === "AbortError") return;
                  toast.error("Photo sharing failed. Opening WhatsApp link instead.");
                  window.location.href = whatsappUrl;
                }
              }}
            >
              <Share2 className="mr-2 size-4" /> Share on WhatsApp
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(productUrl);
                  toast.success("Product link copied!");
                } catch {
                  toast.error("Could not copy link. Please copy the URL from your browser.");
                }
              }}
            >
              <Copy className="mr-2 size-4" /> Copy Link
            </Button>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            {[
              ["Brand", p.brand],
              ["Model", p.model],
              ["Quality", p.quality],
              ["Warranty", p.warranty],
              ["Stock", p.stock_quantity > 0 ? `${p.stock_quantity} available` : "Out of stock"],
            ]
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="rounded-lg bg-secondary p-2">
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
          </dl>
          {p.booking_amount_enabled && (
            <div
              id="book"
              className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-card"
            >
              <div className="flex justify-between">
                <span>Booking amount</span>
                <b className="text-primary">{formatINR(booking ?? 0)}</b>
              </div>
              {ref ? (
                <div className="space-y-3 rounded-xl bg-primary-soft p-4">
                  <p className="font-semibold">Your order reference</p>
                  <p className="font-display text-2xl font-bold text-primary">{ref}</p>
                  <p className="text-sm text-muted-foreground">Save this to track your booking.</p>
                </div>
              ) : (
                <form onSubmit={submit} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant={method === "qr" ? "default" : "outline"}
                      onClick={() => setMethod("qr")}
                    >
                      UPI QR
                    </Button>
                    <Button
                      type="button"
                      variant={method === "razorpay" ? "default" : "outline"}
                      disabled={!onlineOk}
                      onClick={() => setMethod("razorpay")}
                    >
                      Pay online
                    </Button>
                  </div>
                  {method === "qr" && (
                    <div className="space-y-2 text-center">
                      {s?.qr_image_url ? (
                        <img
                          src={s.qr_image_url}
                          alt="Payment QR code"
                          className="mx-auto size-56 rounded-lg border border-border object-contain"
                        />
                      ) : (
                        <p className="rounded-lg bg-muted p-6 text-sm text-muted-foreground">
                          Payment QR will be available soon.
                        </p>
                      )}
                      {s?.upi_id && <p className="text-sm font-semibold">UPI ID: {s.upi_id}</p>}
                      {s?.payment_instructions && (
                        <p className="whitespace-pre-line text-sm">{s.payment_instructions}</p>
                      )}
                      {s?.qr_promo_message && (
                        <p className="text-sm text-muted-foreground">{s.qr_promo_message}</p>
                      )}
                      <Input
                        placeholder="UPI transaction / UTR reference (optional)"
                        value={utr}
                        onChange={(e) => setUtr(e.target.value)}
                        maxLength={30}
                      />
                    </div>
                  )}
                  <Input
                    placeholder="Your name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={100}
                  />
                  <Input
                    placeholder="Mobile number"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    maxLength={15}
                  />
                  <Button
                    type="submit"
                    className="w-full"
                    size="lg"
                    disabled={busy || p.stock_quantity <= 0}
                  >
                    {busy
                      ? "Please wait…"
                      : method === "qr"
                        ? "Book Now"
                        : `Pay ${formatINR(booking ?? 0)} securely`}
                  </Button>
                </form>
              )}
              {wa && (
                <Button asChild variant="whatsapp" className="w-full">
                  <a href={wa} target="_blank" rel="noopener noreferrer">
                    <MessageCircle /> WhatsApp support
                  </a>
                </Button>
              )}
            </div>
          )}
          {p.description && (
            <div>
              <h2 className="mb-2 text-xl font-bold">Description</h2>
              <p className="whitespace-pre-line text-muted-foreground">{p.description}</p>
            </div>
          )}
          {parseSpecs(p.specifications).length > 0 && (
            <table className="w-full text-sm">
              <tbody>
                {parseSpecs(p.specifications).map((x) => (
                  <tr key={x.label} className="border-b border-border">
                    <td className="py-2 text-muted-foreground">{x.label}</td>
                    <td className="py-2 font-medium">{x.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </SiteLayout>
  );
}
