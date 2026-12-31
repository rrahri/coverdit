// The page behind the "Stop emails like this" link in an invitation. A press of
// the button is asked for, so a mail program that opens links to check them does
// not unsubscribe anyone. Wrapped in a function because page scripts share one scope.
(() => {
  const $ = (id) => document.getElementById(id);
  const token = new URLSearchParams(location.search).get("t") ?? "";
  // The link's value is not left in the address bar or the browser's history.
  if (token) history.replaceState(null, "", "/unsubscribe");
  const fail = (text) => {
    $("unsub-error").textContent = text;
    $("unsub-error").hidden = false;
  };
  if (!token) {
    fail(
      "This link is missing its last part. Open it again from the email, or write to us and we will stop the emails for you.",
    );
    $("unsub-go").hidden = true;
    return;
  }
  $("unsub-go").addEventListener("click", async () => {
    $("unsub-go").disabled = true;
    const response = await fetch("/outreach/unsubscribe", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    }).catch(() => null);
    if (!response?.ok) {
      $("unsub-go").disabled = false;
      return fail(
        "That did not go through. Check your connection and try again.",
      );
    }
    $("unsub-ask").hidden = true;
    $("unsub-done").hidden = false;
    $("unsub-done").focus();
  });
})();
