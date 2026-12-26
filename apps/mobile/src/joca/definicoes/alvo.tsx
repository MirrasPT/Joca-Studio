import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { View, type ViewInstance } from "react-native";

import { cn } from "../../lib/cn";

const HIGHLIGHT_MS = 2_500;
/** Left above the row, so it does not arrive glued to the header. */
const SPACE_ABOVE = 96;

interface Target {
  readonly id: string;
  readonly highlighted: boolean;
  readonly arrive: (node: ViewInstance) => void;
}

const TargetContext = createContext<Target | null>(null);

/** Takes a group's page to the row a search result names. */
export function useSearchTarget(
  request: { readonly targetId?: string },
  scrollTo: (y: number) => void,
): { readonly content: RefObject<ViewInstance | null>; readonly target: Target | null } {
  const content = useRef<ViewInstance>(null);
  const handled = useRef<object | null>(null);
  const [lit, setLit] = useState<object | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the highlight goes out by the clock
  useEffect(() => {
    if (lit === null) return;
    const timer = setTimeout(() => setLit(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [lit]);
  const arrive = useCallback(
    (node: ViewInstance) => {
      if (handled.current === request) return;
      node.measureInWindow((_x, rowTop, _width, height) => {
        // Zero while the row is not laid out yet: its layout event comes back here.
        if (height === 0 || handled.current === request) return;
        content.current?.measureInWindow((_left, contentTop) => {
          handled.current = request;
          scrollTo(Math.max(0, rowTop - contentTop - SPACE_ABOVE));
          setLit(request);
        });
      });
    },
    [request, scrollTo],
  );
  return {
    content,
    target:
      request.targetId === undefined
        ? null
        : { id: request.targetId, highlighted: lit === request, arrive },
  };
}

export function SearchTargets(props: {
  readonly target: Target | null;
  readonly children: ReactNode;
}) {
  return <TargetContext value={props.target}>{props.children}</TargetContext>;
}

/** A row search can land on, by the option's `targetId`. */
export function SearchTargetRow(props: {
  readonly ids: ReadonlyArray<string>;
  readonly children: ReactNode;
}) {
  const node = useRef<ViewInstance>(null);
  const target = use(TargetContext);
  const wanted = target !== null && props.ids.includes(target.id);
  const arrive = wanted ? target.arrive : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the native view already on screen
  useEffect(() => {
    if (node.current) arrive?.(node.current);
  }, [arrive]);
  return (
    <View
      ref={node}
      collapsable={false}
      onLayout={() => {
        if (node.current) arrive?.(node.current);
      }}
      className={cn(wanted && target.highlighted && "rounded-2xl bg-thread-selected")}
    >
      {props.children}
    </View>
  );
}
