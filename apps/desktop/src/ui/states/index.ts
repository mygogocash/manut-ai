// U10 Shared States Primitives barrel. Ensures the kit's control styles precede statesU10.css so button Press motion
// and shared tokens cascade consistently when consumers import any state primitive.
import "@manut/ui-kit/controls.css";
import "./statesU10.css";

export { StateEmpty, type StateEmptyPreset, type StateEmptyProps } from "./StateEmpty";
export { StateLoad, type StateLoadLayout, type StateLoadProps } from "./StateLoad";
export { StateError, type StateErrorProps, type StateErrorVariant } from "./StateError";
export { StateDown, type StateDownProps } from "./StateDown";
export { StateNoRight, type StateNoRightProps } from "./StateNoRight";
export { UpdateReady, type UpdateReadyProps } from "./UpdateReady";
export { StateCrash, type StateCrashProps, type StateCrashSurface } from "./StateCrash";
export { StateFace, resolveStateFaceLook, type StateAction, type StateFaceProps, type StateMemberId } from "./StateFace";
export { STATES_COPY, formatMemberList, stateText, type StateCopyKey } from "./statesCopy";
