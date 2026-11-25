/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export const Route = createFileRoute("/account/notifications")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/customer-login" });
  },
  component: CustomerNotifications,
});

function CustomerNotifications() {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      setLoading(false);
      return;
    }

    const { data, error } = await (supabase as any)
      .from("customer_notifications")
      .select("id,notification_type,title,message,action_url,read_at,created_at")
      .eq("user_id", auth.user.id)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      toast.error("Notifications लोड नहीं हो सकीं। Database migration जाँचें।");
    } else {
      setNotifications(data ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  async function openNotification(item: any) {
    if (!item.read_at) {
      setBusyId(item.id);
      const { error } = await (supabase as any)
        .from("customer_notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", item.id);

      if (error) {
        toast.error("Notification को Read नहीं किया जा सका");
        setBusyId(null);
        return;
      }

      setNotifications((current) =>
        current.map((notification) =>
          notification.id === item.id
            ? { ...notification, read_at: new Date().toISOString() }
            : notification,
        ),
      );
      setBusyId(null);
    }

    if (item.action_url?.startsWith("/") && !item.action_url.startsWith("//")) {
      await navigate({ to: item.action_url as never });
    }
  }

  async function markAllRead() {
    const unread = notifications.filter((item) => !item.read_at);
    if (unread.length === 0) return;

    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return;

    const { error } = await (supabase as any)
      .from("customer_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("user_id", auth.user.id)
      .is("read_at", null);

    if (error) {
      toast.error("Notifications अपडेट नहीं हो सकीं");
      return;
    }

    setNotifications((current) =>
      current.map((item) => ({
        ...item,
        read_at: item.read_at || new Date().toISOString(),
      })),
    );
    toast.success("सभी Notifications Read हो गईं");
  }

  const unreadCount = notifications.filter((item) => !item.read_at).length;

  return (
    <main className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Notifications</h1>
          <p className="text-sm text-muted-foreground">आपके Orders और Account Security के Updates</p>
        </div>
        <Button variant="outline" size="sm" onClick={markAllRead} disabled={unreadCount === 0}>
          Mark all read
        </Button>
      </div>

      {loading ? (
        <p className="py-8 text-center text-muted-foreground">Loading notifications...</p>
      ) : notifications.length === 0 ? (
        <div className="rounded-xl border p-8 text-center text-muted-foreground">
          अभी कोई Notification उपलब्ध नहीं है।
        </div>
      ) : (
        <section className="space-y-3">
          {notifications.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => void openNotification(item)}
              disabled={busyId === item.id}
              className={`w-full rounded-xl border p-4 text-left transition-colors hover:bg-accent ${
                item.read_at ? "bg-card" : "border-primary/40 bg-primary/5"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{item.title}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{item.message}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {new Date(item.created_at).toLocaleString()}
                  </p>
                </div>
                {!item.read_at && <span className="mt-1 size-2 shrink-0 rounded-full bg-primary" />}
              </div>
            </button>
          ))}
        </section>
      )}

      <Button variant="outline" className="w-full" onClick={() => navigate({ to: "/account" })}>
        Back to My Account
      </Button>
    </main>
  );
}
