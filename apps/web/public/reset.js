// Where the link in a "choose a new password" email lands. Wrapped in a function
// because page scripts share one scope.
(() => {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const token = params.get("t") ?? "";
  // The link is not left in the address bar or the browser's history.
  if (params.has("t")) history.replaceState(null, "", "/reset");

  const fail = (text) => {
    $("reset-error").textContent = text;
    $("reset-error").hidden = false;
  };
  const done = (title, text, link) => {
    $("reset-form").hidden = true;
    $("reset-done-title").textContent = title;
    $("reset-done-text").textContent = text;
    $("reset-done-link").textContent = link.text;
    $("reset-done-link").href = link.href;
    $("reset-done").hidden = false;
    $("reset-done").focus();
  };
  const stale = () =>
    done(
      "That link no longer works",
      "It may have been used already, or be too old. Open the menu, choose Sign in, then “Forgot your password?” to get a new one.",
      { text: "Back to Coverdit", href: "/" },
    );
  if (token.length < 20) return stale();
  $("reset-password").focus();

  $("reset-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("reset-error").hidden = true;
    const password = $("reset-password").value;
    if (password.length < 8) {
      return fail("Choose a password of at least 8 characters.");
    }
    $("reset-submit").disabled = true;
    try {
      const response = await fetch("/auth/reset", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && body.token) {
        try {
          localStorage.setItem("coverdit.session", body.token);
          localStorage.setItem("coverdit.email", body.account?.email ?? "");
          localStorage.setItem("coverdit.persona", body.account?.persona ?? "");
        } catch {}
        const business = body.account?.persona === "business";
        return done(
          "Your new password is saved",
          "You are signed in here. Use the same email and new password in the Coverdit app.",
          business
            ? { text: "Go to your business", href: "/manage" }
            : { text: "Go to Coverdit", href: "/" },
        );
      }
      if (response.status === 401) return stale();
      fail(
        body.error === "account_hidden"
          ? "This account cannot be used. Write to us if you think that is a mistake."
          : "That did not work. Please try again.",
      );
    } catch {
      fail("That did not send. Check your connection and try again.");
    } finally {
      $("reset-submit").disabled = false;
    }
  });
})();
