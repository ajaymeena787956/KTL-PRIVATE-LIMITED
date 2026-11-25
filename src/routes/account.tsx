/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Camera, LogOut, Package, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/account")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/customer-login" });
  },
  component: CustomerAccount,
});

function CustomerAccount() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [deletionReason, setDeletionReason] = useState("");
  const [deletionStatus, setDeletionStatus] = useState("");
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [newPhone, setNewPhone] = useState("");
  const [phoneOtp, setPhoneOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [addresses, setAddresses] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [orderTracking, setOrderTracking] = useState<Record<string, any[]>>({});
  const [avatarPath, setAvatarPath] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [supportNumber, setSupportNumber] = useState("");
  const [addressBusy, setAddressBusy] = useState(false);
  const [editingAddress, setEditingAddress] = useState<string | null>(null);
  const emptyAddress = {
    recipient_name: "",
    phone: "",
    address_line1: "",
    address_line2: "",
    landmark: "",
    city: "",
    state: "",
    postal_code: "",
    delivery_instructions: "",
    is_default: false,
  };
  const [addressForm, setAddressForm] = useState(emptyAddress);
  const [profile, setProfile] = useState({
    full_name: "",
    phone_normalized: "",
    date_of_birth: "",
    gender: "",
    anniversary_date: "",
    avatar_url: "",
  });

  useEffect(() => {
    async function loadProfile() {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) {
        setLoading(false);
        return;
      }

      const db = supabase as any;
      const { data: deletion } = await db
        .from("customer_account_deletion_requests")
        .select("status")
        .eq("user_id", auth.user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (deletion?.status) setDeletionStatus(deletion.status);

      const { data, error } = await db
        .from("customer_profiles")
        .select("full_name, phone_normalized, date_of_birth, gender, anniversary_date, avatar_url")
        .eq("user_id", auth.user.id)
        .maybeSingle();

      const [{ data: savedAddresses }, { data: customerOrders }, { data: storeSettings }] =
        await Promise.all([
          db
            .from("customer_addresses")
            .select("*")
            .eq("user_id", auth.user.id)
            .order("created_at", { ascending: false }),
          db
            .from("orders")
            .select(
              "id, order_ref, order_type, product_name, quantity, payment_method, payment_status, order_status, total_amount, product_price, created_at, order_items(id, product_name, product_image, unit_price, quantity, line_total)",
            )
            .eq("user_id", auth.user.id)
            .order("created_at", { ascending: false }),
          db
            .from("store_settings")
            .select("whatsapp_number, whatsapp_message")
            .eq("id", 1)
            .maybeSingle(),
        ]);

      setAddresses(savedAddresses ?? []);
      setOrders(customerOrders ?? []);
      setSupportNumber(String(storeSettings?.whatsapp_number ?? "").replace(/\D/g, ""));

      if (customerOrders?.length) {
        const { data: trackingRows } = await db
          .from("customer_order_tracking")
          .select(
            "order_id, status, status_note, courier_name, tracking_number, tracking_url, created_at",
          )
          .eq("user_id", auth.user.id)
          .order("created_at", { ascending: true });

        const grouped: Record<string, any[]> = {};
        for (const row of trackingRows ?? []) {
          (grouped[row.order_id] ??= []).push(row);
        }
        setOrderTracking(grouped);
      }

      if (error) {
        toast.error("Unable to load customer profile. Apply the profile migration first.");
      } else if (data) {
        setProfile({
          full_name: data.full_name ?? "",
          phone_normalized: data.phone_normalized ?? "",
          date_of_birth: data.date_of_birth ?? "",
          gender: data.gender ?? "",
          anniversary_date: data.anniversary_date ?? "",
          avatar_url: data.avatar_url ?? "",
        });

        if (data.avatar_url) {
          setAvatarPath(data.avatar_url);
          const { data: signed } = await supabase.storage
            .from("customer-avatars")
            .createSignedUrl(data.avatar_url, 3600);
          if (signed?.signedUrl) setAvatarUrl(signed.signedUrl);
        }
      }
      setLoading(false);
    }
    void loadProfile();
  }, []);

  async function uploadAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    const allowedTypes: Record<string, string> = {
      "image/jpeg": "jpg",
      "image/png": "png",
      "image/webp": "webp",
    };

    if (!allowedTypes[file.type]) {
      toast.error("Only JPG, PNG or WebP profile photos are allowed.");
      input.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Profile photo must be 5 MB or smaller.");
      input.value = "";
      return;
    }

    setAvatarBusy(true);
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw new Error("Please login again.");

      const oldPath = avatarPath;
      const newPath = `${auth.user.id}/avatar.${allowedTypes[file.type]}`;

      const { error: uploadError } = await supabase.storage
        .from("customer-avatars")
        .upload(newPath, file, {
          upsert: true,
          contentType: file.type,
          cacheControl: "3600",
        });
      if (uploadError) throw uploadError;

      const db = supabase as any;
      const { error: updateError } = await db
        .from("customer_profiles")
        .update({ avatar_url: newPath })
        .eq("user_id", auth.user.id);
      if (updateError) throw updateError;

      const { data: signed, error: signedError } = await supabase.storage
        .from("customer-avatars")
        .createSignedUrl(newPath, 3600);
      if (signedError || !signed?.signedUrl) {
        throw signedError ?? new Error("Unable to display uploaded photo.");
      }

      setAvatarPath(newPath);
      setAvatarUrl(signed.signedUrl);
      setProfile((current) => ({ ...current, avatar_url: newPath }));

      if (oldPath && oldPath !== newPath) {
        await supabase.storage.from("customer-avatars").remove([oldPath]);
      }
      toast.success("Profile photo updated.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to upload profile photo.");
    } finally {
      setAvatarBusy(false);
      input.value = "";
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw new Error("Please login again.");

      const db = supabase as any;
      const { error } = await db
        .from("customer_profiles")
        .update({
          full_name: profile.full_name.trim() || null,
          date_of_birth: profile.date_of_birth || null,
          gender: profile.gender || null,
          anniversary_date: profile.anniversary_date || null,
        })
        .eq("user_id", auth.user.id);

      if (error) throw error;
      toast.success("Profile updated successfully.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save profile.");
    } finally {
      setSaving(false);
    }
  }

  async function saveAddress(e: React.FormEvent) {
    e.preventDefault();
    const digits = addressForm.phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    if (!/^\d{10}$/.test(digits)) {
      toast.error("Valid 10-digit Indian mobile number दर्ज करें");
      return;
    }
    if (!/^[1-9]\d{5}$/.test(addressForm.postal_code)) {
      toast.error("Valid 6-digit PIN code दर्ज करें");
      return;
    }
    setAddressBusy(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) throw new Error("Please login again.");
      const db = supabase as any;
      if (addressForm.is_default) {
        const { error: clearError } = await db
          .from("customer_addresses")
          .update({ is_default: false })
          .eq("user_id", auth.user.id);
        if (clearError) throw clearError;
      }
      const payload = {
        ...addressForm,
        phone: digits,
        user_id: auth.user.id,
        updated_at: new Date().toISOString(),
      };
      const result = editingAddress
        ? await db
            .from("customer_addresses")
            .update(payload)
            .eq("id", editingAddress)
            .eq("user_id", auth.user.id)
        : await db.from("customer_addresses").insert(payload);
      if (result.error) throw result.error;
      const { data, error } = await db
        .from("customer_addresses")
        .select("*")
        .eq("user_id", auth.user.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      setAddresses(data ?? []);
      setAddressForm(emptyAddress);
      setEditingAddress(null);
      toast.success("Address saved successfully.");
    } catch (error) {
      console.error("Save address failed:", error);
      const message =
        typeof error === "object" && error !== null && "message" in error
          ? String(error.message)
          : error instanceof Error
            ? error.message
            : JSON.stringify(error);
      toast.error(message || "Unable to save address.");
    } finally {
      setAddressBusy(false);
    }
  }

  async function deleteAddress(id: string) {
    if (!window.confirm("क्या आप यह address delete करना चाहते हैं?")) return;
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return;
    const { error } = await (supabase as any)
      .from("customer_addresses")
      .delete()
      .eq("id", id)
      .eq("user_id", auth.user.id);
    if (error) toast.error(error.message);
    else {
      setAddresses((rows) => rows.filter((row) => row.id !== id));
      toast.success("Address deleted.");
    }
  }

  async function makeDefaultAddress(id: string) {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return;
    const db = supabase as any;
    const { error: clearError } = await db
      .from("customer_addresses")
      .update({ is_default: false })
      .eq("user_id", auth.user.id);
    if (clearError) {
      toast.error(clearError.message);
      return;
    }
    const { error } = await db
      .from("customer_addresses")
      .update({ is_default: true })
      .eq("id", id)
      .eq("user_id", auth.user.id);
    if (error) toast.error(error.message);
    else {
      setAddresses((rows) => rows.map((row) => ({ ...row, is_default: row.id === id })));
      toast.success("Default address updated.");
    }
  }

  async function requestAccountDeletion() {
    if (!window.confirm("क्या आप Account Deletion Request भेजना चाहते हैं?")) return;
    setDeletionBusy(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) throw new Error("Please login again.");
      const db = supabase as any;
      const { error } = await db.from("customer_account_deletion_requests").insert({
        user_id: auth.user.id,
        reason: deletionReason.trim() || null,
        status: "pending",
      });
      if (error) throw error;
      setDeletionStatus("pending");
      setDeletionReason("");
      toast.success("Deletion request Admin को भेज दी गई है।");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Request failed");
    } finally {
      setDeletionBusy(false);
    }
  }

  async function sendPhoneOtp() {
    const digits = newPhone.replace(/\D/g, "");
    if (!/^[6-9]\d{9}$/.test(digits)) {
      toast.error("Valid 10-digit mobile number दर्ज करें");
      return;
    }
    if (digits === profile.phone_normalized) {
      toast.error("यह आपका current mobile number है");
      return;
    }

    setPhoneBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ phone: `+91${digits}` });
      if (error) throw error;
      setNewPhone(digits);
      setOtpSent(true);
      toast.success("नए मोबाइल नंबर पर OTP भेजा गया है");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "OTP भेजने में समस्या हुई");
    } finally {
      setPhoneBusy(false);
    }
  }

  async function verifyPhoneOtp() {
    if (!/^\d{6}$/.test(phoneOtp)) {
      toast.error("6-digit OTP दर्ज करें");
      return;
    }
    setPhoneBusy(true);
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: `+91${newPhone}`,
        token: phoneOtp,
        type: "phone_change",
      });
      if (error) throw error;

      const db = supabase as any;
      const { data: auth } = await supabase.auth.getUser();
      if (auth.user) {
        const { data } = await db
          .from("customer_profiles")
          .select("phone_normalized")
          .eq("user_id", auth.user.id)
          .maybeSingle();
        if (data?.phone_normalized) {
          setProfile((current) => ({
            ...current,
            phone_normalized: data.phone_normalized,
          }));
        }
      }
      setNewPhone("");
      setPhoneOtp("");
      setOtpSent(false);
      toast.success("नया मोबाइल नंबर verify हो गया");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "OTP verification failed");
    } finally {
      setPhoneBusy(false);
    }
  }

  async function handleLogout() {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      window.location.href = "/customer-login";
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to logout.");
    }
  }

  if (loading) return <main className="mx-auto max-w-3xl p-6">Loading account…</main>;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-10">
      <header>
        <h1 className="text-2xl font-bold">My Account</h1>
        <p className="text-sm text-muted-foreground">Manage your customer profile.</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => void handleLogout()}
        >
          <LogOut className="mr-2 h-4 w-4" />
          Logout
        </Button>
      </header>

      <form
        onSubmit={saveProfile}
        className="space-y-4 rounded-2xl border border-border bg-card p-6"
      >
        <div className="flex items-center gap-4 border-b border-border pb-5">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt="Customer profile"
              className="h-20 w-20 rounded-full border border-border object-cover"
            />
          ) : (
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-muted">
              <Camera className="h-8 w-8 text-muted-foreground" />
            </div>
          )}
          <div className="space-y-2">
            <p className="font-medium">Profile Photo</p>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">
              <Camera className="h-4 w-4" />
              {avatarBusy ? "Uploading..." : "Change Photo"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                disabled={avatarBusy}
                onChange={uploadAvatar}
              />
            </label>
            <p className="text-xs text-muted-foreground">JPG, PNG or WebP · Max 5 MB</p>
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium">Full Name</label>
          <Input
            value={profile.full_name}
            onChange={(e) => setProfile({ ...profile, full_name: e.target.value })}
            maxLength={100}
            placeholder="Enter your full name"
          />
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium">Verified Mobile Number</label>
          <Input value={profile.phone_normalized} readOnly />
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium">Date of Birth</label>
          <Input
            type="date"
            value={profile.date_of_birth}
            onChange={(e) => setProfile({ ...profile, date_of_birth: e.target.value })}
          />
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium">Gender (Optional)</label>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={profile.gender}
            onChange={(e) => setProfile({ ...profile, gender: e.target.value })}
          >
            <option value="">Prefer not to say</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-sm font-medium">Anniversary Date (Optional)</label>
          <Input
            type="date"
            value={profile.anniversary_date}
            onChange={(e) => setProfile({ ...profile, anniversary_date: e.target.value })}
          />
        </div>

        <Button type="submit" className="w-full" disabled={saving}>
          {saving ? "Saving…" : "Save Profile"}
        </Button>
      </form>

      <section className="space-y-4 rounded-2xl border border-border bg-card p-6">
        <div className="flex items-center gap-2">
          <Package className="h-5 w-5" />
          <h2 className="text-lg font-semibold">My Orders</h2>
        </div>
        {orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">No orders are linked to this account yet.</p>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => {
              const items = order.order_items ?? [];
              const amount = Number(
                order.total_amount ??
                  Number(order.product_price ?? 0) * Number(order.quantity ?? 1),
              );
              const tracking = orderTracking[order.id] ?? [];

              return (
                <article key={order.id} className="space-y-3 rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">
                        Order #{order.order_ref || order.id.slice(0, 8)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {order.created_at ? new Date(order.created_at).toLocaleString("en-IN") : ""}
                      </p>
                    </div>
                    <p className="font-semibold">₹{amount.toLocaleString("en-IN")}</p>
                  </div>
                  {items.length > 0 ? (
                    items.map((item: any) => (
                      <div key={item.id} className="flex items-center gap-3 text-sm">
                        {item.product_image && (
                          <img
                            src={item.product_image}
                            alt=""
                            className="h-12 w-12 rounded-md object-cover"
                          />
                        )}
                        <span>
                          {item.product_name} × {item.quantity}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-sm">
                      {order.product_name} × {order.quantity}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-muted px-3 py-1">
                      Order: {String(order.order_status ?? "pending").replaceAll("_", " ")}
                    </span>
                    <span className="rounded-full bg-muted px-3 py-1">
                      Payment: {String(order.payment_status ?? "pending").replaceAll("_", " ")}
                    </span>
                  </div>
                  {tracking.length > 0 && (
                    <div className="space-y-2 border-t border-border pt-3">
                      <p className="text-sm font-medium">Tracking Updates</p>
                      {tracking.map((event: any, index: number) => (
                        <div
                          key={`${event.order_id}-${event.created_at}-${index}`}
                          className="text-sm"
                        >
                          <p className="font-medium capitalize">
                            {String(event.status).replaceAll("_", " ")}
                          </p>
                          {event.status_note && (
                            <p className="text-muted-foreground">{event.status_note}</p>
                          )}
                          {(event.courier_name || event.tracking_number) && (
                            <p className="text-xs text-muted-foreground">
                              {event.courier_name || ""} {event.tracking_number || ""}
                            </p>
                          )}
                          {event.tracking_url && (
                            <a
                              href={event.tracking_url}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary underline"
                            >
                              Track shipment
                            </a>
                          )}
                          <p className="text-xs text-muted-foreground">
                            {new Date(event.created_at).toLocaleString("en-IN")}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {supportNumber && (
        <section className="space-y-3 rounded-2xl border border-border bg-card p-6">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-5 w-5" />
            <h2 className="text-lg font-semibold">Customer Support</h2>
          </div>
          <p className="text-sm text-muted-foreground">WhatsApp: +{supportNumber}</p>
          <a
            href={`https://wa.me/${supportNumber}?text=${encodeURIComponent("Hello KTL PRIVATE SHOP, I need customer support.")}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Chat on WhatsApp
          </a>
        </section>
      )}

      <section className="space-y-4 rounded-2xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold">Saved Addresses</h2>
        {addresses.map((address) => (
          <div key={address.id} className="space-y-2 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{address.recipient_name}</strong>
              {address.is_default && (
                <span className="text-xs font-semibold text-primary">Default</span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {address.phone} · {address.address_line1}
              {address.address_line2 ? `, ${address.address_line2}` : ""}
              {address.landmark ? `, ${address.landmark}` : ""}, {address.city}, {address.state} -{" "}
              {address.postal_code}
            </p>
            {address.delivery_instructions && (
              <p className="text-xs text-muted-foreground">{address.delivery_instructions}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingAddress(address.id);
                  setAddressForm({ ...emptyAddress, ...address });
                }}
              >
                Edit
              </Button>
              {!address.is_default && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void makeDefaultAddress(address.id)}
                >
                  Set Default
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={() => void deleteAddress(address.id)}
              >
                Delete
              </Button>
            </div>
          </div>
        ))}
        {addresses.length === 0 && (
          <p className="text-sm text-muted-foreground">No saved addresses yet.</p>
        )}
        <form onSubmit={saveAddress} className="grid gap-3 sm:grid-cols-2">
          <Input
            required
            maxLength={100}
            placeholder="Recipient full name"
            value={addressForm.recipient_name}
            onChange={(e) => setAddressForm({ ...addressForm, recipient_name: e.target.value })}
          />
          <Input
            required
            maxLength={13}
            inputMode="tel"
            placeholder="10-digit mobile number or +91"
            value={addressForm.phone}
            onChange={(e) =>
              setAddressForm({
                ...addressForm,
                phone: e.target.value.replace(/\D/g, "").slice(0, 12),
              })
            }
          />
          <Input
            required
            maxLength={250}
            placeholder="Address line 1"
            value={addressForm.address_line1}
            onChange={(e) => setAddressForm({ ...addressForm, address_line1: e.target.value })}
          />
          <Input
            placeholder="Address line 2 (optional)"
            value={addressForm.address_line2}
            onChange={(e) => setAddressForm({ ...addressForm, address_line2: e.target.value })}
          />
          <Input
            placeholder="Landmark (optional)"
            value={addressForm.landmark}
            onChange={(e) => setAddressForm({ ...addressForm, landmark: e.target.value })}
          />
          <Input
            required
            placeholder="City"
            value={addressForm.city}
            onChange={(e) => setAddressForm({ ...addressForm, city: e.target.value })}
          />
          <Input
            required
            placeholder="State"
            value={addressForm.state}
            onChange={(e) => setAddressForm({ ...addressForm, state: e.target.value })}
          />
          <Input
            required
            maxLength={6}
            inputMode="numeric"
            placeholder="6-digit PIN code"
            value={addressForm.postal_code}
            onChange={(e) =>
              setAddressForm({
                ...addressForm,
                postal_code: e.target.value.replace(/\\D/g, "").slice(0, 6),
              })
            }
          />
          <Input
            placeholder="Delivery instructions (optional)"
            value={addressForm.delivery_instructions}
            onChange={(e) =>
              setAddressForm({ ...addressForm, delivery_instructions: e.target.value })
            }
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={addressForm.is_default}
              onChange={(e) => setAddressForm({ ...addressForm, is_default: e.target.checked })}
            />{" "}
            Set as default address
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="submit" disabled={addressBusy}>
              {addressBusy ? "Saving…" : editingAddress ? "Update Address" : "Save Address"}
            </Button>
            {editingAddress && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditingAddress(null);
                  setAddressForm(emptyAddress);
                }}
              >
                Cancel Edit
              </Button>
            )}
          </div>
        </form>
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold">Delete Account Request</h2>
        <p className="text-sm text-muted-foreground">
          Request Admin की मंजूरी के लिए जाएगी। मंजूरी से पहले Account सक्रिय रहेगा।
        </p>
        {deletionStatus && <p className="text-sm">Latest request status: {deletionStatus}</p>}
        <Input
          value={deletionReason}
          onChange={(e) => setDeletionReason(e.target.value)}
          placeholder="Reason (optional)"
          maxLength={500}
          disabled={deletionStatus === "pending"}
        />
        <Button
          type="button"
          variant="destructive"
          onClick={requestAccountDeletion}
          disabled={deletionBusy || deletionStatus === "pending"}
        >
          {deletionBusy ? "Submitting…" : "Request Account Deletion"}
        </Button>
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-card p-6">
        <h2 className="text-lg font-semibold">Change Mobile Number</h2>
        <p className="text-sm text-muted-foreground">
          नए नंबर पर SMS OTP verify होने के बाद ही नंबर बदलेगा।
        </p>
        <Input
          value={newPhone}
          onChange={(e) => setNewPhone(e.target.value)}
          placeholder="New 10-digit mobile number"
          maxLength={10}
          disabled={otpSent}
        />
        {!otpSent ? (
          <Button onClick={sendPhoneOtp} disabled={phoneBusy}>
            {phoneBusy ? "Sending OTP…" : "Send OTP"}
          </Button>
        ) : (
          <>
            <Input
              value={phoneOtp}
              onChange={(e) => setPhoneOtp(e.target.value)}
              placeholder="Enter 6-digit OTP"
              maxLength={6}
            />
            <Button onClick={verifyPhoneOtp} disabled={phoneBusy}>
              {phoneBusy ? "Verifying…" : "Verify New Number"}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setOtpSent(false);
                setPhoneOtp("");
              }}
            >
              Change Number
            </Button>
          </>
        )}
      </section>
    </main>
  );
}
