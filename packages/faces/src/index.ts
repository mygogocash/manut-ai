// The Manut family's faces, for the desktop and the phone alike: `face()` draws one as inline SVG, `looks.ts` holds the
// colours and the things a member may wear, and `faces.css` (imported as `@manut/faces/faces.css`) moves them.
export { CORNER, FACE_STATES, SILHOUETTE, TICK, face, familyLook, grey, isFaceState, type FaceOptions, type FaceState } from "./draw";
export {
  ACCESSORIES,
  FAMILY,
  MANUT_LOOK,
  OWNER_LOOK,
  SWATCHES,
  SWATCH_IDS,
  contrast,
  isAccessory,
  isSwatchId,
  lookOf,
  parsePick,
  personLook,
  swatch,
  type Accessory,
  type FaceLook,
  type FacePick,
  type Swatch,
  type SwatchId,
} from "./looks";
