import { create } from "zustand";
import { type EngineState, initialEngineState } from "./reducers";

/** The UI's cache of engine state. Written only by the effect layer, through the reducers. */
export const useEngineStore = create<EngineState>(() => initialEngineState);
