// Draws a list of choices in Coverdit's own look in place of the browser's
// drop-down. The real <select> stays, out of sight, as what the page reads,
// and hears "change" as before. It must already be inside something when this
// is called; calling it again after the choices change redraws the list.
// Wrapped in a function because page scripts share one global scope.
(() => {
  const el = (tag, props, text) => {
    const node = Object.assign(document.createElement(tag), props);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function brandSelect(select) {
    let box = select.nextElementSibling;
    if (!box?.classList.contains("pick")) {
      box = el("div", { className: "pick" });
      select.after(box);
      select.classList.add("pick-native");
      select.tabIndex = -1;
      // Picking somewhere else, or tabbing away, closes the list.
      box.addEventListener("focusout", (event) => {
        if (!box.contains(event.relatedTarget)) box.closePick?.();
      });
      select.setAttribute("aria-hidden", "true");
    }
    const label = select.id
      ? document.querySelector(`label[for="${select.id}"]`)
      : null;
    // What the list is called: its label, or what the select itself was named.
    const name = label?.textContent ?? select.getAttribute("aria-label");
    const button = el("button", { type: "button", className: "pick-button" });
    button.setAttribute("aria-haspopup", "listbox");
    const list = el("ul", { className: "pick-list", hidden: true });
    list.setAttribute("role", "listbox");
    if (name) list.setAttribute("aria-label", name);
    const rows = [...select.options].map((option) => {
      const row = el("li", { tabIndex: -1 }, option.textContent);
      row.setAttribute("role", "option");
      row.dataset.value = option.value;
      return row;
    });
    list.append(...rows);
    const show = () => {
      const text = select.selectedOptions[0]?.textContent ?? "";
      button.textContent = text;
      button.setAttribute("aria-label", name ? `${name}: ${text}` : text);
      for (const row of rows) {
        row.setAttribute(
          "aria-selected",
          String(row.dataset.value === select.value),
        );
      }
    };
    const open = (on) => {
      list.hidden = !on;
      button.setAttribute("aria-expanded", String(on));
      if (on) {
        (
          rows.find((row) => row.dataset.value === select.value) ?? rows[0]
        )?.focus();
      }
    };
    const choose = (row) => {
      select.value = row.dataset.value;
      show();
      open(false);
      button.focus();
      select.dispatchEvent(new Event("change", { bubbles: true }));
    };
    button.addEventListener("click", () => open(list.hidden));
    button.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        open(true);
      }
    });
    list.addEventListener("click", (event) => {
      const row = event.target.closest("li");
      if (row) choose(row);
    });
    list.addEventListener("keydown", (event) => {
      const at = rows.indexOf(document.activeElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        rows[
          Math.max(
            0,
            Math.min(
              rows.length - 1,
              at + (event.key === "ArrowDown" ? 1 : -1),
            ),
          )
        ]?.focus();
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (rows[at]) choose(rows[at]);
      } else if (event.key === "Escape") {
        // Closes the list, not the whole form.
        event.preventDefault();
        event.stopPropagation();
        open(false);
        button.focus();
      }
    });
    box.closePick = () => open(false);
    // A value the page sets itself, as when saved settings load, shows too.
    select.showPick = show;
    if (!Object.hasOwn(select, "value")) {
      const own = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        "value",
      );
      Object.defineProperty(select, "value", {
        configurable: true,
        get() {
          return own.get.call(this);
        },
        set(next) {
          own.set.call(this, next);
          this.showPick?.();
        },
      });
    }
    box.replaceChildren(button, list);
    button.setAttribute("aria-expanded", "false");
    show();
    if (label) label.onclick = () => button.focus();
  }

  window.coverditPick = brandSelect;
})();
