// Where someone invited to run a business's wall uses their one-time code and
// chooses a password. Wrapped in a function because page scripts share one scope.
(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  $("invite-email").value = params.get("email") ?? "";
  $("invite-code").value = params.get("code") ?? "";
  // The code is not left in the address bar or the browser's history.
  if (params.has("code")) history.replaceState(null, "", "/invite");
  const first = !$("invite-email").value
    ? "invite-email"
    : !$("invite-code").value
      ? "invite-code"
      : "invite-password";
  $(first).focus();

  const fail = (text) => {
    $("invite-error").textContent = text;
    $("invite-error").hidden = false;
  };
  const done = (title, text) => {
    $("invite-form").hidden = true;
    $("invite-done-title").textContent = title;
    $("invite-done-text").textContent = text;
    $("invite-done").hidden = false;
    $("invite-done").focus();
  };

  $("invite-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("invite-error").hidden = true;
    const email = $("invite-email").value.trim();
    const code = $("invite-code").value.trim();
    const password = $("invite-password").value;
    if (!email || window.coverditEmailProblem?.(email, false)) {
      return fail("Enter your email address, like you@example.org.");
    }
    if (code.replace(/[^a-z0-9]/gi, "").length < 8) {
      return fail("Enter the eight letters and numbers of your code.");
    }
    if (password.length < 8) {
      return fail("Choose a password of at least 8 characters.");
    }
    $("invite-submit").disabled = true;
    try {
      const response = await fetch("/auth/invite", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, code, password }),
      });
      if (response.ok) {
        // Signed in here too, so the business can start on its wall at once.
        const { token } = await response.json().catch(() => ({}));
        if (token) {
          try {
            localStorage.setItem("coverdit.session", token);
            localStorage.setItem("coverdit.email", email);
            location.assign("/manage");
            return;
          } catch {}
        }
        return done(
          "Your sign-in is ready",
          `Open the Coverdit app, choose “Use email and a password”, then “Sign in”, and enter ${email} and the password you just chose. Your business is under “Your business”.`,
        );
      }
      const { error } = await response.json().catch(() => ({}));
      if (error === "sign_in_as_usual") {
        return done(
          "You already have an account",
          "This email already signs in with Apple or Google. Open the Coverdit app and sign in that way, as usual. Your business is now under “Your business”.",
        );
      }
      fail(
        error === "invalid_invite"
          ? "That email and code do not match, or the code has run out. Check them, or ask Coverdit for a new code."
          : error === "account_hidden"
            ? "This account is paused. Write to hello@coverdit.org."
            : "That did not work. Please try again.",
      );
    } catch {
      fail("We could not reach Coverdit. Check your connection.");
    } finally {
      $("invite-submit").disabled = false;
    }
  });
})();
