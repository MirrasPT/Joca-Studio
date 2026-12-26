/** A name short enough to leave room for the rest of a question; its two ends still tell it apart. */
export const curto = (name: string, most = 60) => {
  const letters = [...name];
  return letters.length <= most
    ? name
    : `${letters.slice(0, most - 16).join("")}…${letters.slice(-15).join("")}`;
};

/** Reasons first: a long name or title must never push out why the owner is asked. */
export const pergunta = (what: string, reasons: ReadonlyArray<string>) => {
  const why = reasons.join("; ");
  return why === "" ? what : `${why.charAt(0).toUpperCase()}${why.slice(1)}. ${what}`;
};
