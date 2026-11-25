import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(data: object, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

async function makeAlias(phone: string, secret: string) {
  const bytes = new TextEncoder().encode(`${secret}:${phone}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);

  const hex = Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return `customer-${hex}@ktl.invalid`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return response(
      {
        success: false,
        error: "Method not allowed",
      },
      405,
    );
  }

  let admin: ReturnType<typeof createClient> | null = null;
  let newlyCreatedUserId: string | null = null;

  try {
    const authkey = Deno.env.get("MSG91_AUTHKEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!authkey || !supabaseUrl || !serviceKey) {
      return response(
        {
          success: false,
          error: "Server configuration missing",
        },
        500,
      );
    }

    const body = await req.json();
    const accessToken = body.accessToken;
    const mode = body.mode;

    if (mode !== "login" && mode !== "register") {
      return response(
        {
          success: false,
          error: "Invalid customer authentication mode",
        },
        400,
      );
    }

    if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 5000) {
      return response(
        {
          success: false,
          error: "Valid access token required",
        },
        400,
      );
    }

    // Verify MSG91 access token on the server.
    const verification = await fetch("https://api.msg91.com/api/v5/widget/verifyAccessToken", {
      method: "POST",
      headers: {
        authkey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        "access-token": accessToken,
      }),
    });

    const result = await verification.json();

    if (!verification.ok || result.type !== "success" || typeof result.message !== "string") {
      return response(
        {
          success: false,
          error: "MSG91 verification failed",
        },
        401,
      );
    }

    const rawPhone = result.message.replace(/\D/g, "");

    const phone =
      rawPhone.startsWith("91") && rawPhone.length === 12 ? rawPhone.slice(2) : rawPhone;

    if (!/^[6-9]\d{9}$/.test(phone)) {
      return response(
        {
          success: false,
          error: "Verified number is not a valid Indian mobile number",
        },
        400,
      );
    }

    admin = createClient(supabaseUrl, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    // Find an existing customer profile.
    const { data: profile, error: profileError } = await admin
      .from("customer_profiles")
      .select("user_id, account_status")
      .eq("phone_normalized", phone)
      .maybeSingle();

    if (profileError) {
      console.error("Customer profile lookup:", profileError);
      throw new Error("Customer profile lookup failed");
    }

    // LOGIN: Existing registration is compulsory.
    if (mode === "login" && !profile?.user_id) {
      return response(
        {
          success: false,
          error: "This mobile number is not registered. Please register first.",
        },
        404,
      );
    }

    // REGISTRATION: Duplicate number is not allowed.
    if (mode === "register" && profile?.user_id) {
      return response(
        {
          success: false,
          error: "This mobile number is already registered. Please login.",
        },
        409,
      );
    }

    let email: string;
    let userId: string;
    let tokenHash: string | undefined;

    if (mode === "login") {
      userId = profile!.user_id;

      // Reject blocked accounts.
      if (profile!.account_status === "blocked") {
        return response(
          {
            success: false,
            error: "Your customer account is blocked. Please contact support.",
          },
          403,
        );
      }

      const { data: userData, error: userError } = await admin.auth.admin.getUserById(userId);

      if (userError || !userData.user) {
        throw new Error("Existing customer account not found");
      }

      // Protect Master Admin.
      const { data: adminRole, error: adminRoleError } = await admin
        .from("user_roles")
        .select("role")
        .eq("user_id", userId)
        .eq("role", "admin")
        .maybeSingle();

      if (adminRoleError) {
        throw new Error("Admin role verification failed");
      }

      if (adminRole) {
        return response(
          {
            success: false,
            error: "This number cannot use customer login",
          },
          403,
        );
      }

      email = userData.user.email || "";

      if (!email) {
        email = await makeAlias(phone, authkey);

        const { error: updateError } = await admin.auth.admin.updateUserById(userId, {
          email,
          email_confirm: true,
        });

        if (updateError) {
          throw new Error("Customer login setup failed");
        }
      }
    } else {
      // REGISTRATION: Create account only after MSG91 verification.
      email = await makeAlias(phone, authkey);

      // Generate a strong random password; customers will use MSG91 OTP.
      const temporaryPassword = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");

      const { data: createdUser, error: createError } = await admin.auth.admin.createUser({
        email,
        password: temporaryPassword,
        email_confirm: true,
      });

      if (createError || !createdUser.user) {
        console.error("Customer account creation:", createError);
        throw new Error("Unable to create customer account");
      }

      userId = createdUser.user.id;
      newlyCreatedUserId = userId;

      // Generate the login token for the newly confirmed account.
      const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });

      if (linkError || !linkData.properties?.hashed_token) {
        console.error("Registration token generation:", linkError);
        throw new Error("Registration login token generation failed");
      }

      tokenHash = linkData.properties.hashed_token;

      const { error: insertError } = await admin.from("customer_profiles").insert({
        user_id: userId,
        phone_normalized: phone,
        phone_verified_at: new Date().toISOString(),
      });

      if (insertError) {
        console.error("Customer profile creation:", insertError);
        throw new Error("Customer profile creation failed");
      }
    }

    // Ensure customer role exists without overwriting admin roles.
    const { error: roleError } = await admin.from("user_roles").upsert(
      {
        user_id: userId,
        role: "user",
      },
      {
        onConflict: "user_id,role",
        ignoreDuplicates: true,
      },
    );

    if (roleError) {
      console.error("Customer role setup:", roleError);
      throw new Error("Customer role setup failed");
    }

    // Login mode needs a fresh token for the existing customer.
    if (mode === "login") {
      const { data: loginData, error: loginError } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email,
      });

      if (loginError || !loginData.properties?.hashed_token) {
        console.error("Login token generation:", loginError);
        throw new Error("Supabase login token generation failed");
      }

      tokenHash = loginData.properties.hashed_token;
    }

    if (!tokenHash) {
      throw new Error("Supabase login token missing");
    }

    // Successful registration/login: do not roll back.
    newlyCreatedUserId = null;

    return response({
      success: true,
      tokenHash,
      mode,
    });
  } catch (error) {
    console.error("MSG91 customer authentication error:", error);

    // Roll back only a newly created registration account.
    if (admin && newlyCreatedUserId) {
      const { error: deleteError } = await admin.auth.admin.deleteUser(newlyCreatedUserId);

      if (deleteError) {
        console.error("Registration rollback failed:", deleteError);
      }
    }

    return response(
      {
        success: false,
        error: "Secure customer authentication failed",
      },
      500,
    );
  }
});
