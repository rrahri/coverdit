// Drawn stand-ins for app screens that have not been captured yet. They follow the
// app's layout and the sample content in apps/mobile/lib/demo.ts closely enough to
// judge the order of the story. They are never uploaded: a real capture replaces each.
const card = (inner, extra = "") =>
  `<div style="border:.25em solid #c9d2e0;border-radius:1.4em;padding:1.6em;margin-top:1.4em;${extra}">${inner}</div>`;
const soft = (text) =>
  `<div style="color:#4a556c;margin-top:.3em">${text}</div>`;
const strong = (text, size = 1.25) =>
  `<div style="font-weight:700;font-size:${size}em">${text}</div>`;
const button = (text, C, filled = true) =>
  `<div style="margin-top:1.2em;text-align:center;font-weight:700;padding:1em;border-radius:1.2em;${
    filled ? `background:${C.navy};color:#fff` : `border:.25em solid ${C.navy}`
  }">${text}</div>`;
const tabs = (on, C) =>
  `<div style="position:absolute;left:0;right:0;bottom:8%;display:flex;justify-content:space-around;border-top:.2em solid #c9d2e0;padding:1.2em 0 3em;background:#fff;font-weight:700">${[
    "Home",
    "Places",
    "Give",
    "You",
  ]
    .map(
      (t) => `<span style="color:${t === on ? C.navy : "#8793ab"}">${t}</span>`,
    )
    .join("")}</div>`;
const pin = (x, y, n, C) =>
  `<div style="position:absolute;left:${x}%;top:${y}%;width:3.2em;height:3.2em;border-radius:50%;background:${C.navy};color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;border:.3em solid #fff">${n}</div>`;
const row = (name, note, right) =>
  card(
    `<div style="display:flex;justify-content:space-between;gap:1em"><div>${strong(name)}${soft(note)}</div><div style="font-weight:700;white-space:nowrap">${right}</div></div>`,
  );

const SCREENS = {
  places: (C) => `
    <div style="height:38%;margin:0 -2em;background:${C.mist};position:relative;overflow:hidden">
      <div style="position:absolute;inset:0;background:repeating-linear-gradient(35deg,transparent 0 5em,#dfe8f5 5em 5.6em),repeating-linear-gradient(125deg,transparent 0 7em,#dfe8f5 7em 7.6em)"></div>
      ${pin(22, 30, 9, C)}${pin(55, 22, 6, C)}${pin(70, 58, 7, C)}${pin(35, 66, 12, C)}${pin(82, 30, 4, C)}
    </div>
    ${row("Sunrise Corner Cafe", "Cafe · 214 Edgewood Ave SE", "9 waiting ›")}
    ${row("Auntie Mae's Kitchen", "Restaurant · 580 Auburn Ave NE", "6 waiting ›")}
    ${row("Westside Community Pantry", "Pantry · gives for free", "12 waiting ›")}
    ${row("Golden Crust Bakery", "Bakery · 1042 Ralph D Abernathy Blvd", "4 waiting ›")}
    ${tabs("Places", C)}`,
  wall: (C) => {
    const item = (name, note, count) =>
      card(
        `<div style="height:11em;border-radius:1em;background:${C.mist};display:flex;align-items:center;justify-content:center;color:#8793ab;font-weight:700">Photo or video of the item</div>
         <div style="display:flex;justify-content:space-between;margin-top:1em"><div>${strong(name)}${soft(note)}</div>${strong(`${count} waiting`)}</div>
         <div style="display:flex;gap:1em">${button("Claim one", C).replace("margin-top", "flex:1;margin-top")}${button("Cover one", C, false).replace("margin-top", "flex:1;margin-top")}</div>`,
      );
    return `<div style="color:#2b5ba8;font-weight:700">‹ Places</div>
      <div style="margin-top:1em">${strong("Sunrise Corner Cafe", 1.9)}${soft("214 Edgewood Ave SE, Atlanta")}</div>
      ${item("Breakfast plate", "Eggs, grits, toast and fruit.", 4)}
      ${item("Hot coffee", "Any size.", 3)}`;
  },
  ticket: (C) => `
    <div style="color:#2b5ba8;font-weight:700">‹ Back</div>
    <div style="margin-top:1em">${strong("Your ticket", 1.9)}</div>
    ${card(
      `${strong("Breakfast plate", 1.5)}${soft("Sunrise Corner Cafe")}
       <div style="margin:1.4em 0;padding:1.2em;border-radius:1.2em;background:${C.mist};text-align:center;font-weight:800;font-size:2.9em;letter-spacing:.12em">K7M4PX</div>
       ${soft("Show this code at the counter.")}
       <div style="margin-top:1em;font-weight:700;color:${C.teal}">Held for you for 52 more minutes</div>
       ${button("Directions", C)}${button("Give it back", C, false)}`,
    )}`,
  give: (C) => {
    const pick = (name, price, on) =>
      card(
        `<div style="display:flex;justify-content:space-between">${strong(name)}${strong(price)}</div>`,
        on ? `border-color:${C.navy};border-width:.4em` : "",
      );
    return `${strong("Give", 1.9)}
      <div style="display:flex;margin-top:1.2em;border:.25em solid ${C.navy};border-radius:3em;overflow:hidden;font-weight:700;text-align:center">
        <div style="flex:1;padding:.9em;background:${C.navy};color:#fff">An item</div><div style="flex:1;padding:.9em">Any amount</div></div>
      <div style="margin-top:1.6em">${soft("At")}${strong("Sunrise Corner Cafe")}</div>
      ${pick("Breakfast plate", "$8.50", true)}${pick("Hot coffee", "$3.00")}${pick("Grilled cheese and soup", "$7.00")}
      <div style="display:flex;align-items:center;justify-content:center;gap:2em;margin-top:1.8em;font-weight:800;font-size:1.8em">
        <span style="border:.14em solid ${C.navy};border-radius:50%;width:1.8em;text-align:center">−</span>2<span style="border:.14em solid ${C.navy};border-radius:50%;width:1.8em;text-align:center">+</span></div>
      ${button("Cover 2 for $17.00", C)}
      ${tabs("Give", C)}`;
  },
  manage: (C) => {
    const item = (name, waiting, picked) =>
      card(
        `<div style="display:flex;justify-content:space-between">${strong(name)}${strong(`${waiting} waiting`)}</div>
         ${soft(`${picked} picked up so far`)}
         <div style="display:flex;align-items:center;gap:1.4em;margin-top:1em;font-weight:700"><span>Put up yourself</span>
           <span style="border:.2em solid ${C.navy};border-radius:.8em;padding:.2em .9em">−</span>2<span style="border:.2em solid ${C.navy};border-radius:.8em;padding:.2em .9em">+</span></div>`,
      );
    return `<div style="color:#2b5ba8;font-weight:700">‹ Back</div>
      <div style="margin-top:1em">${strong("Your wall", 1.9)}${soft("Sunrise Corner Cafe")}</div>
      ${card(`${strong("Hand over an item")}${soft("Type the code on the person's ticket.")}
        <div style="display:flex;gap:1em;margin-top:1em"><div style="flex:1;border:.25em solid #8793ab;border-radius:1em;padding:.9em;font-weight:800;letter-spacing:.14em">K7M4PX</div>
        <div style="background:${C.navy};color:#fff;font-weight:700;border-radius:1em;padding:.9em 1.4em">Hand over</div></div>`)}
      ${item("Breakfast plate", 4, 14)}${item("Hot coffee", 3, 10)}`;
  },
};

export function placeholder(id, C, size = 2.35) {
  const draw = SCREENS[id];
  // Sizes inside are in em, so one drawing fits the iPhone and the iPad frame.
  return `<div style="position:relative;height:100%;padding:9% 2em 0;font-size:${size}vw">
    <div style="text-align:center;font-weight:700;margin-bottom:1.4em">9:41</div>
    ${draw ? draw(C) : `<div>${id}</div>`}</div>`;
}
