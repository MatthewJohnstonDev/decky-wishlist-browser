import React from "react";
import { FaHeartbeat, FaSyncAlt } from "react-icons/fa";
import { ActionRow, Divider, Pill, SettingsCard, StatusLine } from "./settingsControls";
import { findMissingSteamParts } from "./steamClient";
import type { DiagnosticsResponse, ServiceHealth } from "./types";

function formatTime(seconds: number): string {
  const date = new Date(seconds * 1000);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(undefined, {
    ...(today ? {} : { month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit",
  });
}

export function describeService(service: ServiceHealth): { label: string; detail: string } {
  const { status, lastSuccessAt, lastErrorAt, lastError } = service;
  const problem = lastErrorAt ? `${lastError} (${formatTime(lastErrorAt)})` : "";
  if (status === "unused") return { label: "Not contacted yet", detail: "" };
  if (status === "ok") {
    return {
      label: `Working · ${formatTime(lastSuccessAt!)}`,
      detail: problem && `Last problem: ${problem}`,
    };
  }
  return {
    label: "Lookup failed",
    detail: `${problem}. ${lastSuccessAt ? `Last worked ${formatTime(lastSuccessAt)}.` : "Hasn’t worked since Decky started."}`,
  };
}

export function ServiceStatus({ services, onRefresh, steamId, diagnostics }: {
  steamId?: string;
  diagnostics?: DiagnosticsResponse | null;
  services?: ServiceHealth[];
  onRefresh: () => void;
}) {
  const missing = findMissingSteamParts();
  const rows = [
    {
      id: "steam_client", name: "Steam client", status: missing.length ? "error" as const : "ok" as const,
      label: missing.length ? "Parts not found" : "Working",
      detail: missing.length ? `Missing: ${missing.join(", ")}. A Steam update may have moved them.` : "",
    },
    ...(services ?? []).map(service => ({ ...service, ...describeService(service) })),
  ];
  const failing = rows.filter(row => row.status === "error").length;
  return (
    <SettingsCard icon={<FaHeartbeat size={10} aria-hidden="true" />} title="Service Status"
      meta={failing ? `${failing} need${failing === 1 ? "s" : ""} attention` : "All OK"}>
      <div className="dwb-settings-status-list">
        <StatusLine name="Wishlist SteamID" tone="unused" state={steamId || "Not detected"} />
        {diagnostics && <StatusLine name="Cached games" tone="unused"
          state={`${diagnostics.storeCachedCount} Steam · ${diagnostics.hltbCachedCount} HowLongToBeat`} />}
        {rows.map(({ id, name, status, label, detail }) => (
          <StatusLine key={id} name={name} tone={status} state={label} detail={detail} />
        ))}
      </div>
      <Divider />
      <ActionRow label="Refresh status"
        desc="Shows the latest lookup for each service since Decky started. Saved data doesn’t contact a service.">
        <Pill onPress={onRefresh}><FaSyncAlt size={10} aria-hidden="true" /><span>Refresh</span></Pill>
      </ActionRow>
    </SettingsCard>
  );
}
