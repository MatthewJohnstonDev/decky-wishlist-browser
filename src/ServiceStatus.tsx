import React from "react";
import { ButtonItem, PanelSection, PanelSectionRow } from "@decky/ui";
import { findMissingSteamParts } from "./steamClient";
import type { ServiceHealth } from "./types";

const COLORS = { ok: "#8fd18b", error: "#f4b8b6", unused: "#8aa3b8" };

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

export function ServiceStatus({ services, onRefresh }: {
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
  return (
    <PanelSection title="Service Status">
      <PanelSectionRow>
        <div style={{ fontSize: 13, width: "100%", lineHeight: 1.5 }}>
          {rows.map(({ id, name, status, label, detail }) => (
            <div key={id}>
              <b>{name}</b> · <span style={{ color: COLORS[status] }}>{label}</span>
              {detail && <div style={{ color: "#8aa3b8", fontSize: 11.5, overflowWrap: "anywhere" }}>{detail}</div>}
            </div>
          ))}
        </div>
      </PanelSectionRow>
      <PanelSectionRow>
        <ButtonItem layout="below" onClick={onRefresh}
          description="Shows the latest lookup for each service since Decky started. Saved data doesn’t contact a service.">
          Refresh status
        </ButtonItem>
      </PanelSectionRow>
    </PanelSection>
  );
}
