export function splitAndroidHeaderActions<
  Action extends { readonly overflowOnly?: boolean; readonly pinned?: boolean },
>(actions: ReadonlyArray<Action>, wide: boolean) {
  const inline = actions.filter((action) => !action.overflowOnly);
  // Pinned actions come first in the list.
  const pinned = inline.filter((action) => action.pinned).length;
  const directCount = actions.length > 2 ? Math.max(wide ? 3 : 1, pinned) : inline.length;
  const visibleActions = inline.slice(0, directCount);
  return {
    visibleActions,
    overflowActions: actions.filter((action) => !visibleActions.includes(action)),
  };
}
