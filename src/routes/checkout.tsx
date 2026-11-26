/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, redirect, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  getPaymentConfig,
  createRazorpayOrder,
  verifyRazorpayPayment,
} from "@/lib/payments.functions";
import { loadRazorpay } from "@/lib/load-razorpay";

export const Route = createFileRoute("/checkout")({
  beforeLoad: async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw redirect({ to: "/customer-login" });
  },
  loader: async () => {
    const payment = await getPaymentConfig();
    return { payment };
  },
  component: CheckoutPage,
});

type DeliveryLine = {
  cart_item_id?: string | null;
  product_id: string;
  product_name: string;
  quantity: number;
  base_charge: number;
  additional_charge: number;
  delivery_charge: number;
};

type Address = {
  id: string;
  recipient_name: string;
  phone: string;
  address_line1: string;
  address_line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  postal_code: string;
  delivery_instructions: string | null;
  is_default: boolean;
};

function CheckoutPage() {
  const { payment } = Route.useLoaderData();
  const navigate = useNavigate();
  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const singleMode = params.get("mode") === "single";
  const singleProductId = params.get("productId") || "";
  const singleQuantity = Math.min(50, Math.max(1, Number(params.get("quantity") || 1)));
  const selectedVariantRaw = params.get("selected_variant") || "{}";
  const selectedVariant = useMemo((): Record<string, string> => {
    try {
      const parsed = JSON.parse(selectedVariantRaw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      return {};
    }
    return {};
  }, [selectedVariantRaw]);
  const [singleQuoteId, setSingleQuoteId] = useState("");
  const [quoteReady, setQuoteReady] = useState(false);
  const [singleProductName, setSingleProductName] = useState("");
  const [singleProductImage, setSingleProductImage] = useState("");

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [addressId, setAddressId] = useState("");
  const [method, setMethod] = useState<"qr" | "razorpay">("qr");
  const [utr, setUtr] = useState("");
  const [settings, setSettings] = useState<any>(null);
  const [subtotal, setSubtotal] = useState(0);
  const [delivery, setDelivery] = useState(0);
  const [tax, setTax] = useState(0);
  const [total, setTotal] = useState(0);
  const [deliveryBreakdown, setDeliveryBreakdown] = useState<DeliveryLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const refreshQuote = useCallback(async () => {
    if (singleMode) {
      setQuoteReady(false);
      setSingleQuoteId("");
    }
    const { data, error } = singleMode
      ? await (supabase as any).rpc("get_single_product_checkout_quote", {
          _product_id: singleProductId,
          _quantity: singleQuantity,
          _selected_variant: selectedVariant,
        })
      : await (supabase as any).rpc("get_purchase_checkout_quote");
    if (error) throw error;

    const quote = data as any;
    if (!quote || typeof quote !== "object") {
      throw new Error("Checkout price quote is invalid. Please try again.");
    }
    if (singleMode) {
      const quoteId = String(quote.quote_id || "");
      const quotedSubtotal = Number(quote.subtotal);
      const quotedTotal = Number(quote.total_amount);
      if (
        !quoteId ||
        !Number.isFinite(quotedSubtotal) ||
        !Number.isFinite(quotedTotal) ||
        quotedSubtotal <= 0 ||
        quotedTotal <= 0
      ) {
        throw new Error("Product price could not be verified. Please try again later.");
      }
      setSingleQuoteId(quoteId);
      setQuoteReady(true);
      setSingleProductName(String(quote.product_name || "Selected Product"));
      setSingleProductImage(String(quote.product_image || ""));
    }
    setSubtotal(Number(quote.subtotal || 0));
    setDelivery(Number(quote.delivery_charge || 0));
    setTax(Number(quote.tax_amount || 0));
    setTotal(Number(quote.total_amount || 0));
    setDeliveryBreakdown(Array.isArray(quote.delivery_breakdown) ? quote.delivery_breakdown : []);
    setSettings((current: any) => ({
      ...(current || {}),
      gst_enabled: Boolean(quote.gst_enabled),
      gst_rate: Number(quote.gst_rate || 0),
    }));
  }, [singleMode, singleProductId, singleQuantity, selectedVariant]);

  useEffect(() => {
    void (async () => {
      const db = supabase as any;
      const { data: userData } = await supabase.auth.getUser();
      const [addressResult, settingsResult] = await Promise.all([
        userData.user
          ? db
              .from("customer_addresses")
              .select("*")
              .eq("user_id", userData.user.id)
              .order("is_default", { ascending: false })
          : Promise.resolve({ data: null, error: null }),
        db.from("store_settings").select("*").limit(1).maybeSingle(),
      ]);

      if (addressResult.error) setMessage(addressResult.error.message);
      else {
        const list = (addressResult.data || []) as Address[];
        setAddresses(list);
        setAddressId(list.find((a) => a.is_default)?.id || list[0]?.id || "");
      }

      if (settingsResult.error) setMessage(settingsResult.error.message);
      else setSettings(settingsResult.data);

      if (userData.user) {
        try {
          await refreshQuote();
        } catch (error) {
          setMessage((error as Error).message || "Could not calculate checkout total.");
        }
      }

      setLoading(false);
    })();
  }, [refreshQuote]);

  async function submit() {
    setMessage("");
    if (singleMode && (!quoteReady || !singleQuoteId || total <= 0)) {
      setMessage("Product price is not verified yet. Please refresh checkout and try again.");
      return;
    }
    if (!addressId) {
      setMessage("Please add and select a delivery address in My Account.");
      return;
    }
    if (method === "qr" && !utr.trim()) {
      setMessage("Please enter your UTR / transaction reference.");
      return;
    }
    if (method === "qr" && !settings?.qr_payments_enabled) {
      setMessage("UPI QR payment is currently unavailable.");
      return;
    }
    if (method === "razorpay" && (!payment.razorpayEnabled || !settings?.online_payments_enabled)) {
      setMessage("Online payment is currently unavailable.");
      return;
    }

    setBusy(true);
    try {
      const { data: result, error } = singleMode
        ? await (supabase as any).rpc("create_single_product_purchase_order", {
            _quote_id: singleQuoteId,
            _address_id: addressId,
            _payment_method: method,
            _utr: method === "qr" ? utr.trim() : null,
          })
        : await (supabase as any).rpc("create_purchase_order", {
            _address_id: addressId,
            _payment_method: method,
            _utr: method === "qr" ? utr.trim() : null,
          });
      if (error) throw error;

      const order = result as { order_ref: string; total_amount: number };
      if (method === "qr") {
        setMessage(`Order ${order.order_ref} submitted. Payment is awaiting admin verification.`);
        setTotal(0);
        return;
      }

      const { data: userData } = await supabase.auth.getUser();
      const phone = addresses.find((a) => a.id === addressId)?.phone || "";
      const razorpayOrder = await createRazorpayOrder({
        data: { orderRef: order.order_ref, phone },
      });

      if (!(await loadRazorpay()) || !(window as any).Razorpay) {
        throw new Error("Could not load the online payment window.");
      }

      const checkout = new (window as any).Razorpay({
        key: razorpayOrder.keyId,
        order_id: razorpayOrder.razorpayOrderId,
        amount: razorpayOrder.amount,
        currency: "INR",
        name: "KTL PRIVATE LIMITED",
        description: `Order ${order.order_ref}`,
        prefill: {
          name: addresses.find((a) => a.id === addressId)?.recipient_name || "",
          contact: phone,
          email: userData.user?.email || "",
        },
        handler: async (response: any) => {
          try {
            await verifyRazorpayPayment({ data: response });
            setMessage(`Payment verified for order ${order.order_ref}.`);
            setTotal(0);
          } catch (error) {
            setMessage((error as Error).message);
          }
        },
      });
      checkout.on("payment.failed", () => setMessage("Payment failed. Please retry."));
      checkout.open();
    } catch (error) {
      const errorMessage = (error as Error).message || "Checkout failed.";
      if (
        errorMessage.toLowerCase().includes("quote") ||
        errorMessage.toLowerCase().includes("cart") ||
        errorMessage.toLowerCase().includes("product")
      ) {
        try {
          await refreshQuote();
          setMessage(
            "Cart or delivery quote changed. Updated total is shown above. Please review it and place the order again.",
          );
        } catch (refreshError) {
          setMessage((refreshError as Error).message || errorMessage);
        }
      } else {
        setMessage(errorMessage);
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading)
    return <main className="container mx-auto max-w-3xl px-4 py-8">Loading checkout...</main>;

  return (
    <main className="container mx-auto max-w-3xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">Checkout</h1>
      {message && (
        <p role="status" className="mb-4 rounded-lg border p-3 text-sm">
          {message}
        </p>
      )}

      {addresses.length === 0 ? (
        <section className="rounded-lg border p-5">
          <p className="mb-3">Please add a delivery address before checkout.</p>
          <Link className="underline" to="/account">
            Go to My Account → Add Address
          </Link>
        </section>
      ) : (
        <>
          <section className="mb-6 rounded-lg border p-4">
            <h2 className="mb-3 font-semibold">Delivery Address</h2>
            <div className="space-y-2">
              {addresses.map((address) => (
                <label key={address.id} className="flex cursor-pointer gap-3 rounded-md border p-3">
                  <input
                    type="radio"
                    name="address"
                    checked={addressId === address.id}
                    onChange={() => setAddressId(address.id)}
                  />
                  <span className="text-sm">
                    <strong>
                      {address.recipient_name} · {address.phone}
                    </strong>
                    <br />
                    {address.address_line1}, {address.address_line2}, {address.landmark}
                    <br />
                    {address.city}, {address.state} - {address.postal_code}
                  </span>
                </label>
              ))}
            </div>
            <Link className="mt-3 inline-block text-sm underline" to="/account">
              Manage saved addresses
            </Link>
          </section>

          <section className="mb-6 rounded-lg border p-4">
            <h2 className="mb-3 font-semibold">Payment Method</h2>
            <div className="space-y-3">
              <label className="flex items-center gap-2">
                <input type="radio" checked={method === "qr"} onChange={() => setMethod("qr")} />
                UPI QR Code
              </label>
              {method === "qr" && (
                <div className="space-y-2 text-center">
                  {settings?.qr_image_url && (
                    <img
                      src={settings.qr_image_url}
                      alt="UPI payment QR"
                      className="mx-auto size-52 rounded-lg border object-contain"
                    />
                  )}
                  {settings?.upi_id && <p className="font-semibold">UPI ID: {settings.upi_id}</p>}
                  {settings?.payment_instructions && (
                    <p className="whitespace-pre-line text-sm">{settings.payment_instructions}</p>
                  )}
                  <input
                    className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                    placeholder="Enter UTR / transaction reference"
                    value={utr}
                    onChange={(event) => setUtr(event.target.value)}
                    maxLength={30}
                  />
                </div>
              )}
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  checked={method === "razorpay"}
                  onChange={() => setMethod("razorpay")}
                />
                Pay Online (Razorpay)
              </label>
            </div>
          </section>

          <section className="rounded-lg border p-4">
            {singleMode && !quoteReady ? (
              <p role="alert" className="mb-4 rounded-md border p-3 text-sm">
                Product price is currently unavailable. Order placement is disabled until the server
                verifies the price.
              </p>
            ) : (
              <>
                {singleMode && (
                  <div className="mb-4 flex items-center gap-3 border-b pb-3">
                    {singleProductImage && (
                      <img
                        src={singleProductImage}
                        alt={singleProductName}
                        className="size-16 rounded-md border object-cover"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="font-semibold">{singleProductName}</p>
                      <p className="text-sm text-muted-foreground">Quantity: {singleQuantity}</p>
                    </div>
                  </div>
                )}
                <div className="mb-2 flex justify-between text-sm">
                  <span>Product Subtotal</span>
                  <span>₹{subtotal.toFixed(2)}</span>
                </div>
                <div className="mb-2 flex justify-between text-sm">
                  <span>Delivery Charge</span>
                  <span>{delivery === 0 ? "Free" : `₹${delivery.toFixed(2)}`}</span>
                </div>
                {deliveryBreakdown.length > 0 && (
                  <div className="mb-3 space-y-2 border-b pb-3 text-xs text-muted-foreground">
                    {deliveryBreakdown.map((line) => (
                      <div
                        key={line.cart_item_id || line.product_id}
                        className="flex justify-between gap-3"
                      >
                        <span>
                          {line.product_name} × {line.quantity}
                          {" · "}Base ₹{Number(line.base_charge || 0).toFixed(2)}
                          {Number(line.additional_charge || 0) > 0 &&
                            ` + Extra ₹${Number(line.additional_charge).toFixed(2)}`}
                        </span>
                        <span className="shrink-0">
                          ₹{Number(line.delivery_charge || 0).toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {settings?.gst_enabled && (
                  <div className="mb-3 flex justify-between text-sm">
                    <span>GST ({Number(settings.gst_rate || 0)}%)</span>
                    <span>₹{tax.toFixed(2)}</span>
                  </div>
                )}
                <div className="mb-4 flex justify-between border-t pt-3 text-lg font-bold">
                  <span>Total Payable</span>
                  <span>₹{total.toFixed(2)}</span>
                </div>
                <p className="mb-4 text-xs text-muted-foreground">
                  {singleMode
                    ? "Final amount is recalculated securely by the server for this product and quantity."
                    : "Final amount is recalculated securely by the server from your cart."}
                </p>
                <button
                  type="button"
                  onClick={() => void submit()}
                  disabled={busy || total <= 0 || (singleMode && !quoteReady)}
                  className="h-11 w-full rounded-lg bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {busy ? "Please wait..." : "Place Order & Pay"}
                </button>
              </>
            )}
          </section>
        </>
      )}
    </main>
  );
}
