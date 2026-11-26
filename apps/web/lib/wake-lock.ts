export type WakeLockStatus = "active" | "inactive" | "unsupported";

/**
 * Keeps the screen on while captions are running. Browsers release the lock when the page is
 * hidden, so it is re-acquired when the page becomes visible again.
 */
export class ScreenWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private wanted = false;
  private readonly onChange: (status: WakeLockStatus) => void;

  constructor(onChange: (status: WakeLockStatus) => void) {
    this.onChange = onChange;
  }

  static get supported(): boolean {
    return typeof navigator !== "undefined" && "wakeLock" in navigator;
  }

  async acquire(): Promise<void> {
    this.wanted = true;
    if (!ScreenWakeLock.supported) {
      this.onChange("unsupported");
      return;
    }
    document.addEventListener("visibilitychange", this.onVisibility);
    await this.request();
  }

  async release(): Promise<void> {
    this.wanted = false;
    document.removeEventListener("visibilitychange", this.onVisibility);
    const s = this.sentinel;
    this.sentinel = null;
    await s?.release().catch(() => undefined);
    this.onChange(ScreenWakeLock.supported ? "inactive" : "unsupported");
  }

  private readonly onVisibility = () => {
    if (this.wanted && document.visibilityState === "visible" && !this.sentinel) void this.request();
  };

  private async request(): Promise<void> {
    try {
      const s = await navigator.wakeLock.request("screen");
      this.sentinel = s;
      this.onChange("active");
      s.addEventListener("release", () => {
        if (this.sentinel === s) this.sentinel = null;
        this.onChange("inactive");
      });
    } catch {
      // Denied (battery saver, not visible, or no user activation). Not fatal.
      this.onChange("inactive");
    }
  }
}
