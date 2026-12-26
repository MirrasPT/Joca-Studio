import { useEffect, useState, type RefObject } from "react";

import { observeResize } from "~/lib/observeResize";

export interface VirtualWindowInput {
  readonly itemCount: number;
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly rowHeight: number;
  readonly columns: number;
  readonly overscanRows: number;
}

export interface VirtualWindowResult {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly startRow: number;
  readonly totalRows: number;
  readonly totalHeight: number;
  readonly offsetTop: number;
}

export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindowResult {
  const columns = Math.max(1, Math.floor(input.columns));
  const rowHeight = Math.max(1, input.rowHeight);
  const totalRows = Math.ceil(input.itemCount / columns);
  const totalHeight = totalRows * rowHeight;
  if (input.itemCount === 0) {
    return { startIndex: 0, endIndex: 0, startRow: 0, totalRows: 0, totalHeight: 0, offsetTop: 0 };
  }
  const firstVisibleRow = Math.floor(Math.max(0, input.scrollTop) / rowHeight);
  const visibleRowCount = Math.ceil(Math.max(rowHeight, input.viewportHeight) / rowHeight);
  const startRow = Math.max(0, firstVisibleRow - input.overscanRows);
  const endRow = Math.min(totalRows, firstVisibleRow + visibleRowCount + input.overscanRows);
  const startIndex = startRow * columns;
  const endIndex = Math.min(input.itemCount, endRow * columns);
  return {
    startIndex,
    endIndex,
    startRow,
    totalRows,
    totalHeight,
    offsetTop: startRow * rowHeight,
  };
}

export function useVirtualWindow(input: {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly itemCount: number;
  readonly rowHeight: number;
  readonly minColumnWidth?: number;
  readonly overscanRows?: number;
  /** Scrolls here when it changes, for the keyboard. */
  readonly activeIndex?: number;
}) {
  const { scrollRef, itemCount, rowHeight, minColumnWidth, overscanRows = 6 } = input;
  const [metrics, setMetrics] = useState({ scrollTop: 0, width: 640, height: 480 });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to scroll position and ResizeObserver of the virtualized viewport container
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => {
      setMetrics((prev) =>
        prev.scrollTop === el.scrollTop &&
        prev.width === el.clientWidth &&
        prev.height === el.clientHeight
          ? prev
          : { scrollTop: el.scrollTop, width: el.clientWidth, height: el.clientHeight },
      );
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const stopResize = observeResize(el, sync);
    return () => {
      el.removeEventListener("scroll", sync);
      stopResize();
    };
  }, [scrollRef]);

  const columns =
    minColumnWidth === undefined ? 1 : Math.max(1, Math.floor(metrics.width / minColumnWidth));

  const activeRow = Math.floor((input.activeIndex ?? -1) / columns);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the item chosen with the keyboard into view
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || activeRow < 0) return;
    const top = activeRow * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = top + rowHeight - el.clientHeight;
    }
  }, [activeRow, rowHeight, scrollRef]);

  const windowSlice = computeVirtualWindow({
    itemCount,
    scrollTop: metrics.scrollTop,
    viewportHeight: metrics.height,
    rowHeight,
    columns,
    overscanRows,
  });

  return { ...windowSlice, columns };
}
