import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { recordCustomerLogin } from "@/lib/customer-device";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type CustomerMode = "login" | "register";

export const Route = createFileRoute("/customer-login")({
  head: () => ({
    meta: [{ title: "Customer Account — KTL PRIVATE SHOP" }],
  }),
  component: CustomerLogin,
});

function CustomerLogin() {
  const [mode, setMode] = useState<CustomerMode>("login");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [busy, setBusy] = useState(false);
  const [widgetReady, setWidgetReady] = useState(false);
  const [reqId, setReqId] = useState("");

  useEffect(() => {
    let cancelled = false;

    const initializeWidget = () => {
      if (cancelled) return;

      if (typeof window.initSendOTP !== "function") {
        toast.error("MSG91 Widget initialization method is unavailable.");
        return;
      }

      try {
        window.initSendOTP({
          widgetId: import.meta.env.VITE_MSG91_WIDGET_ID,
          tokenAuth: import.meta.env.VITE_MSG91_WIDGET_TOKEN_AUTH,
          exposeMethods: true,

          success: (data: unknown) => {
            console.log("MSG91 Widget initialized successfully.", data);
          },

          failure: (error: unknown) => {
            console.error("MSG91 SDK raw failure:", error);

            const item =
              error && typeof error === "object" ? (error as Record<string, unknown>) : {};

            const detail =
              item["message"] ||
              (item["data"] as Record<string, unknown> | undefined)?.["message"] ||
              (item["errors"] as unknown[] | undefined)?.[0] ||
              (
                (item["data"] as Record<string, unknown> | undefined)?.["errors"] as
                  unknown[] | undefined
              )?.[0] ||
              `HTTP ${item["status"] || "unknown"}: MSG91 request failed`;

            toast.error(`MSG91: ${String(detail)}`);
          },
        });

        const waitForMethods = (attempt = 0) => {
          if (cancelled) return;

          if (
            typeof window.sendOtp === "function" &&
            typeof window.retryOtp === "function" &&
            typeof window.verifyOtp === "function"
          ) {
            setWidgetReady(true);
            console.log("MSG91 OTP methods are ready.");
            return;
          }

          if (attempt >= 50) {
            toast.error("MSG91 OTP methods are not ready. Please refresh.");
            return;
          }

          window.setTimeout(() => waitForMethods(attempt + 1), 200);
        };

        waitForMethods();
      } catch (error) {
        console.error("MSG91 initialization failed:", error);
        toast.error("Unable to initialize MSG91 OTP Widget.");
      }
    };

    if (!import.meta.env.VITE_MSG91_WIDGET_ID || !import.meta.env.VITE_MSG91_WIDGET_TOKEN_AUTH) {
      toast.error("MSG91 Widget ID or TokenAuth is missing in .env.");
      return;
    }

    if (typeof window.initSendOTP === "function") {
      initializeWidget();

      return () => {
        cancelled = true;
      };
    }

    const urls = [
      "https://verify.msg91.com/otp-provider.js",
      "https://verify.phone91.com/otp-provider.js",
    ];

    let index = 0;

    const loadNext = () => {
      index++;

      if (index < urls.length) {
        loadScript();
      } else if (!cancelled) {
        toast.error("MSG91 Widget script could not be loaded.");
      }
    };

    const loadScript = () => {
      if (cancelled) return;

      const script = document.createElement("script");
      const scriptUrl = urls[index];
      if (!scriptUrl) {
        loadNext();
        return;
      }
      script.src = scriptUrl;
      script.async = true;

      script.onload = () => {
        if (typeof window.initSendOTP === "function") {
          initializeWidget();
        } else {
          script.remove();
          loadNext();
        }
      };

      script.onerror = () => {
        script.remove();
        loadNext();
      };

      document.head.appendChild(script);
    };

    loadScript();

    return () => {
      cancelled = true;
    };
  }, []);

  function normalizePhone(value: string) {
    const digits = value.replace(/\D/g, "");

    if (/^[6-9]\d{9}$/.test(digits)) {
      return `+91${digits}`;
    }

    if (/^91[6-9]\d{9}$/.test(digits)) {
      return `+${digits}`;
    }

    return "";
  }

  function getIdentifier(value: string) {
    return value.replace(/\D/g, "");
  }

  function changeMode(nextMode: CustomerMode) {
    if (busy) return;

    setMode(nextMode);
    setPhone("");
    setOtp("");
    setReqId("");
    setStep("phone");
  }

  function handleOtpError(error: unknown, fallback: string) {
    console.error("MSG91 OTP error:", error);

    function getMessages(value: unknown): string[] {
      if (typeof value === "string") return [value];

      if (Array.isArray(value)) {
        return value.flatMap(getMessages);
      }

      if (value && typeof value === "object") {
        const item = value as Record<string, unknown>;

        const preferred = [
          item["message"],
          item["error"],
          item["errors"],
          item["data"],
          item["apiResponse"],
        ];

        const messages = preferred.flatMap(getMessages);

        return messages.length ? messages : Object.values(item).flatMap(getMessages);
      }

      return [];
    }

    const message = getMessages(error).filter(Boolean)[0] || fallback;

    toast.error(message);
    setBusy(false);
  }

  function sendOtp(e: React.FormEvent) {
    e.preventDefault();

    const normalized = normalizePhone(phone);

    if (!normalized) {
      toast.error("Enter a valid 10-digit Indian mobile number.");
      return;
    }

    if (!widgetReady || typeof window.sendOtp !== "function") {
      toast.error("MSG91 Widget is still loading. Please try again.");
      return;
    }

    setBusy(true);

    window.sendOtp(
      getIdentifier(normalized),

      (data) => {
        const responseData =
          data["data"] && typeof data["data"] === "object"
            ? (data["data"] as Record<string, unknown>)
            : {};

        const requestId =
          responseData["request_id"] ||
          responseData["requestId"] ||
          responseData["reqId"] ||
          data["request_id"] ||
          data["requestId"] ||
          data["reqId"] ||
          (typeof data["message"] === "string" ? data["message"] : "");

        const newReqId = requestId ? String(requestId) : "";

        if (!newReqId) {
          toast.error("OTP request sent, but MSG91 did not return a request ID.");

          setBusy(false);
          return;
        }

        setReqId(newReqId);
        setPhone(normalized);
        setOtp("");
        setStep("otp");

        toast.success("OTP request sent. Check your SMS.");
        setBusy(false);
      },

      (error) => handleOtpError(error, "Unable to send OTP."),
    );
  }

  function resendOtp() {
    if (!reqId || typeof window.retryOtp !== "function") {
      toast.error("OTP request expired. Please request a new OTP.");
      setStep("phone");
      return;
    }

    setBusy(true);

    window.retryOtp(
      "11",

      (data) => {
        const responseData =
          data["data"] && typeof data["data"] === "object"
            ? (data["data"] as Record<string, unknown>)
            : {};

        const requestId =
          responseData["request_id"] ||
          responseData["requestId"] ||
          responseData["reqId"] ||
          data["request_id"] ||
          data["requestId"] ||
          data["reqId"] ||
          (typeof data["message"] === "string" ? data["message"] : "");

        if (requestId) {
          setReqId(String(requestId));
        }

        setOtp("");
        toast.success("OTP resend request submitted.");
        setBusy(false);
      },

      (error) => handleOtpError(error, "Unable to resend OTP."),

      reqId,
    );
  }

  function verifyOtp(e: React.FormEvent) {
    e.preventDefault();

    if (!/^\d{6}$/.test(otp)) {
      toast.error("Enter the 6-digit OTP.");
      return;
    }

    if (!reqId || typeof window.verifyOtp !== "function") {
      toast.error("OTP request is missing. Please request a new OTP.");
      return;
    }

    setBusy(true);

    window.verifyOtp(
      otp,

      async (data) => {
        try {
          const accessToken =
            data?.["access-token"] ||
            (data?.type === "success" && typeof data.message === "string" ? data.message : "");

          if (!accessToken) {
            throw new Error("MSG91 access token was not received.");
          }

          const { data: accountData, error: functionError } = await supabase.functions.invoke(
            "verify-msg91-otp",
            {
              body: {
                accessToken,
                mode,
              },
            },
          );

          if (functionError) {
            let detail = functionError.message;
            const context = functionError.context;

            if (context instanceof Response) {
              const responseBody = await context.clone().text();

              try {
                const parsed = JSON.parse(responseBody);

                detail = parsed.error || parsed.message || responseBody || detail;
              } catch {
                if (responseBody) detail = responseBody;
              }

              console.error("MSG91 Edge Function HTTP status:", context.status);
            }

            throw new Error(detail);
          }

          if (!accountData?.success || typeof accountData.tokenHash !== "string") {
            throw new Error(
              accountData?.error ||
                (mode === "register" ? "Customer registration failed." : "Customer login failed."),
            );
          }

          const { error: sessionError } = await supabase.auth.verifyOtp({
            token_hash: accountData.tokenHash,
            type: "magiclink",
          });

          if (sessionError) throw sessionError;

          toast.success(
            mode === "register"
              ? "Registration successful. Your account is ready."
              : "Mobile verified. Login successful.",
          );

          try {
            await recordCustomerLogin();
          } catch (trackingError) {
            console.error("Customer device tracking failed:", trackingError);

            toast.warning(
              "Account access successful, but device tracking is temporarily unavailable.",
            );
          }

          const requestedReturnTo = new URLSearchParams(window.location.search).get("returnTo");
          const safeReturnTo =
            requestedReturnTo &&
            requestedReturnTo.startsWith("/") &&
            !requestedReturnTo.startsWith("//")
              ? requestedReturnTo
              : "/";

          window.location.assign(safeReturnTo);
        } catch (error) {
          console.error("MSG91 customer account verification failed:", error);

          toast.error(error instanceof Error ? error.message : "OTP verification failed.");
        } finally {
          setBusy(false);
        }
      },

      (error) => handleOtpError(error, "OTP verification failed."),

      reqId,
    );
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md items-center px-4 py-10">
      <section className="w-full space-y-5 rounded-2xl border border-border bg-card p-6 shadow-card">
        <div className="space-y-1 text-center">
          <h1 className="text-2xl font-bold">Customer Account</h1>

          <p className="text-sm text-muted-foreground">
            {step === "phone"
              ? "Choose Registration or Login to continue with your mobile number."
              : `Enter the OTP sent to ${phone}.`}
          </p>

          {!widgetReady && (
            <p className="text-xs text-muted-foreground">Loading secure OTP service…</p>
          )}
        </div>

        {step === "phone" && (
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant={mode === "login" ? "default" : "outline"}
              className="w-full"
              disabled={busy}
              onClick={() => changeMode("login")}
            >
              Login
            </Button>

            <Button
              type="button"
              variant={mode === "register" ? "default" : "outline"}
              className="w-full"
              disabled={busy}
              onClick={() => changeMode("register")}
            >
              Registration
            </Button>
          </div>
        )}

        {step === "phone" ? (
          <form onSubmit={sendOtp} className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {mode === "register"
                ? "New customers: verify your mobile number to create an account."
                : "Existing customers: enter the mobile number already registered with KTL."}
            </p>

            <label className="block space-y-2 text-sm font-medium">
              Mobile Number
              <Input
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="10-digit mobile number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
            </label>

            <Button type="submit" className="w-full" disabled={busy || !widgetReady}>
              {busy ? "Sending OTP…" : "Send SMS OTP"}
            </Button>
          </form>
        ) : (
          <form onSubmit={verifyOtp} className="space-y-4">
            <label className="block space-y-2 text-sm font-medium">
              6-Digit OTP
              <Input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="Enter OTP"
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                required
              />
            </label>

            <Button type="submit" className="w-full" disabled={busy}>
              {busy
                ? "Verifying…"
                : mode === "register"
                  ? "Verify OTP & Register"
                  : "Verify OTP & Login"}
            </Button>

            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={resendOtp}
            >
              Resend OTP
            </Button>

            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => {
                setStep("phone");
                setOtp("");
                setReqId("");
              }}
            >
              Change Mobile Number
            </Button>
          </form>
        )}

        <p className="text-center text-xs text-muted-foreground">Master Admin login is separate.</p>
      </section>
    </main>
  );
}
