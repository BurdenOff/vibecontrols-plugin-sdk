/**
 * @vibecontrols/plugin-sdk/telemetry
 *
 * `TelemetryEmitter` auto-tags every event with the plugin name + version
 * + ISO timestamp before forwarding to `hostServices.telemetry?.emit`.
 * No-op when the host doesn't expose the telemetry surface (e.g. plugin
 * loaded without the `telemetry: true` capability).
 */

import type { HostServices } from "../contract/index.js";

export class TelemetryEmitter {
  private hostServices: HostServices | undefined;

  constructor(
    private readonly pluginName: string,
    private readonly pluginVersion: string,
    hostServices?: HostServices,
  ) {
    this.hostServices = hostServices;
  }

  /**
   * Attach the agent's host services once they exist (BOFF-23576). A plugin
   * usually creates its emitter in `createPlugin`, before the agent calls
   * `onServerStart` with `hostServices`; call this from `onInit` instead of
   * reaching into the emitter. Events emitted before it are dropped, as they
   * are when the host has no telemetry surface.
   */
  attachHostServices(hostServices: HostServices): void {
    this.hostServices = hostServices;
  }

  /** Emit `eventName` with auto-tagged plugin/version/timestamp. */
  emit(eventName: string, payload?: Record<string, unknown>): void {
    const target = this.hostServices?.telemetry;
    if (!target) return;
    target.emit(eventName, {
      plugin: this.pluginName,
      version: this.pluginVersion,
      timestamp: new Date().toISOString(),
      ...(payload ?? {}),
    });
  }

  /** `<pluginName>.ready` shorthand. */
  emitReady(context?: Record<string, unknown>): void {
    this.emit(`${this.pluginName}.ready`, context);
  }

  /** `<pluginName>.error` shorthand — extracts message from Error. */
  emitError(error: Error, context?: Record<string, unknown>): void {
    this.emit(`${this.pluginName}.error`, {
      message: error.message,
      ...(context ?? {}),
    });
  }

  /** Generic event-type emit (alias of emit). */
  emitEvent(type: string, payload?: Record<string, unknown>): void {
    this.emit(type, payload);
  }
}
