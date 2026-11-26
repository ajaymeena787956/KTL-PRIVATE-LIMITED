/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/cart")({
  beforeLoad: async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw redirect({ to: "/customer-login" });
  },
  component: CartPage,
});

type CartItem = {
  id: string;
  product_id: string;
  quantity: number;
  selected_variant: Record<string, unknown>;
  product: {
    id: string;
    name: string;
    price: number;
    images?: string[];
  } | null;
};

function CartPage() {
  const [items, setItems] = useState<CartItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  async function loadCart() {
    setLoading(true);
    setMessage("");
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setLoading(false);
      return;
    }

    const db = supabase as any;
    const { data: cart, error: cartError } = await db
      .from("customer_carts")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (cartError) {
      setMessage(cartError.message);
      setLoading(false);
      return;
    }

    if (!cart) {
      setItems([]);
      setLoading(false);
      return;
    }

    const { data, error } = await db
      .from("customer_cart_items")
      .select(
        "id, product_id, quantity, selected_variant, product:products(id, name, price, images)",
      )
      .eq("cart_id", cart.id)
      .order("created_at", { ascending: false });

    if (error) setMessage(error.message);
    else setItems((data || []) as CartItem[]);
    setLoading(false);
  }

  useEffect(() => {
    void loadCart();
  }, []);

  async function updateQuantity(item: CartItem, quantity: number) {
    if (quantity < 1 || quantity > 100) return;
    const { error } = await (supabase as any)
      .from("customer_cart_items")
      .update({ quantity, updated_at: new Date().toISOString() })
      .eq("id", item.id);

    if (error) setMessage(error.message);
    else {
      window.dispatchEvent(new Event("ktl-cart-updated"));
      await loadCart();
    }
  }

  async function removeItem(item: CartItem) {
    const { error } = await (supabase as any)
      .from("customer_cart_items")
      .delete()
      .eq("id", item.id);

    if (error) setMessage(error.message);
    else {
      window.dispatchEvent(new Event("ktl-cart-updated"));
      await loadCart();
    }
  }

  const total = items.reduce(
    (sum, item) => sum + (Number(item.product?.price) || 0) * item.quantity,
    0,
  );

  return (
    <main className="container mx-auto max-w-4xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">My Shopping Cart</h1>

      {message && (
        <p role="alert" className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {message}
        </p>
      )}

      {loading ? (
        <p>Loading your cart...</p>
      ) : items.length === 0 ? (
        <div className="rounded-lg border p-6 text-center">
          <p className="mb-4">Your cart is empty.</p>
          <Link to="/" className="underline">
            Continue Shopping
          </Link>
        </div>
      ) : (
        <>
          <div className="space-y-4">
            {items.map((item) => (
              <article
                key={item.id}
                className="flex flex-wrap items-center gap-4 rounded-lg border p-4"
              >
                {item.product?.images?.[0] && (
                  <img
                    src={item.product.images[0]}
                    alt={item.product.name || "Product"}
                    className="h-20 w-20 rounded-md object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">{item.product?.name || "Product"}</h2>
                  {Object.entries(item.selected_variant || {})
                    .filter(([, v]) => v != null && String(v).trim())
                    .map(([k, v]) => (
                      <p key={k} className="text-sm text-muted-foreground">
                        {k}: {String(v)}
                      </p>
                    ))}
                  <p>₹{Number(item.product?.price || 0).toFixed(2)}</p>
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void updateQuantity(item, item.quantity - 1)}
                      disabled={item.quantity <= 1}
                    >
                      −
                    </button>
                    <span>{item.quantity}</span>
                    <button
                      type="button"
                      onClick={() => void updateQuantity(item, item.quantity + 1)}
                      disabled={item.quantity >= 100}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="ml-3 text-destructive underline"
                      onClick={() => void removeItem(item)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <strong>₹{((Number(item.product?.price) || 0) * item.quantity).toFixed(2)}</strong>
              </article>
            ))}
          </div>

          <div className="mt-6 rounded-lg border p-4 text-right">
            <p className="text-lg font-bold">Subtotal: ₹{total.toFixed(2)}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Delivery charges and applicable taxes are calculated at checkout.
            </p>
            <Link
              to="/checkout"
              className="mt-4 inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 font-semibold text-primary-foreground"
            >
              Proceed to Checkout
            </Link>
          </div>
        </>
      )}
    </main>
  );
}
