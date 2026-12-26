import { formatDiffCount as format } from "@t3tools/client-runtime/diff-count";
import { getLocale } from "gt-react-native";

/** In the app's language, not the phone's. */
export const formatDiffCount = (count: number): string => format(count, getLocale());
