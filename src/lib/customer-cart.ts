/* eslint-disable @typescript-eslint/no-explicit-any */
import { supabase } from "@/integrations/supabase/client";

type AddToCartInput = {
  productId: string;
  quantity?: number;
  selectedVariant?: Record<string, unknown>;
};

export async function addToCustomerCart({
  productId,
  quantity = 1,
  selectedVariant = {},
}: AddToCartInput) {
  if (!productId) return { success: false, reason: "invalid-product" };

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    return { success: false, reason: "invalid-quantity" };
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, reason: "login-required" };
  }

  const db = supabase as any;

  const { data: cart, error: cartError } = await db
    .from("customer_carts")
    .upsert(
      { user_id: user.id, updated_at: new Date().toISOString() },
      {
        onConflict: "user_id",
      },
    )
    .select("id")
    .single();

  if (cartError || !cart) {
    return { success: false, reason: "cart-error", error: cartError?.message };
  }

  const { data: existing, error: findError } = await db
    .from("customer_cart_items")
    .select("id, quantity")
    .eq("cart_id", cart.id)
    .eq("product_id", productId)
    .filter("selected_variant", "eq", JSON.stringify(selectedVariant))
    .maybeSingle();

  if (findError) {
    return { success: false, reason: "item-lookup-error", error: findError.message };
  }

  if (existing) {
    const { error } = await db
      .from("customer_cart_items")
      .update({
        quantity: Math.min(100, existing.quantity + quantity),
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id);

    if (error) return { success: false, reason: "update-error", error: error.message };
  } else {
    const { error } = await db.from("customer_cart_items").insert({
      cart_id: cart.id,
      product_id: productId,
      quantity,
      selected_variant: selectedVariant,
    });

    if (error) return { success: false, reason: "insert-error", error: error.message };
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("ktl-cart-updated"));
  }

  return { success: true, cartId: cart.id };
}
