import * as Schema from "effect/Schema";
import { Rpc } from "effect/rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaAudioAction,
  JocaAudioChanged,
  JocaAudioDetails,
  JocaAudioEnqueue,
  JocaAudioError,
  JocaAudioGetInput,
  JocaAudioPost,
  JocaAudioPosted,
  JocaAudioReadInput,
  JocaAudioReadResult,
  JocaAudioSubscribeInput,
  JocaAudioUpdate,
} from "./jocaAudio.ts";

export const methods = {
  jocaAudioEnqueue: "joca.audioEnqueue",
  jocaAudioSubscribe: "joca.audioSubscribe",
  jocaAudioGet: "joca.audioGet",
  jocaAudioRead: "joca.audioRead",
  jocaAudioAction: "joca.audioAction",
  jocaAudioPost: "joca.audioPost",
} as const;

const error = Schema.Union([JocaAudioError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaAudioEnqueue, {
    payload: JocaAudioEnqueue,
    success: JocaAudioChanged,
    error,
  }),
  Rpc.make(methods.jocaAudioSubscribe, {
    payload: JocaAudioSubscribeInput,
    success: JocaAudioUpdate,
    error,
    stream: true,
  }),
  Rpc.make(methods.jocaAudioGet, {
    payload: JocaAudioGetInput,
    success: Schema.NullOr(JocaAudioDetails),
    error,
  }),
  Rpc.make(methods.jocaAudioRead, {
    payload: JocaAudioReadInput,
    success: JocaAudioReadResult,
    error,
  }),
  Rpc.make(methods.jocaAudioAction, {
    payload: JocaAudioAction,
    success: JocaAudioChanged,
    error,
  }),
  Rpc.make(methods.jocaAudioPost, {
    payload: JocaAudioPost,
    success: JocaAudioPosted,
    error,
  }),
] as const;
