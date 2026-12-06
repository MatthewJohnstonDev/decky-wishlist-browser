import React from "react";
import {
  DialogBody,
  DialogButton,
  DialogFooter,
  DialogHeader,
  Focusable,
  ModalRoot,
} from "@decky/ui";
import { FaCheckCircle, FaEyeSlash } from "react-icons/fa";
import type { SteamIgnoreReason } from "./steamClient";

interface IgnoreReasonModalProps {
  gameName: string;
  onSelect: (reason: SteamIgnoreReason) => void;
  closeModal?: () => void;
}

export const IgnoreReasonModal: React.FC<IgnoreReasonModalProps> = ({
  gameName,
  onSelect,
  closeModal,
}) => {
  const choose = (reason: SteamIgnoreReason) => {
    closeModal?.();
    onSelect(reason);
  };

  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <DialogHeader>Ignore &ldquo;{gameName}&rdquo;</DialogHeader>
      <DialogBody>
        <div style={{ fontSize: "13px", color: "#c6d4df", marginBottom: "14px", lineHeight: 1.45 }}>
          Choose why you&apos;d like to hide this game from Discover:
        </div>
        <Focusable
          flow-children="column"
          style={{ display: "flex", flexDirection: "column", gap: "10px" }}
        >
          <DialogButton
            onClick={() => choose("not_interested")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              padding: "12px 16px",
              textAlign: "left",
            }}
          >
            <FaEyeSlash size={15} color="currentColor" style={{ flexShrink: 0, opacity: 0.9 }} />
            <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              <span style={{ fontSize: "14px", fontWeight: 700, color: "inherit" }}>
                Not Interested
              </span>
              <span style={{ fontSize: "11px", color: "inherit", opacity: 0.78, fontWeight: 400 }}>
                Hide from Discover and mark as Not Interested on Steam
              </span>
            </div>
          </DialogButton>

          <DialogButton
            onClick={() => choose("owned_elsewhere")}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              padding: "12px 16px",
              textAlign: "left",
            }}
          >
            <FaCheckCircle size={15} color="currentColor" style={{ flexShrink: 0, opacity: 0.9 }} />
            <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              <span style={{ fontSize: "14px", fontWeight: 700, color: "inherit" }}>
                Owned Elsewhere
              </span>
              <span style={{ fontSize: "11px", color: "inherit", opacity: 0.78, fontWeight: 400 }}>
                Hide from Discover and mark as Played on Another Platform on Steam
              </span>
            </div>
          </DialogButton>
        </Focusable>
      </DialogBody>
      <DialogFooter>
        <Focusable
          style={{ display: "flex", justifyContent: "flex-end", width: "100%" }}
          flow-children="horizontal"
        >
          <DialogButton onClick={() => closeModal?.()} style={{ width: "auto", padding: "8px 18px" }}>
            Cancel
          </DialogButton>
        </Focusable>
      </DialogFooter>
    </ModalRoot>
  );
};
