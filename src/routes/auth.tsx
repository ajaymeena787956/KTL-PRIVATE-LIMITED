import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { MASTER_ADMIN_EMAIL } from "@/lib/master-admin";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Master Admin Login — KTL PRIVATE LIMITED" },
      {
        name: "description",
        content: "Master Admin sign in and registration for KTL PRIVATE LIMITED.",
      },
      { property: "og:title", content: "Master Admin Login — KTL" },
      { property: "og:description", content: "Master Admin sign in." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Auth,
});

type Mode = "in" | "forgot";
function Auth() {
  const nav = useNavigate();
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState(MASTER_ADMIN_EMAIL);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [mfaStep, setMfaStep] = useState<"none" | "setup" | "verify">("none");
  const [factorId, setFactorId] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [secret, setSecret] = useState("");
  const [otp, setOtp] = useState("");
  const [recoveryStep, setRecoveryStep] = useState<"request" | "otp" | "password">("request");
  const [recoveryOtp, setRecoveryOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  async function go(e: React.FormEvent) {
    e.preventDefault();
    setSent(null);
    setBusy(true);
    try {
      if (mode === "in") {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password: pw,
        });
        if (error) throw error;
        const { data: ok } = await supabase.rpc("is_admin");
        if (!ok) {
          await supabase.auth.signOut();
          throw new Error("This account does not have Master Admin access.");
        }
        const { data: factors, error: factorError } = await supabase.auth.mfa.listFactors();
        if (factorError) throw factorError;
        const verified = factors.totp.find((factor) => factor.status === "verified");
        if (verified) {
          const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
            factorId: verified.id,
          });
          if (challengeError) throw challengeError;
          setFactorId(verified.id);
          setChallengeId(challenge.id);
          setMfaStep("verify");
        } else {
          const pending = factors.all.find(
            (factor) =>
              factor.factor_type === "totp" &&
              factor.status === "unverified" &&
              factor.friendly_name === "KTL Master Admin",
          );

          if (pending) {
            const { error: unenrollError } = await supabase.auth.mfa.unenroll({
              factorId: pending.id,
            });
            if (unenrollError) throw unenrollError;
          }

          const { data: enrolled, error: enrollError } = await supabase.auth.mfa.enroll({
            factorType: "totp",
            friendlyName: "KTL Master Admin",
            issuer: "KTL PRIVATE LIMITED",
          });
          if (enrollError) throw enrollError;
          const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
            factorId: enrolled.id,
          });
          if (challengeError) throw challengeError;
          setFactorId(enrolled.id);
          setChallengeId(challenge.id);
          setQrCode(enrolled.totp.qr_code);
          setSecret(enrolled.totp.secret);
          setMfaStep("setup");
        }
        setPw("");
        setOtp("");
        return;
      } else if (recoveryStep === "request") {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
        if (error) throw error;
        setRecoveryStep("otp");
        setSent("If this is the registered Master Admin email, a recovery code has been sent.");
      } else if (recoveryStep === "otp") {
        if (!/^\d{6}$/.test(recoveryOtp)) {
          throw new Error("Enter the 6-digit email recovery code.");
        }
        const { error } = await supabase.auth.verifyOtp({
          email: email.trim(),
          token: recoveryOtp,
          type: "recovery",
        });
        if (error) throw error;

        const { data: isAdmin, error: roleError } = await supabase.rpc("is_admin");
        if (roleError) throw roleError;
        if (!isAdmin) {
          await supabase.auth.signOut();
          throw new Error("This account does not have Master Admin access.");
        }
        setRecoveryStep("password");
        setSent("Email verified. Set your new password.");
      } else {
        if (newPassword.length < 8) throw new Error("Password must be at least 8 characters.");
        if (newPassword !== confirmPassword) throw new Error("Passwords do not match.");

        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
        await supabase.auth.signOut();
        setMode("in");
        setRecoveryStep("request");
        setRecoveryOtp("");
        setNewPassword("");
        setConfirmPassword("");
        setPw("");
        setSent("Password updated. Sign in again and complete Master Admin OTP verification.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }
  async function verifyMfa(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(otp)) {
      toast.error("Enter the 6-digit authenticator code.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.mfa.verify({
        factorId,
        challengeId,
        code: otp,
      });
      if (error) throw error;
      const { data: ok, error: roleError } = await supabase.rpc("is_admin");
      if (roleError) throw roleError;
      if (!ok) {
        await supabase.auth.signOut();
        throw new Error("This account does not have Master Admin access.");
      }
      toast.success("Master Admin OTP verified.");
      nav({ to: "/admin" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "OTP verification failed");
    } finally {
      setBusy(false);
    }
  }

  const title =
    mfaStep !== "none"
      ? mfaStep === "setup"
        ? "Set up Master Admin OTP"
        : "Master Admin OTP verification"
      : mode === "in"
        ? "Master Admin sign in"
        : "Recover Master Admin password";
  return (
    <div className="flex min-h-screen items-center justify-center bg-soft p-4">
      <form
        onSubmit={mfaStep === "none" ? go : verifyMfa}
        className="w-full max-w-sm space-y-4 rounded-2xl border border-border bg-card p-6 shadow-card"
      >
        <img src="/icon-192.png" alt="KTL" className="size-12 rounded-xl" />
        <h1 className="text-2xl font-bold">{title}</h1>
        {mfaStep === "none" ? (
          <>
            {(mode === "in" || recoveryStep === "request") && (
              <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            )}
            {mode === "in" && (
              <div className="space-y-1.5">
                <Label htmlFor="pw">Password</Label>
                <Input
                  id="pw"
                  type="password"
                  autoComplete="current-password"
                  minLength={8}
                  required
                  value={pw}
                  onChange={(e) => setPw(e.target.value)}
                />
              </div>
            )}
            {mode === "forgot" && recoveryStep === "otp" && (
              <div className="space-y-1.5">
                <Label htmlFor="recovery-otp">6-digit email recovery code</Label>
                <Input
                  id="recovery-otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={recoveryOtp}
                  onChange={(e) => setRecoveryOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                />
              </div>
            )}
            {mode === "forgot" && recoveryStep === "password" && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="new-password">New password</Label>
                  <Input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="confirm-password">Confirm new password</Label>
                  <Input
                    id="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </div>
              </>
            )}
            {sent && (
              <p className="rounded-lg bg-accent p-3 text-sm text-accent-foreground">{sent}</p>
            )}
            <Button className="w-full" disabled={busy}>
              {busy
                ? "Please wait…"
                : mode === "in"
                  ? "Sign in"
                  : recoveryStep === "request"
                    ? "Send recovery OTP"
                    : recoveryStep === "otp"
                      ? "Verify recovery OTP"
                      : "Update password"}
            </Button>
          </>
        ) : (
          <>
            {mfaStep === "setup" && (
              <>
                <p className="text-sm text-muted-foreground">
                  Scan this QR code using Google Authenticator or another TOTP authenticator app.
                </p>
                {qrCode && (
                  <img
                    src={qrCode}
                    alt="Authenticator setup QR code"
                    className="mx-auto max-w-56 rounded-lg border bg-white p-2"
                  />
                )}
                <p className="break-all text-xs text-muted-foreground">
                  Manual setup key: {secret}
                </p>
              </>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="otp">6-digit authenticator code</Label>
              <Input
                id="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\\D/g, "").slice(0, 6))}
              />
            </div>
            <Button className="w-full" disabled={busy || otp.length !== 6}>
              {busy ? "Verifying…" : mfaStep === "setup" ? "Verify and activate OTP" : "Verify OTP"}
            </Button>
            <button
              type="button"
              className="w-full text-sm text-primary"
              onClick={async () => {
                await supabase.auth.signOut();
                setMfaStep("none");
                setFactorId("");
                setChallengeId("");
                setQrCode("");
                setSecret("");
                setOtp("");
              }}
            >
              Cancel and sign out
            </button>
          </>
        )}
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          {mode !== "in" && (
            <button
              type="button"
              className="text-primary"
              onClick={() => {
                setMode("in");
                setRecoveryStep("request");
                setRecoveryOtp("");
                setNewPassword("");
                setConfirmPassword("");
                setSent(null);
              }}
            >
              Back to sign in
            </button>
          )}
          {mode === "in" && (
            <button
              type="button"
              className="text-primary"
              onClick={() => {
                setRecoveryStep("request");
                setRecoveryOtp("");
                setNewPassword("");
                setConfirmPassword("");
                setSent(null);
                setMode("forgot");
              }}
            >
              Forgot password?
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
