import type { SegmentMessage } from "@lt/shared/protocol";

export interface Caption {
  id: string;
  text: string;
  lang: string | null;
  translation: { lang: string; text: string } | null;
  final: boolean;
  /** Wall-clock time the caption was first seen, for export timestamps. */
  firstSeenAt: number;
  /** Stream offset of the utterance in ms, from the provider. */
  offsetMs: number;
}

export interface CaptionState {
  order: string[];
  byId: Record<string, Caption>;
}

export const EMPTY_CAPTIONS: CaptionState = { order: [], byId: {} };

export type CaptionAction = { type: "segment"; msg: SegmentMessage; at: number } | { type: "reset" };

/**
 * Partials replace the in-progress caption for the same segment id; a final locks it. A late
 * partial after the final (out-of-order delivery) is ignored. On the split route a final arrives
 * twice: first without a translation, then with one; the translation is filled in.
 * Segment ids restart when the connection is re-established, so ids are scoped per session
 * via `scope` (the session id) by the caller.
 */
export function captionsReducer(state: CaptionState, action: CaptionAction): CaptionState {
  if (action.type === "reset") return EMPTY_CAPTIONS;
  const { msg, at } = action;
  const existing = state.byId[msg.segmentId];

  if (existing?.final && msg.type === "partial") return state;

  // An empty final retracts the utterance (the recognizer decided it was not speech).
  if (msg.type === "final" && msg.text.trim() === "") {
    if (!existing) return state;
    const { [msg.segmentId]: _removed, ...byId } = state.byId;
    return { order: state.order.filter((id) => id !== msg.segmentId), byId };
  }

  const next: Caption = {
    id: msg.segmentId,
    text: msg.text,
    lang: msg.lang ?? existing?.lang ?? null,
    // Keep the last known translation until a newer one arrives (the split route sends the
    // final first without a translation, then again with it).
    translation: msg.translation ?? existing?.translation ?? null,
    final: msg.type === "final",
    firstSeenAt: existing?.firstSeenAt ?? at,
    offsetMs: msg.offsetMs,
  };

  return {
    order: existing ? state.order : [...state.order, msg.segmentId],
    byId: { ...state.byId, [msg.segmentId]: next },
  };
}

export function finalCount(state: CaptionState): number {
  let n = 0;
  for (const id of state.order) if (state.byId[id]?.final) n++;
  return n;
}
