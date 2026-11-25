import { Link } from "@tanstack/react-router";
import {
  Bell,
  Heart,
  Headset,
  Menu,
  PackageSearch,
  Phone,
  ShoppingCart,
  UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { supabase } from "@/integrations/supabase/client";
import type { Category, StoreSettings } from "@/lib/types";
import { CategoryIcon } from "./CategoryIcon";
import { SearchBar } from "./SearchBar";

export function BrandMark({
  inverted = false,
  logoUrl,
}: {
  inverted?: boolean;
  logoUrl?: string | null | undefined;
}) {
  return (
    <span className="flex items-center gap-2.5">
      <img
        src={logoUrl || "/icon-192.png"}
        alt=""
        width={36}
        height={36}
        className="size-9 rounded-lg object-contain"
      />
      <span className="flex flex-col leading-none">
        <span
          className={`font-display text-lg font-bold tracking-tight ${inverted ? "text-navy-foreground" : "text-primary-deep"}`}
        >
          KTL
        </span>
        <span
          className={`text-[10px] font-semibold uppercase tracking-[0.18em] ${inverted ? "text-navy-foreground/70" : "text-muted-foreground"}`}
        >
          Private Limited
        </span>
      </span>
    </span>
  );
}

export function SiteHeader({
  settings,
  categories,
}: {
  settings: StoreSettings | null;
  categories: Category[];
}) {
  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerAvatarUrl, setCustomerAvatarUrl] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  const [cartCount, setCartCount] = useState(0);
  const [wishlistCount, setWishlistCount] = useState(0);

  useEffect(() => {
    let active = true;
    let currentUserId: string | null = null;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const fetchUnread = async (userId: string) => {
      const { count, error } = await supabase
        .from("customer_notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .is("read_at", null);

      if (active && currentUserId === userId) {
        setUnreadCount(error ? 0 : (count ?? 0));
      }
    };

    const fetchCart = async (userId: string) => {
      const db = supabase;
      const { data: cart, error: cartError } = await db
        .from("customer_carts")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();

      if (!active || currentUserId !== userId) return;
      if (cartError || !cart) {
        setCartCount(0);
        return;
      }

      const { data, error } = await db
        .from("customer_cart_items")
        .select("quantity")
        .eq("cart_id", cart.id);

      if (active && currentUserId === userId) {
        setCartCount(
          error
            ? 0
            : (data || []).reduce(
                (sum: number, item: { quantity: number }) => sum + Number(item.quantity || 0),
                0,
              ),
        );
      }
    };

    const fetchWishlist = async (userId: string) => {
      const { count, error } = await supabase
        .from("customer_wishlist" as never)
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId);

      if (active && currentUserId === userId) {
        setWishlistCount(error ? 0 : (count ?? 0));
      }
    };

    const fetchCustomerProfile = async (userId: string) => {
      const { data, error } = await supabase
        .from("customer_profiles")
        .select("full_name, avatar_url")
        .eq("user_id", userId)
        .maybeSingle();

      if (!active || currentUserId !== userId) return;

      if (error) {
        const fallback = await supabase
          .from("customer_profiles")
          .select("full_name")
          .eq("user_id", userId)
          .maybeSingle();

        if (!active || currentUserId !== userId) return;
        setCustomerName(fallback.data?.full_name?.trim() || "My Account");
        setCustomerAvatarUrl("");
        return;
      }

      setCustomerName(data?.full_name?.trim() || "My Account");

      if (data?.avatar_url) {
        const { data: signed } = await supabase.storage
          .from("customer-avatars")
          .createSignedUrl(data.avatar_url, 3600);

        if (active && currentUserId === userId) {
          setCustomerAvatarUrl(signed?.signedUrl || "");
        }
      } else {
        setCustomerAvatarUrl("");
      }
    };

    const handleCartUpdated = () => {
      if (currentUserId) void fetchCart(currentUserId);
    };

    const refreshCount = async (userId: string | null) => {
      if (!active) return;

      if (currentUserId !== userId) {
        if (channel) {
          void supabase.removeChannel(channel);
          channel = null;
        }
        currentUserId = userId;
      }

      setCustomerId(userId);

      if (!userId) {
        setUnreadCount(0);
        setCartCount(0);
        setWishlistCount(0);
        setCustomerName("");
        setCustomerAvatarUrl("");
        return;
      }

      await Promise.all([
        fetchUnread(userId),
        fetchCart(userId),
        fetchWishlist(userId),
        fetchCustomerProfile(userId),
      ]);

      if (active && !channel) {
        channel = supabase
          .channel(`customer-notifications-${userId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "customer_notifications",
              filter: `user_id=eq.${userId}`,
            },
            () => {
              void fetchUnread(userId);
            },
          )
          .subscribe();
      }
    };

    const refreshOnFocus = () => {
      if (document.visibilityState === "visible" && currentUserId) {
        void fetchUnread(currentUserId);
        void fetchCart(currentUserId);
        void fetchWishlist(currentUserId);
        void fetchCustomerProfile(currentUserId);
      }
    };

    void supabase.auth.getUser().then(({ data }) => {
      void refreshCount(data.user?.id ?? null);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      void refreshCount(session?.user.id ?? null);
    });

    window.addEventListener("focus", refreshOnFocus);
    window.addEventListener("ktl-cart-updated", handleCartUpdated);
    const handleWishlistUpdated = () => {
      if (currentUserId) void fetchWishlist(currentUserId);
    };
    window.addEventListener("ktl-wishlist-updated", handleWishlistUpdated);
    document.addEventListener("visibilitychange", refreshOnFocus);

    return () => {
      active = false;
      listener.subscription.unsubscribe();
      window.removeEventListener("focus", refreshOnFocus);
      window.removeEventListener("ktl-cart-updated", handleCartUpdated);
      window.removeEventListener("ktl-wishlist-updated", handleWishlistUpdated);
      document.removeEventListener("visibilitychange", refreshOnFocus);
      if (channel) void supabase.removeChannel(channel);
    };
  }, []);

  const top = categories.filter((c) => !c.parent_id);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
      {settings?.announcement && (
        <div className="bg-navy text-navy-foreground">
          <div className="container-page flex h-8 items-center justify-between gap-4 text-xs">
            <p className="truncate">{settings.announcement}</p>
            {settings.support_phone && (
              <a
                href={`tel:${settings.support_phone}`}
                className="hidden shrink-0 items-center gap-1.5 sm:flex"
              >
                <Phone className="size-3" /> {settings.support_phone}
              </a>
            )}
          </div>
        </div>
      )}

      <div className="container-page flex h-16 items-center gap-4">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <button
              className="-ml-2 rounded-lg p-2 text-foreground hover:bg-accent lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="size-5" />
            </button>
          </SheetTrigger>
          <SheetContent side="left" className="w-[85vw] max-w-sm overflow-y-auto p-0">
            <SheetHeader className="border-b border-border p-4">
              <SheetTitle asChild>
                <div>
                  <BrandMark logoUrl={settings?.logo_url} />
                </div>
              </SheetTitle>
            </SheetHeader>
            <nav className="flex flex-col p-2" onClick={() => setOpen(false)}>
              <Link to="/products" className="rounded-lg px-3 py-3 font-medium hover:bg-accent">
                All products
              </Link>
              {top.map((c) => (
                <Link
                  key={c.id}
                  to="/category/$slug"
                  params={{ slug: c.slug }}
                  className="flex items-center gap-3 rounded-lg px-3 py-3 font-medium hover:bg-accent"
                >
                  <CategoryIcon slug={c.slug} className="size-4 text-primary" /> {c.name}
                </Link>
              ))}
              <div className="my-2 border-t border-border" />
              <Link
                to="/wishlist"
                className="flex items-center gap-3 rounded-lg px-3 py-3 font-medium hover:bg-accent"
              >
                <Heart className="size-4 text-primary" /> My Wishlist
              </Link>
              <Link to="/track" className="rounded-lg px-3 py-3 font-medium hover:bg-accent">
                Track booking
              </Link>
              <Link to="/support" className="rounded-lg px-3 py-3 font-medium hover:bg-accent">
                Customer support
              </Link>
              {customerId && (
                <Link
                  to="/account"
                  className="flex items-center gap-3 rounded-lg px-3 py-3 font-medium hover:bg-accent"
                >
                  {customerAvatarUrl ? (
                    <img
                      src={customerAvatarUrl}
                      alt=""
                      className="size-9 rounded-full object-cover"
                    />
                  ) : (
                    <UserRound className="size-5 text-primary" />
                  )}
                  <span>{customerName || "My Account"}</span>
                </Link>
              )}
              {customerId && (
                <Link
                  to="/account/notifications"
                  className="flex items-center gap-2 rounded-lg px-3 py-3 font-medium hover:bg-accent"
                >
                  <Bell className="size-4 text-primary" /> Notifications
                  {unreadCount > 0 && (
                    <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">
                      {unreadCount}
                    </span>
                  )}
                </Link>
              )}
            </nav>
          </SheetContent>
        </Sheet>

        <Link to="/" aria-label="KTL PRIVATE LIMITED home">
          <BrandMark logoUrl={settings?.logo_url} />
        </Link>

        <SearchBar className="mx-auto hidden max-w-xl md:block" />

        <nav className="ml-auto hidden items-center gap-1 lg:flex">
          <Link
            to="/wishlist"
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-foreground hover:bg-accent"
            aria-label="My Wishlist"
          >
            <span className="relative">
              <Heart className="size-5 text-primary" />
              {wishlistCount > 0 && (
                <span className="absolute -right-2 -top-2 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-4 text-destructive-foreground">
                  {wishlistCount > 99 ? "99+" : wishlistCount}
                </span>
              )}
            </span>
            Wishlist
          </Link>
          <Link
            to="/cart"
            className="relative rounded-lg p-2 text-foreground hover:bg-accent"
            aria-label={`Shopping Cart, ${cartCount} items`}
          >
            <ShoppingCart className="size-5" />
            {cartCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-4 text-destructive-foreground">
                {cartCount > 99 ? "99+" : cartCount}
              </span>
            )}
          </Link>
          {customerId && (
            <Link
              to="/account/notifications"
              className="relative rounded-lg p-2 text-foreground hover:bg-accent"
              aria-label="Notifications"
            >
              <Bell className="size-5" />
              {unreadCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-4 text-destructive-foreground">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </Link>
          )}
          {customerId ? (
            <Link
              to="/account"
              className="flex max-w-52 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-foreground hover:bg-accent"
              aria-label="My Account"
            >
              {customerAvatarUrl ? (
                <img
                  src={customerAvatarUrl}
                  alt=""
                  className="size-8 shrink-0 rounded-full object-cover"
                />
              ) : (
                <UserRound className="size-5 shrink-0 text-primary" />
              )}
              <span className="truncate">{customerName || "My Account"}</span>
            </Link>
          ) : (
            <Link
              to="/customer-login"
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-foreground hover:bg-accent"
            >
              <UserRound className="size-4 text-primary" /> Customer Login
            </Link>
          )}
          <Link
            to="/track"
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-foreground hover:bg-accent"
          >
            <PackageSearch className="size-4 text-primary" /> Track booking
          </Link>
          <Link
            to="/support"
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-foreground hover:bg-accent"
          >
            <Headset className="size-4 text-primary" /> Support
          </Link>
        </nav>
        <Link
          to="/cart"
          className="relative ml-auto rounded-lg p-2 text-primary hover:bg-accent lg:hidden"
          aria-label={`Shopping Cart, ${cartCount} items`}
        >
          <ShoppingCart className="size-5" />
          {cartCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-4 text-destructive-foreground">
              {cartCount > 99 ? "99+" : cartCount}
            </span>
          )}
        </Link>
        <Link
          to="/wishlist"
          className="relative rounded-lg p-2 text-primary hover:bg-accent lg:hidden"
          aria-label={`My Wishlist, ${wishlistCount} items`}
        >
          <Heart className="size-5" />
          {wishlistCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-4 text-destructive-foreground">
              {wishlistCount > 99 ? "99+" : wishlistCount}
            </span>
          )}
        </Link>
        <Link
          to="/support"
          className="rounded-lg p-2 text-primary hover:bg-accent lg:hidden"
          aria-label="Support"
        >
          <Headset className="size-5" />
        </Link>
      </div>

      <div className="container-page pb-3 md:hidden">
        <SearchBar />
      </div>

      <div className="hidden border-t border-border lg:block">
        <nav className="container-page flex h-11 items-center gap-1 overflow-x-auto text-sm">
          <Link
            to="/products"
            className="rounded-md px-3 py-1.5 font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            activeProps={{ className: "bg-accent !text-accent-foreground" }}
          >
            All products
          </Link>
          {top.map((c) => (
            <Link
              key={c.id}
              to="/category/$slug"
              params={{ slug: c.slug }}
              className="flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              activeProps={{ className: "bg-accent !text-accent-foreground" }}
            >
              <CategoryIcon slug={c.slug} className="size-4" /> {c.name}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
