/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export const Route = createFileRoute("/account/security")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/customer-login" });
  },
  component: AccountSecurity,
});

function AccountSecurity() {
  const navigate = useNavigate();
  const [activities, setActivities] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [removingDevice, setRemovingDevice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      const db = supabase as any;
      const [activityResult, deviceResult] = await Promise.all([
        db
          .from("customer_login_activity")
          .select("id,event_type,device_name,device_type,browser,created_at")
          .eq("user_id", auth.user.id)
          .order("created_at", { ascending: false })
          .limit(50),
        db
          .from("customer_devices")
          .select("id,device_name,device_type,browser,last_seen_at,trusted,revoked_at")
          .eq("user_id", auth.user.id)
          .order("last_seen_at", { ascending: false }),
      ]);
      if (!active) return;
      if (activityResult.error) toast.error("Login activity अभी उपलब्ध नहीं है");
      if (deviceResult.error) toast.error("Device जानकारी अभी उपलब्ध नहीं है");
      setActivities(activityResult.data || []);
      setDevices(deviceResult.data || []);
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  async function forgetDevice(deviceId: string) {
    if (!window.confirm("क्या आप इस device का record हटाना चाहते हैं?")) return;
    setRemovingDevice(deviceId);
    const db = supabase as any;
    const { error } = await db.rpc("forget_customer_device", {
      _device_id: deviceId,
    });
    if (error) {
      toast.error(error.message || "Device record नहीं हटाया जा सका");
      setRemovingDevice(null);
      return;
    }
    setDevices((current) => current.filter((device) => device.id !== deviceId));
    toast.success("Device record हटा दिया गया");
    setRemovingDevice(null);
  }

  async function logoutAllDevices() {
    if (!window.confirm("क्या आप सभी डिवाइस से Logout करना चाहते हैं?")) return;
    setSigningOut(true);
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) {
      toast.error(error.message);
      setSigningOut(false);
      return;
    }
    toast.success("सभी डिवाइस के सेशन Logout कर दिए गए");
    await navigate({ to: "/customer-login" });
  }

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-2xl font-bold">Account Security</h1>
        <p className="text-sm text-muted-foreground">Login activity और आपके registered devices</p>
      </div>

      <section className="space-y-3 rounded-xl border p-4">
        <h2 className="text-lg font-semibold">Registered Devices</h2>
        {loading ? (
          <p>Loading...</p>
        ) : devices.length === 0 ? (
          <p className="text-sm text-muted-foreground">अभी कोई device record उपलब्ध नहीं है।</p>
        ) : (
          devices.map((device) => (
            <div key={device.id} className="rounded-lg border p-3">
              <p className="font-medium">
                {device.device_name || device.device_type || "Unknown Device"}
              </p>
              <p className="text-sm text-muted-foreground">
                {device.browser || "Browser जानकारी उपलब्ध नहीं"}
              </p>
              <p className="text-xs text-muted-foreground">
                Last active: {new Date(device.last_seen_at).toLocaleString()}
              </p>
              <p className="text-xs">
                {device.revoked_at
                  ? "Revoked"
                  : device.trusted
                    ? "Trusted device"
                    : "Not marked trusted"}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => forgetDevice(device.id)}
                disabled={removingDevice === device.id}
              >
                {removingDevice === device.id ? "Removing..." : "Remove Device"}
              </Button>
            </div>
          ))
        )}
      </section>

      <section className="space-y-3 rounded-xl border p-4">
        <h2 className="text-lg font-semibold">Recent Login Activity</h2>
        {loading ? (
          <p>Loading...</p>
        ) : activities.length === 0 ? (
          <p className="text-sm text-muted-foreground">अभी कोई activity record उपलब्ध नहीं है।</p>
        ) : (
          activities.map((item) => (
            <div key={item.id} className="border-b pb-3 last:border-0">
              <p className="font-medium">{String(item.event_type).replaceAll("_", " ")}</p>
              <p className="text-sm text-muted-foreground">
                {[item.device_name, item.device_type, item.browser].filter(Boolean).join(" • ") ||
                  "Device details unavailable"}
              </p>
              <p className="text-xs text-muted-foreground">
                {new Date(item.created_at).toLocaleString()}
              </p>
            </div>
          ))
        )}
      </section>

      <div className="space-y-2">
        <Button
          variant="destructive"
          className="w-full"
          onClick={logoutAllDevices}
          disabled={signingOut}
        >
          {signingOut ? "Logging out..." : "Logout All Devices"}
        </Button>
        <Button variant="outline" className="w-full" onClick={() => navigate({ to: "/account" })}>
          Back to My Account
        </Button>
      </div>
    </main>
  );
}
