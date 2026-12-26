import type { SVGProps } from "react";

// JOCA: B3.13 — o símbolo do olho JOCA (geometria de repouso de `joca/olho/joca-eye.js`) no lugar do «T3».
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 20 11" xmlns="http://www.w3.org/2000/svg">
      <ellipse
        cx="10"
        cy="5.5"
        rx="9.25"
        ry="4.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <ellipse
        cx="10"
        cy="5.5"
        rx="4.75"
        ry="1.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <circle cx="10" cy="5.5" r="1.75" fill="currentColor" />
    </svg>
  );
}
