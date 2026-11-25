import { supabase } from "@/integrations/supabase/client";

const DEVICE_KEY = "ktl_customer_device_id";

function getDeviceFingerprint(): string {
  let id = localStorage.getItem(DEVICE_KEY);

  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }

  return id;
}

function getDeviceDetails() {
  const ua = navigator.userAgent;
  const deviceType = /iPad|Tablet/i.test(ua)
    ? "tablet"
    : /Mobile|Android|iPhone/i.test(ua)
      ? "mobile"
      : "desktop";

  let deviceName = "Unknown device";
  if (/Android/i.test(ua)) deviceName = "Android device";
  else if (/iPhone/i.test(ua)) deviceName = "iPhone";
  else if (/iPad/i.test(ua)) deviceName = "iPad";
  else if (/Windows/i.test(ua)) deviceName = "Windows PC";
  else if (/Macintosh/i.test(ua)) deviceName = "Mac";
  else if (/Linux/i.test(ua)) deviceName = "Linux device";

  let browser = "Unknown browser";
  if (/Edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/SamsungBrowser/i.test(ua)) browser = "Samsung Internet";
  else if (/OPR\//i.test(ua)) browser = "Opera";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  return { deviceName, deviceType, browser };
}

export async function recordCustomerLogin(): Promise<void> {
  const details = getDeviceDetails();
  const client = supabase as unknown as {
    rpc: (
      name: "record_customer_login",
      args: {
        _device_fingerprint: string;
        _device_name: string;
        _device_type: string;
        _browser: string;
      },
    ) => Promise<{ error: { message: string } | null }>;
  };

  const { error } = await client.rpc("record_customer_login", {
    _device_fingerprint: getDeviceFingerprint(),
    _device_name: details.deviceName,
    _device_type: details.deviceType,
    _browser: details.browser,
  });

  if (error) throw error;
}
