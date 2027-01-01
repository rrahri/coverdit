// Whether the person has just claimed something, so the tickets screen can mark
// the moment once. Kept only while the app is open.
let claimed = false;

export const markClaimed = () => {
  claimed = true;
};

// True once after a claim, then false until the next one.
export const takeClaimed = () => {
  const was = claimed;
  claimed = false;
  return was;
};
