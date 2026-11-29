import React, { useEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  DialogBody,
  DialogButton,
  DialogFooter,
  ModalRoot,
  Spinner,
} from "@decky/ui";
import qrcode from "qrcode-generator";
import type { KeySetupStatus } from "./types";

interface ItadSetupModalProps {
  onKeySaved?: () => void;
  closeModal?: () => void;
}

export const ItadSetupModal: React.FC<ItadSetupModalProps> = ({
  onKeySaved,
  closeModal,
}) => {
  const [status, setStatus] = useState<KeySetupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const completedRef = useRef(false);

  useEffect(() => {
    let active = true;

    call<[], KeySetupStatus>("start_key_setup_server")
      .then((res) => {
        if (!active) return;
        setStatus(res);
      })
      .catch((err) => {
        if (!active) return;
        setStatus({
          ok: false,
          running: false,
          url: null,
          saved: false,
          error: `Could not start setup server: ${String(err)}`,
          expiresAt: null,
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const interval = window.setInterval(() => {
      if (!active || completedRef.current) return;
      call<[], KeySetupStatus>("get_key_setup_status")
        .then((next) => {
          if (!active) return;
          setStatus((prev) => ({ ...(prev ?? {}), ...next }));
          if (next.saved && !completedRef.current) {
            completedRef.current = true;
            toaster.toast({
              title: "IsThereAnyDeal",
              body: "ITAD API key saved from your phone/PC!",
            });
            onKeySaved?.();
            closeModal?.();
          }
        })
        .catch(() => {
          // Ignore transient poll errors
        });
    }, 1500);

    return () => {
      active = false;
      window.clearInterval(interval);
      call("stop_key_setup_server").catch(() => {});
    };
  }, []);

  const qrSvg = useMemo(() => {
    if (!status?.url) return null;
    try {
      const qr = qrcode(0, "M");
      qr.addData(status.url);
      qr.make();
      return qr.createSvgTag(3, 2);
    } catch {
      return null;
    }
  }, [status?.url]);

  const handleClose = () => {
    call("stop_key_setup_server").catch(() => {});
    closeModal?.();
  };

  return (
    <ModalRoot closeModal={handleClose} onCancel={handleClose}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          maxWidth: "520px",
          maxHeight: "min(560px, calc(100vh - 190px))",
          overflow: "hidden",
          boxSizing: "border-box",
        }}
      >
        <div
          style={{
            flexShrink: 0,
            fontSize: "18px",
            fontWeight: 700,
            color: "#ffffff",
            marginBottom: "8px",
          }}
        >
          ITAD API Key — Phone / PC Setup
        </div>

        <DialogBody style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto" }}>
          {loading ? (
            <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "18px 0" }}>
              <Spinner />
              <span style={{ color: "#c6d4df" }}>Starting temporary local setup page...</span>
            </div>
          ) : status?.error || !status?.url ? (
            <div
              style={{
                backgroundColor: "rgba(201, 91, 76, 0.16)",
                border: "1px solid rgba(201, 91, 76, 0.45)",
                borderRadius: "8px",
                padding: "12px",
                color: "#f2c6bf",
                fontSize: "13px",
              }}
            >
              {status?.error || "Unable to start local setup page on your network."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px", alignItems: "center" }}>
              <div style={{ fontSize: "13px", color: "#c6d4df", lineHeight: 1.45, textAlign: "center" }}>
                Scan this QR code with your phone or open the address below on a PC on the{" "}
                <strong>same Wi-Fi network</strong> to paste your IsThereAnyDeal API key without typing on
                Deck.
              </div>

              {qrSvg && (
                <div
                  style={{
                    backgroundColor: "#ffffff",
                    padding: "12px",
                    borderRadius: "10px",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              )}

              <div
                style={{
                  backgroundColor: "rgba(255,255,255,0.06)",
                  border: "1px solid rgba(255,255,255,0.14)",
                  borderRadius: "6px",
                  padding: "8px 12px",
                  fontSize: "13px",
                  fontFamily: "monospace",
                  color: "#66c0f4",
                  wordBreak: "break-all",
                  textAlign: "center",
                }}
              >
                {status.url}
              </div>

              <div style={{ fontSize: "11px", color: "#8f98a0", textAlign: "center" }}>
                Waiting for key submission... This temporary server stops automatically once saved or closed
                (or after 5 minutes).
              </div>
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <DialogButton onClick={handleClose}>Cancel</DialogButton>
        </DialogFooter>
      </div>
    </ModalRoot>
  );
};
