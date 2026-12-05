// Each paired host owns a session and a memory-only view. Switching the selected machine never mixes their asks.
import { MacRemote, type MacBackend, type NotifyView } from "./remote";
import type { PairedMac, PhoneVault } from "./vault";
import type { Preference } from "@manut/remote-channel";

export interface MachineEntry { id: string; remote: MacRemote }
export class Machines {
  readonly #backend: MacBackend;
  readonly #entries = new Map<string, MachineEntry>();
  readonly #off = new Map<MacRemote, () => void>();
  readonly #listeners = new Set<() => void>();
  #pairing: MacRemote | null = null;
  #disposed = false;
  #notifyBusy = false;
  readonly #preferences = new Map<string, Preference>();
  selected: string | null = null;
  ready = false;
  failed = false;
  constructor(backend: MacBackend) { this.#backend = backend; }
  preference(id: string): Preference { return this.#preferences.get(id) ?? this.#backend.preferences?.read(id) ?? "normal"; }
  setPreference(id: string, preference: Preference): void {
    if (!["prefer", "normal", "less", "manual"].includes(preference) || !this.#entries.has(id)) return;
    this.#preferences.set(id, preference);
    this.#backend.preferences?.write(id, preference);
    this.#emit();
  }
  // Push is one browser subscription, so the switch belongs to the whole list rather than to one machine.
  get notify(): NotifyView {
    const views = this.entries.flatMap((e) => e.remote.view.phase === "paired" ? [e.remote.view.notify] : []);
    return { offered: views.some((v) => v.offered === "yes") ? "yes" : views.some((v) => v.offered === "install") ? "install" : "no",
      on: views.some((v) => v.on), busy: this.#notifyBusy || views.some((v) => v.busy), note: views.find((v) => v.note)?.note ?? null };
  }
  async notifyOn(): Promise<void> {
    const remote = this.entries.find((e) => e.remote.view.phase === "paired" && e.remote.view.notify.offered === "yes")?.remote;
    if (!remote || this.#notifyBusy) return;
    const prompted = remote.notifyOn();
    this.#notifyBusy = true; this.#emit();
    try {
      await prompted;
      for (const e of this.entries) if (e.remote !== remote) await e.remote.refreshNotify();
    } finally { this.#notifyBusy = false; this.#emit(); }
  }
  async notifyOff(): Promise<void> {
    if (this.#notifyBusy) return;
    this.#notifyBusy = true; this.#emit();
    try {
      await this.#backend.push?.unsubscribe();
      for (const e of this.entries) await e.remote.notifyOff();
    } finally { this.#notifyBusy = false; this.#emit(); }
  }
  #forVault(vault: PhoneVault): MacBackend {
    // One older or rejecting machine cannot end the subscription other machines still use.
    return { ...this.#backend, vault, ...(this.#backend.push ? { push: { ...this.#backend.push, unsubscribe: async () => {} } } : {}) };
  }
  get entries(): MachineEntry[] { return [...this.#entries.values()]; }
  get current(): MacRemote | null { return this.selected ? this.#entries.get(this.selected)?.remote ?? null : this.#pairing; }
  subscribe(listener: () => void): () => void { this.#listeners.add(listener); return () => this.#listeners.delete(listener); }
  #emit(): void { if (!this.#disposed) for (const listener of this.#listeners) listener(); }
  async start(): Promise<void> {
    await this.#backend.relay().catch(() => "unknown");
    if (this.#disposed) return;
    await this.reload();
    if (this.#disposed) return;
    this.ready = true;
    if (this.#entries.size === 1) this.selected = this.entries[0]!.id;
    if (this.#entries.size === 0 && !this.failed) this.pairAnother();
    this.#emit();
  }
  #watch(remote: MacRemote): void {
    this.#off.set(remote, remote.subscribe((view) => {
      const id = remote.hostId;
      if (view.phase === "paired" && id && this.#pairing === remote) {
        const old = this.#entries.get(id)?.remote;
        if (old && old !== remote) this.#drop(old);
        this.#entries.set(id, { id, remote });
        this.#pairing = null;
        this.selected = id;
      } else if (view.phase === "unpaired" && this.#pairing !== remote) {
        const entry = this.entries.find((e) => e.remote === remote);
        if (entry) this.#entries.delete(entry.id);
        this.#drop(remote);
        if (this.selected === entry?.id) this.selected = null;
        // The machine left alone opens as a browser with one machine always has, unless a pairing holds the page.
        if (this.selected === null && !this.#pairing && this.#entries.size === 1) this.selected = this.entries[0]!.id;
        if (!this.#entries.size) { void this.#backend.push?.unsubscribe().catch(() => undefined); this.pairAnother(); }
      }
      this.#emit();
    }));
  }
  #drop(remote: MacRemote): void { this.#off.get(remote)?.(); this.#off.delete(remote); remote.dispose(); }
  async reload(): Promise<void> {
    let records: PairedMac[];
    try { records = await this.#backend.vault.list(); } catch { this.failed = true; this.#emit(); return; }
    if (this.#disposed) return;
    this.failed = false;
    for (const mac of records) {
      if (this.#entries.has(mac.hostId)) continue;
      const vault = this.#backend.vault;
      const remote = new MacRemote(this.#forVault({ ...vault, load: () => vault.load(mac.hostId), forget: () => vault.forget(mac.hostId) }));
      this.#entries.set(mac.hostId, { id: mac.hostId, remote });
      this.#watch(remote);
      this.#applyState(remote);
      void remote.start();
    }
    this.#emit();
  }
  select(id: string): void {
    if (!this.#entries.has(id)) return;
    if (this.#pairing) { this.#drop(this.#pairing); this.#pairing = null; }
    this.selected = id;
    this.#emit();
  }
  pairAnother(): void {
    if (this.#pairing) this.#drop(this.#pairing);
    const remote = new MacRemote(this.#forVault({ ...this.#backend.vault, load: async () => null }));
    this.#pairing = remote;
    this.selected = null;
    this.#watch(remote);
    this.#applyState(remote);
    void remote.start();
    this.#emit();
  }
  // Kept so a remote made later (a reload, a new pairing) starts in the state the app is already in.
  #visible = true;
  #online = true;
  #applyState(remote: MacRemote): void { if (!this.#visible) remote.setVisible(false); if (!this.#online) remote.setOnline(false); }
  setVisible(visible: boolean): void { this.#visible = visible; for (const r of this.#off.keys()) r.setVisible(visible); }
  setOnline(online: boolean): void { this.#online = online; for (const r of this.#off.keys()) r.setOnline(online); }
  dispose(): void {
    this.#disposed = true;
    for (const remote of [...this.#off.keys()]) this.#drop(remote);
    this.#entries.clear(); this.#pairing = null; this.#listeners.clear();
  }
}
