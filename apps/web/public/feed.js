// The feed page: who covered what, and where, newest first. The same words as
// the app (packages/shared coverdIt and feedLine). It never shows an amount.
(() => {
  const byId = (id) => document.getElementById(id);
  const node = (tag, props, ...children) => {
    const made = Object.assign(document.createElement(tag), props);
    made.append(...children.filter((child) => child != null));
    return made;
  };
  // The same sign-in the Give, wall and business pages keep.
  const TOKEN = "coverdit.session";
  const token = () => {
    try {
      return localStorage.getItem(TOKEN);
    } catch {
      return null;
    }
  };
  const headers = () => (token() ? { authorization: `Bearer ${token()}` } : {});

  const coverdIt = (who) => `${who || "A neighbor"} CoverdIt`;
  const line = (entry) =>
    entry.item && entry.placeName
      ? `${entry.item} at ${entry.placeName}${entry.area ? `, ${entry.area}` : ""}`
      : entry.area
        ? `A gift to help someone in ${entry.area}`
        : "A gift to help someone, anywhere";

  // A person's round picture: their photo, their short video playing silently
  // in a loop, or their initials. Nobody named is a plain heart.
  function picture(entry) {
    const box = node("span", {
      className: `feed-avatar${entry.name ? "" : " is-plain"}`,
    });
    if (entry.avatar?.kind === "photo") {
      box.append(
        node("img", { src: entry.avatar.url, alt: "", loading: "lazy" }),
      );
    } else if (entry.avatar?.kind === "video") {
      const video = node("video", {
        src: entry.avatar.url,
        muted: true,
        loop: true,
        playsInline: true,
        // People who asked for less motion get a still first frame.
        autoplay: !matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
      video.setAttribute("aria-hidden", "true");
      box.append(video);
    } else {
      box.append(entry.initials ?? "♥");
    }
    return box;
  }

  let area = null;

  function chips(areas) {
    const one = (label, value) => {
      const button = node("button", { type: "button" }, label);
      button.setAttribute("aria-pressed", String(area === value));
      button.addEventListener("click", () => {
        area = value;
        load();
      });
      return button;
    };
    byId("feed-areas").replaceChildren(
      ...(areas.length > 1
        ? [one("Everywhere", null), ...areas.map((name) => one(name, name))]
        : []),
    );
  }

  async function load() {
    const status = byId("feed-status");
    byId("feed-title").textContent = coverdIt(
      area ? area.split(",")[0] : "Neighbors",
    );
    let response;
    try {
      response = await fetch(
        area ? `/feed/latest?area=${encodeURIComponent(area)}` : "/feed/latest",
        { headers: headers() },
      );
    } catch {
      byId("feed-skeleton").hidden = true;
      window.coverditRetry(
        status,
        "That did not load. Check your connection.",
        load,
      );
      return;
    }
    delete status.dataset.tries;
    byId("feed-skeleton").hidden = true;
    if (response.status === 401) {
      byId("feed-list").replaceChildren();
      status.replaceChildren(
        "Sign in to see who is covering what. ",
        node("a", { href: "/give" }, "Sign in or make an account"),
        ".",
      );
      return;
    }
    if (!response.ok) {
      byId("feed-list").replaceChildren();
      status.textContent = "There is nothing to show here right now.";
      return;
    }
    const body = await response.json();
    chips(body.areas);
    status.textContent = body.entries.length
      ? ""
      : "Nothing here yet. Be the first to cover something.";
    byId("feed-list").replaceChildren(
      ...body.entries.map((entry) =>
        node(
          "li",
          {},
          picture(entry),
          node(
            "span",
            { className: "feed-words" },
            node("strong", {}, coverdIt(entry.name)),
            entry.placeId
              ? node("a", { href: `/wall/${entry.placeId}` }, line(entry))
              : node("span", {}, line(entry)),
            node(
              "span",
              { className: "note" },
              new Date(entry.at).toLocaleDateString(),
            ),
          ),
        ),
      ),
    );
  }

  // A signed-in giver's own choice to be named here.
  async function choice() {
    if (!token()) return;
    const me = await fetch("/auth/me", { headers: headers() })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (!me) return;
    const box = byId("feed-show-me");
    box.checked = Boolean(me.showInFeed);
    byId("feed-choice").hidden = false;
    // Their public name. No two people share one.
    const handle = byId("feed-handle");
    const handleNote = byId("feed-handle-note");
    handle.value = me.handle ?? "";
    byId("feed-handle-part").hidden = false;
    byId("feed-handle-part").addEventListener("submit", async (event) => {
      event.preventDefault();
      const typed = handle.value.trim();
      if (typed && !/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(typed)) {
        handleNote.textContent =
          "Use 3 to 20 letters, numbers or underscores, starting with a letter.";
        return;
      }
      const response = await fetch("/auth/me", {
        method: "PUT",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({ handle: typed || null }),
      }).catch(() => null);
      handleNote.textContent = response?.ok
        ? typed
          ? "Your public name is saved."
          : "Your public name is removed."
        : response?.status === 409
          ? "Someone already has that name. Try another."
          : response?.status === 403
            ? "Public names are switched off for now."
            : "That did not save. Try again.";
      if (response?.ok) load();
    });
    // Their picture: a photo, or a short video that loops silently.
    const file = byId("feed-picture");
    const note = byId("feed-picture-note");
    const remove = byId("feed-picture-remove");
    remove.hidden = !me.avatar;
    byId("feed-picture-part").hidden = false;
    const after = (response, done) => {
      if (response?.ok) {
        note.textContent = done;
        return response.json().then((now) => {
          remove.hidden = !now.avatar;
          load();
        });
      }
      note.textContent =
        response?.status === 413
          ? "That file is too big. Try a shorter video or a smaller photo."
          : response?.status === 415
            ? "Use a JPEG, PNG or WebP photo, or an MP4 or MOV video."
            : "That did not save. Try again.";
    };
    file.addEventListener("change", async () => {
      const chosen = file.files?.[0];
      if (!chosen) return;
      note.textContent = "Saving…";
      const response = await fetch("/auth/me/avatar", {
        method: "PUT",
        headers: { ...headers(), "content-type": chosen.type },
        body: chosen,
      }).catch(() => null);
      file.value = "";
      await after(response, "Your picture is saved.");
    });
    remove.addEventListener("click", async () => {
      const response = await fetch("/auth/me/avatar", {
        method: "DELETE",
        headers: headers(),
      }).catch(() => null);
      await after(response, "Your picture is removed.");
    });
    box.addEventListener("change", async () => {
      box.disabled = true;
      const saved = await fetch("/auth/me", {
        method: "PUT",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({ showInFeed: box.checked }),
      })
        .then((response) => response.ok)
        .catch(() => false);
      if (!saved) box.checked = !box.checked;
      box.disabled = false;
      load();
    });
  }

  load();
  choice();
})();
