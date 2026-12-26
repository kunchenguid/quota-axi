import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { TuiShow } from "../tui.js";
import { readJsonFile } from "./fs.js";

/**
 * The user-level quota-axi configuration file:
 * `$XDG_CONFIG_HOME/quota-axi/config.json`, or `~/.config/quota-axi/config.json`
 * when `XDG_CONFIG_HOME` is unset. Its `tui` settings are human preferences that
 * never change TOON or JSON; `remotes` and `localLabel` configure the
 * multi-device read, which does.
 */
export function userConfigFilePath(
  environment: Record<string, string | undefined> = process.env,
): string {
  const base = environment.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "quota-axi", "config.json");
}

/**
 * The `--tui` direction preference, `tui.show` in the user config file. Only
 * the exact values `used` and `remaining` are recognized; an absent,
 * unreadable, or malformed file, and any other value, keep the default
 * remaining view.
 */
export function readTuiShowPreference(
  file: string = userConfigFilePath(),
): TuiShow {
  const config = readJsonFile(file);
  const tui = isRecord(config) ? config.tui : undefined;
  const show = isRecord(tui) ? tui.show : undefined;
  return show === "used" ? "used" : "remaining";
}

/** Resolves a lane to the label its card shows. */
export type TuiAccountLabels = (lane: {
  accountKey?: string;
  accountLocator?: { path: string };
}) => string | undefined;

/**
 * The `--tui` lane names, `tui.accountLabels` in the user config file: an
 * object from a lane's locator path (absolute, or `~/`-relative) or its
 * account key to the name its card shows. Paths are compared after `~`
 * expansion and symlink resolution, so a trailing slash or a linked directory
 * names the same lane; any other entry is matched exactly against the lane's
 * account key, so a relative path names nothing. An absent, unreadable, or
 * malformed file or setting names nothing; a non-string or blank label skips
 * only that entry.
 */
export function readTuiAccountLabels(
  file: string = userConfigFilePath(),
): TuiAccountLabels {
  const config = readJsonFile(file);
  const tui = isRecord(config) ? config.tui : undefined;
  const entries = isRecord(tui) ? tui.accountLabels : undefined;
  const paths = new Map<string, string>();
  const accountKeys = new Map<string, string>();
  if (isRecord(entries)) {
    for (const [entry, label] of Object.entries(entries)) {
      if (typeof label !== "string" || !label.trim()) continue;
      const expanded = expandHome(entry);
      if (isAbsolute(expanded))
        paths.set(canonicalPath(expanded), label.trim());
      else accountKeys.set(entry, label.trim());
    }
  }
  return ({ accountKey, accountLocator }) =>
    (accountKey && accountKeys.get(accountKey)) ||
    (accountLocator && paths.size > 0
      ? paths.get(canonicalPath(accountLocator.path))
      : undefined);
}

function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One configured remote device: a display label and the ssh target to read it through. */
export type RemoteEntry = { label: string; ssh: string };

/** A `remotes` entry that could not be used, kept so the report can say so. */
export type InvalidRemoteEntry = { label: string; reason: string };

export type RemoteConfig = {
  /** How the local device is labeled once `remotes` is configured. */
  localLabel: string;
  remotes: RemoteEntry[];
  invalid: InvalidRemoteEntry[];
};

export const DEFAULT_LOCAL_DEVICE_LABEL = "local";
const DEVICE_LABEL_WIDTH = 24;

/**
 * The multi-device read, `remotes` in the user config file: a list of
 * `{"label": "Desktop", "ssh": "desktop"}` entries, and an optional
 * `localLabel` for this device. Each `ssh` value is one ssh destination
 * (`host`, `user@host`, or a `Host` alias from ssh config) and never a
 * command, so it may not start with `-` or hold whitespace. An absent,
 * unreadable, or malformed file or setting configures nothing, which keeps the
 * report local-only. A listed entry that cannot be used is returned in
 * `invalid` instead of vanishing, and a duplicate label is invalid so two
 * devices never share a name.
 */
export function readRemoteConfig(
  file: string = userConfigFilePath(),
): RemoteConfig {
  const config = readJsonFile(file);
  const rawLocal = isRecord(config) ? config.localLabel : undefined;
  const localLabel =
    (typeof rawLocal === "string" ? deviceLabel(rawLocal) : undefined) ??
    DEFAULT_LOCAL_DEVICE_LABEL;
  const entries = isRecord(config) ? config.remotes : undefined;
  const remotes: RemoteEntry[] = [];
  const invalid: InvalidRemoteEntry[] = [];
  if (!Array.isArray(entries)) return { localLabel, remotes, invalid };
  const taken = new Set([localLabel.toLowerCase()]);
  entries.forEach((entry, index) => {
    const label = isRecord(entry) ? deviceLabel(entry.label) : undefined;
    const name = label ?? `remotes[${index}]`;
    const ssh = isRecord(entry) ? entry.ssh : undefined;
    if (!label) {
      invalid.push({ label: name, reason: "invalid_config: missing label" });
    } else if (taken.has(label.toLowerCase())) {
      invalid.push({ label: name, reason: "invalid_config: duplicate label" });
    } else if (typeof ssh !== "string" || !isSshDestination(ssh.trim())) {
      invalid.push({
        label: name,
        reason: "invalid_config: ssh must be one host, user@host or ssh alias",
      });
      taken.add(label.toLowerCase());
    } else {
      taken.add(label.toLowerCase());
      remotes.push({ label, ssh: ssh.trim() });
    }
  });
  return { localLabel, remotes, invalid };
}

/** A device label as shown: no control characters, trimmed, bounded in width. */
function deviceLabel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  // eslint-disable-next-line no-control-regex
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim();
  if (!clean) return undefined;
  const chars = [...clean];
  return chars.length > DEVICE_LABEL_WIDTH
    ? `${chars.slice(0, DEVICE_LABEL_WIDTH - 1).join("")}…`
    : clean;
}

function isSshDestination(value: string): boolean {
  return value.length > 0 && !value.startsWith("-") && !/\s/.test(value);
}
