import { inTauri } from "../lib/tauri";
import { t } from "../i18n";
import type { ViewHost } from "./views";

/** Only the machine's trusted main page calls these commands. A remote client cannot choose a window or an address. */
export function previewViewHost(): ViewHost {
  const invoke = async <T>(command: string, args: Record<string, unknown>): Promise<T> => {
    if (!inTauri()) throw new Error("unavailable");
    return (await import("@tauri-apps/api/core")).invoke<T>(command, args);
  };
  return {
    open: (port) => invoke("preview_view_open", { port, title: t("machines.preview.title"), controlTitle: t("machines.preview.controlTitle") }),
    picture: (view) => invoke("preview_view_picture", { view }),
    control: (view, held) => invoke("preview_view_control", { view, held }),
    input: (view, input) => invoke("preview_view_input", { view, input }),
    close: (view) => invoke("preview_view_close", { view }),
  };
}
