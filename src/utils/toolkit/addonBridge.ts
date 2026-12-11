/**
 * Compatibility between this template and the companion add-on.
 *
 * The add-on ships its own copy of the template and installs it, so normally the two match.
 * They can differ for a while across computers: a template installed by a newer add-on on one
 * computer syncs to another that still has an older add-on. The add-on reports which version
 * of the message protocol (the chessRs:* messages) it speaks; when it is too old, add-on
 * features are switched off instead of sending messages it doesn't understand.
 *
 * Bump this together with BRIDGE_VERSION in the add-on's config.py whenever a change needs
 * the add-on and template to be updated together.
 */
export const REQUIRED_BRIDGE_VERSION = 2;

/** The protocol version the add-on in this window speaks (1 for add-ons that don't say) */
export function addonBridgeVersion(): number {
  return Number((window as any).ANKI_CHESS_BRIDGE_VERSION) || 1;
}

export function isAddonBridgeCompatible(): boolean {
  return addonBridgeVersion() >= REQUIRED_BRIDGE_VERSION;
}
