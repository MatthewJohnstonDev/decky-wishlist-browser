import React, { type ReactNode } from "react";
import { Focusable } from "@decky/ui";
import { FaCheck } from "react-icons/fa";

// Card building blocks for the Settings modal. Styles live in ViewModal's SETTINGS_MODAL_CSS.

export function SettingsCard({ icon, title, meta, children }: {
  icon: ReactNode;
  title: string;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="dwb-settings-card" aria-label={title}>
      <div className="dwb-settings-card-head">
        <span className="dwb-settings-kicker">{icon} {title}</span>
        {meta && <span className="dwb-settings-meta">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

export function SettingsLabel({ label, desc }: { label: ReactNode; desc?: ReactNode }) {
  return (
    <div className="dwb-settings-label-col">
      <span className="dwb-settings-label">{label}</span>
      {desc && <span className="dwb-settings-desc">{desc}</span>}
    </div>
  );
}

export function Pill({ children, onPress, active, disabled, tone }: {
  children: ReactNode;
  onPress: () => void;
  active?: boolean;
  disabled?: boolean;
  tone?: "danger";
}) {
  const press = () => { if (!disabled) onPress(); };
  return (
    <Focusable
      className={`dwb-settings-pill${active ? " is-active" : ""}${disabled ? " is-disabled" : ""}${tone ? ` is-${tone}` : ""}`}
      focusClassName="dwb-focused"
      aria-pressed={active}
      aria-disabled={disabled}
      onActivate={press}
      onClick={press}
    >
      {children}
    </Focusable>
  );
}

/** A label on the left with one or more pills on the right. */
export function ActionRow({ label, desc, children, stacked }: {
  label: ReactNode;
  desc?: ReactNode;
  children: ReactNode;
  stacked?: boolean;
}) {
  return (
    <Focusable flow-children="row" className={`dwb-settings-row${stacked ? " is-stacked" : ""}`}>
      <SettingsLabel label={label} desc={desc} />
      <Focusable flow-children="row" className="dwb-settings-seg-group">{children}</Focusable>
    </Focusable>
  );
}

export function ToggleRow({ label, desc, checked, disabled, onChange }: {
  label: ReactNode;
  desc?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const toggle = () => { if (!disabled) onChange(!checked); };
  return (
    <Focusable
      className={`dwb-settings-toggle-row${checked ? " is-active" : ""}${disabled ? " is-disabled" : ""}`}
      focusClassName="dwb-focused"
      aria-pressed={checked}
      aria-disabled={disabled}
      onActivate={toggle}
      onClick={toggle}
    >
      <SettingsLabel label={label} desc={desc} />
      <span className="dwb-settings-switch" aria-hidden="true">
        <span className="dwb-settings-switch-text">{checked ? "ON" : "OFF"}</span>
        <span className="dwb-settings-switch-track">
          <span className="dwb-settings-switch-thumb" />
        </span>
      </span>
    </Focusable>
  );
}

export function CheckTile({ label, checked, onChange }: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const toggle = () => onChange(!checked);
  return (
    <Focusable
      className={`dwb-settings-check${checked ? " is-active" : ""}`}
      focusClassName="dwb-focused"
      aria-pressed={checked}
      onActivate={toggle}
      onClick={toggle}
    >
      <span className="dwb-settings-check-box" aria-hidden="true">
        {checked && <FaCheck size={10} />}
      </span>
      <span>{label}</span>
    </Focusable>
  );
}

export type StatusTone = "ok" | "error" | "unused" | "pending";

/** A read-only status line: coloured dot, name, state, and an optional detail below. */
export function StatusLine({ name, tone, state, detail }: {
  name: ReactNode;
  tone: StatusTone;
  state: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="dwb-settings-status">
      <div className="dwb-settings-status-main">
        <span className={`dwb-settings-status-dot is-${tone}`} aria-hidden="true" />
        <span className="dwb-settings-status-name">{name}</span>
        <span className={`dwb-settings-status-state is-${tone}`}>{state}</span>
      </div>
      {detail && <div className="dwb-settings-status-detail">{detail}</div>}
    </div>
  );
}

export function Divider() {
  return <div className="dwb-settings-divider" />;
}
