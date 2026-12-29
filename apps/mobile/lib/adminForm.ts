import type { ButtonProgressState } from "@coverdit/ui";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

interface Draft {
  // The settings as the API last gave them, to notice someone else's change.
  base: string;
  saved: string;
  form: unknown;
}

// Kept outside the screens, so typing is not lost by leaving the admin area or by a
// session ending. Gone when the app closes or the admin signs out.
const drafts = new Map<string, Draft>();
export const forgetDrafts = () => drafts.clear();

// A settings form: loads, tracks unsaved changes, and saves the whole thing at once.
export function useAdminForm<Settings, Form>({
  name,
  load,
  save,
  toForm,
  fromForm,
  explain,
}: {
  name: string;
  load: () => Promise<Settings>;
  save: (body: unknown) => Promise<Settings>;
  toForm: (settings: Settings) => Form;
  fromForm: (form: Form) => unknown;
  // What to say when the API refuses the form.
  explain: (err: unknown) => string;
}) {
  const [draft, setDraft] = useState(() => drafts.get(name) ?? null);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState<ButtonProgressState>("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const form = draft ? (draft.form as Form) : null;
  const dirty = draft !== null && JSON.stringify(draft.form) !== draft.saved;

  const keep = useCallback(
    (next: Draft) => {
      drafts.set(name, next);
      setDraft(next);
    },
    [name],
  );
  const start = (settings: Settings) => {
    const next = toForm(settings);
    keep({
      base: JSON.stringify(settings),
      saved: JSON.stringify(next),
      form: next,
    });
    setFailed(false);
  };

  const latest = useRef({ dirty, load, start });
  latest.current = { dirty, load, start };
  const reload = useCallback(async () => {
    try {
      const settings = await latest.current.load();
      // Typing may have begun while this was on its way.
      if (!latest.current.dirty) latest.current.start(settings);
    } catch {
      setFailed(true);
    }
  }, []);
  // Each visit, unless there are changes to keep.
  useFocusEffect(
    useCallback(() => {
      if (!latest.current.dirty) void reload();
    }, [reload]),
  );
  // The check mark goes back to being a button.
  useEffect(() => {
    if (state !== "done") return;
    const timer = setTimeout(() => setState("idle"), 1800);
    return () => clearTimeout(timer);
  }, [state]);

  return {
    form,
    dirty,
    failed: failed && !form,
    state,
    problem,
    reload,
    change: (part: Partial<Form>) => {
      if (!draft || state === "busy") return;
      setProblem(null);
      keep({ ...draft, form: { ...(draft.form as Form), ...part } });
    },
    discard: () => {
      if (!draft) return;
      setProblem(null);
      keep({ ...draft, form: JSON.parse(draft.saved) });
    },
    submit: async () => {
      if (!draft || state === "busy") return;
      setState("busy");
      setProblem(null);
      try {
        const now = await load();
        if (JSON.stringify(now) !== draft.base) {
          // Discarding shows theirs; saving again replaces it.
          keep({
            ...draft,
            base: JSON.stringify(now),
            saved: JSON.stringify(toForm(now)),
          });
          setProblem(
            "Another admin changed these settings after you opened them. Discard your changes to see theirs, or save again to replace them.",
          );
          setState("idle");
          return;
        }
        start(await save(fromForm(draft.form as Form)));
        setState("done");
      } catch (err) {
        setProblem(explain(err));
        setState("idle");
      }
    },
  };
}
