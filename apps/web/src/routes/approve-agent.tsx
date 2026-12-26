import { createFileRoute, redirect } from "@tanstack/react-router";

// Sign-in links made for this page go to the environment's own approval page, with the same query.
export const Route = createFileRoute("/approve-agent")({
  beforeLoad: () => {
    // The router rewrites values such as an all-digit `state`, so read what the agent sent.
    const search = new URLSearchParams(window.location.search);
    search.delete("environment");
    throw redirect({ href: `/connect-agent?${search}`, replace: true });
  },
});
