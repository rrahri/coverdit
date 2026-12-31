import {
  type Pickup,
  pickupClock,
  pickupClosesAt,
  pickupLines,
  pickupMinutesFrom,
  pickupOpenAt,
} from "@coverdit/shared";
import { describe, expect, it } from "vitest";

const rule = (from: number | null = null, to: number | null = null) => ({
  open: true,
  from,
  to,
});
const shut = { open: false, from: null, to: null };
const pickup = (days: Partial<Pickup["days"]>, timeZone = "UTC"): Pickup => ({
  days: {
    mon: shut,
    tue: shut,
    wed: shut,
    thu: shut,
    fri: shut,
    sat: shut,
    sun: shut,
    ...days,
  },
  note: "",
  timeZone,
});

describe("pickup times", () => {
  it("reads the ways people type a time", () => {
    expect(pickupMinutesFrom("2pm")).toBe(840);
    expect(pickupMinutesFrom("2:30 PM")).toBe(870);
    expect(pickupMinutesFrom("12am")).toBe(0);
    expect(pickupMinutesFrom("12 p.m.")).toBe(720);
    expect(pickupMinutesFrom("14:30")).toBe(870);
    expect(pickupMinutesFrom("9")).toBe(540);
    for (const bad of ["", "25:00", "13pm", "2:75", "soon"]) {
      expect(pickupMinutesFrom(bad), bad).toBeNull();
    }
    expect(pickupClock(870)).toBe("2:30 PM");
    expect(pickupClock(0)).toBe("12:00 AM");
    expect(pickupClock(720)).toBe("12:00 PM");
  });

  it("puts the rules in words, grouping days that share one", () => {
    expect(pickupLines(null)).toEqual(["Any time we are open"]);
    const every = rule();
    expect(
      pickupLines(
        pickup({
          mon: every,
          tue: every,
          wed: every,
          thu: every,
          fri: every,
          sat: every,
          sun: every,
        }),
      ),
    ).toEqual(["Every day, any time we are open"]);
    expect(
      pickupLines(pickup({ sat: rule(null, 660), sun: rule(null, 660) })),
    ).toEqual(["Weekends, before 11:00 AM"]);
    expect(
      pickupLines(
        pickup({ mon: rule(600, 900), wed: rule(600, 900), fri: rule(840) }),
      ),
    ).toEqual(["Mon, Wed, 10:00 AM to 3:00 PM", "Fri, after 2:00 PM"]);
  });

  it("knows when today's pickup ends, on the business's own clock", () => {
    // Wednesday 1 July 2026, 19:30:20 UTC: 2:30 PM in Chicago.
    const when = new Date("2026-07-01T19:30:20Z");
    const wed = pickup({ wed: rule(840, 1020) }, "America/Chicago");
    expect(pickupClosesAt(wed, when)).toEqual({
      at: new Date("2026-07-01T22:00:00Z"),
      clock: "5:00 PM",
    });
    // No end time given, closed today, already shut, or no time zone: unknown.
    const none = [
      pickup({ wed: rule(840) }, "America/Chicago"),
      pickup({ thu: rule(840, 1020) }, "America/Chicago"),
      pickup({ wed: rule(600, 840) }, "America/Chicago"),
      { ...wed, timeZone: "" },
      null,
    ];
    for (const rules of none) expect(pickupClosesAt(rules, when)).toBeNull();
  });

  it("knows whether a moment is inside the rules, in the business's own time zone", () => {
    // Wednesday 1 July 2026, 19:30 UTC: 2:30 PM in Chicago, 9:30 PM in Berlin.
    const when = new Date("2026-07-01T19:30:00Z");
    const wed = pickup({ wed: rule(840, 1020) }, "America/Chicago");
    expect(pickupOpenAt(wed, when)).toBe(true);
    expect(pickupOpenAt({ ...wed, timeZone: "Europe/Berlin" }, when)).toBe(
      false,
    );
    expect(pickupOpenAt(pickup({ thu: rule() }, "America/Chicago"), when)).toBe(
      false,
    );
    // The end time itself is outside.
    expect(
      pickupOpenAt(pickup({ wed: rule(null, 870) }, "America/Chicago"), when),
    ).toBe(false);
    expect(
      pickupOpenAt(pickup({ wed: rule(870) }, "America/Chicago"), when),
    ).toBe(true);
    // Nothing to go on: open.
    expect(pickupOpenAt(null, when)).toBe(true);
    expect(pickupOpenAt({ ...wed, timeZone: "" }, when)).toBe(true);
    expect(pickupOpenAt({ ...wed, timeZone: "Mars/Olympus" }, when)).toBe(true);
  });
});
