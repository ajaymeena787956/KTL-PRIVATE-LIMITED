import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { normalizeIndianMobile } from "./booking";
import { razorpayAuthHeader, toPaise, verifyCheckoutSignature } from "./razorpay";

const RAZORPAY_API = "https://api.razorpay.com/v1";

function getKeys() {
  const keyId = process.env["RAZORPAY_KEY_ID"];
  const keySecret = process.env["RAZORPAY_KEY_SECRET"];
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

/** Public: tells the storefront whether online payment is available. Only the public key id is returned. */
export const getPaymentConfig = createServerFn({ method: "GET" }).handler(async () => {
  const keys = getKeys();
  return { razorpayEnabled: !!keys, keyId: keys?.keyId ?? null };
});

const createSchema = z.object({
  orderRef: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^KTL-(?:\d{6}|\d{14})-[A-F0-9]{6}$/, "Invalid order reference"),
  phone: z.string().trim().min(10).max(20),
});

export const createRazorpayOrder = createServerFn({ method: "POST" })
  .inputValidator((input: z.input<typeof createSchema>) => createSchema.parse(input))
  .handler(async ({ data }) => {
    const keys = getKeys();
    if (!keys)
      throw new Error(
        "Online payment is not set up yet. Please use the UPI QR option or contact support.",
      );

    const request = getRequest();
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1];
    const supabaseUrl = process.env["SUPABASE_URL"];
    const supabaseKey = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!token || !supabaseUrl || !supabaseKey)
      throw new Error("Please sign in to continue with payment.");

    const authRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: supabaseKey },
    });
    if (!authRes.ok) throw new Error("Your session is invalid or expired. Please sign in again.");
    const authUser = (await authRes.json()) as { id?: string };
    if (!authUser.id) throw new Error("Could not verify your account.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("customer_profiles")
      .select("phone_normalized,phone_verified_at,account_status")
      .eq("user_id", authUser.id)
      .maybeSingle();
    if (profileErr || !profile || !profile.phone_verified_at || profile.account_status !== "active")
      throw new Error("An active, phone-verified customer account is required.");

    const verifiedPhone = normalizeIndianMobile(profile.phone_normalized);
    const { data: order, error } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("order_ref", data.orderRef)
      .maybeSingle();
    if (error) throw new Error("Could not load your order. Please try again.");
    if (!order) throw new Error("Order not found.");

    if (order.order_type === "purchase") {
      if (
        order.user_id !== authUser.id ||
        normalizeIndianMobile(order.customer_phone) !== verifiedPhone
      )
        throw new Error("You are not authorized to pay for this order.");
    } else if (order.order_type === "booking") {
      if (
        normalizeIndianMobile(order.customer_phone) !== verifiedPhone ||
        (order.user_id != null && order.user_id !== authUser.id)
      )
        throw new Error("You are not authorized to pay for this booking.");
    } else {
      throw new Error("Unsupported order type.");
    }
    if (order.payment_method !== "razorpay") throw new Error("This booking uses QR payment.");
    if (order.payment_status === "paid") throw new Error("This booking is already paid.");

    const payableAmount =
      order.order_type === "purchase" ? order.total_amount : order.booking_amount;
    if (payableAmount == null || Number(payableAmount) <= 0)
      throw new Error("Invalid order payment amount.");
    const amount = toPaise(Number(payableAmount));
    let razorpayOrderId = order.razorpay_order_id;

    if (!razorpayOrderId) {
      const res = await fetch(`${RAZORPAY_API}/orders`, {
        method: "POST",
        headers: {
          Authorization: razorpayAuthHeader(keys.keyId, keys.keySecret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount,
          currency: "INR",
          receipt: order.order_ref,
          notes: { order_ref: order.order_ref, product: order.product_name.slice(0, 250) },
        }),
      });
      if (!res.ok) {
        console.error("Razorpay order creation failed", res.status, await res.text());
        throw new Error(
          "Could not start the online payment. Please try again or use the UPI QR option.",
        );
      }
      const rzp = (await res.json()) as { id: string };
      razorpayOrderId = rzp.id;
      const { error: upErr } = await supabaseAdmin
        .from("orders")
        .update({ razorpay_order_id: razorpayOrderId, payment_status: "pending" })
        .eq("id", order.id);
      if (upErr) throw new Error("Could not save the payment reference. Please try again.");
    }

    return {
      keyId: keys.keyId,
      razorpayOrderId,
      amount,
      currency: "INR",
      orderRef: order.order_ref,
      productName: order.product_name,
      customerName: order.customer_name,
      customerPhone: order.customer_phone,
      customerEmail: order.customer_email,
    };
  });

const verifySchema = z.object({
  razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/),
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/),
});

export const verifyRazorpayPayment = createServerFn({ method: "POST" })
  .inputValidator((input: z.input<typeof verifySchema>) => verifySchema.parse(input))
  .handler(async ({ data }) => {
    const keys = getKeys();
    if (!keys) throw new Error("Online payment is not configured.");

    const genuine = await verifyCheckoutSignature(
      data.razorpay_order_id,
      data.razorpay_payment_id,
      data.razorpay_signature,
      keys.keySecret,
    );
    if (!genuine)
      throw new Error(
        "Payment could not be verified. If money was deducted, contact support with your order reference.",
      );

    // Confirm the payment state directly with Razorpay before touching the order.
    const res = await fetch(`${RAZORPAY_API}/payments/${data.razorpay_payment_id}`, {
      headers: { Authorization: razorpayAuthHeader(keys.keyId, keys.keySecret) },
    });
    if (!res.ok)
      throw new Error(
        "Could not confirm payment status. We will update your booking once Razorpay confirms it.",
      );
    const payment = (await res.json()) as {
      id: string;
      order_id: string | null;
      amount: number;
      currency: string;
      status: string;
    };
    if (payment.order_id !== data.razorpay_order_id)
      throw new Error("Payment does not match this booking.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { syncPaymentToOrder } = await import("./payment-sync.server");
    const result = await syncPaymentToOrder(supabaseAdmin, payment);
    if (!result.ok) {
      throw new Error(
        result.reason === "amount_mismatch"
          ? "Paid amount does not match the booking amount. Our team will review it."
          : "Booking not found for this payment.",
      );
    }
    return { status: result.status, orderRef: result.orderRef };
  });
