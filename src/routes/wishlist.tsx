/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/wishlist")({
  beforeLoad: async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw redirect({ to: "/customer-login" });
  },
  component: WishlistPage,
});

type WishlistItem = {
  id: string;
  product_id: string;
  product: {
    id: string;
    name?: string;
    slug?: string;
    price?: number;
    images?: string[];
  } | null;
};

function WishlistPage() {
  const [items, setItems] = useState<WishlistItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  async function loadWishlist() {
    setLoading(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setLoading(false);
      return;
    }

    const { data, error } = await (supabase as any)
      .from("customer_wishlist")
      .select("id, product_id, product:products(id, name, slug, price, images)")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) setMessage(error.message);
    else setItems((data || []) as WishlistItem[]);
    setLoading(false);
  }

  useEffect(() => {
    void loadWishlist();
  }, []);

  async function removeItem(id: string) {
    const { error } = await (supabase as any).from("customer_wishlist").delete().eq("id", id);

    if (error) setMessage(error.message);
    else await loadWishlist();
  }

  return (
    <main className="container mx-auto max-w-5xl px-4 py-8">
      <h1 className="mb-6 text-2xl font-bold">My Wishlist</h1>

      {message && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {message}
        </p>
      )}

      {loading ? (
        <p>Loading wishlist...</p>
      ) : items.length === 0 ? (
        <div className="rounded-lg border p-6 text-center">
          <p className="mb-4">Your wishlist is empty.</p>
          <Link to="/" className="underline">
            Explore Products
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <article key={item.id} className="rounded-lg border p-4">
              <Link
                to="/product/$slug"
                params={{ slug: item.product?.slug || "" }}
                className="block"
              >
                {item.product?.images?.[0] && (
                  <img
                    src={item.product.images[0]}
                    alt={item.product.name || "Product"}
                    className="mb-3 h-44 w-full rounded-md object-cover"
                  />
                )}
                <h2 className="font-semibold hover:text-primary">
                  {item.product?.name || "Product"}
                </h2>
              </Link>
              <p className="my-2">₹{Number(item.product?.price || 0).toFixed(2)}</p>
              <button
                type="button"
                className="text-sm text-destructive underline"
                onClick={() => void removeItem(item.id)}
              >
                Remove from Wishlist
              </button>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
