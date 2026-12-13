import React, { useState } from "react";
import {
  DialogBody,
  DialogButton,
  DialogButtonPrimary,
  DialogFooter,
  DialogHeader,
  Focusable,
  ModalRoot,
  TextField,
} from "@decky/ui";

interface SearchModalProps {
  initialQuery: string;
  title?: string;
  store?: (query: string) => void;
  onApply: (query: string) => void;
  closeModal?: () => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  initialQuery, store,
  title = "Search Wishlist",
  onApply,
  closeModal,
}) => {
  const [value, setValue] = useState(initialQuery);

  const handleSubmit = () => {
    onApply(value.trim());
    closeModal?.();
  };

  const handleClear = () => {
    onApply("");
    closeModal?.();
  };

  return (
    <ModalRoot closeModal={closeModal} onCancel={closeModal}>
      <DialogHeader>{title}</DialogHeader>
      <DialogBody>
        <TextField
          label="Title, developer, or tag"
          value={value}
          placeholder="e.g. Hades, roguelike, FromSoftware..."
          focusOnMount
          bShowClearAction
          onChange={(e) => setValue(e.target.value)}
        />
        {store && <DialogButton onClick={() => { closeModal?.(); store(value.trim()); }}>Search Steam Store</DialogButton>}
      </DialogBody>
      <DialogFooter>
        <Focusable
          style={{ display: "flex", gap: "10px", justifyContent: "flex-end", width: "100%" }}
          flow-children="horizontal"
        >
          <DialogButton onClick={handleClear}>Clear</DialogButton>
          <DialogButton onClick={() => closeModal?.()}>Cancel</DialogButton>
          <DialogButtonPrimary onClick={handleSubmit}>Apply</DialogButtonPrimary>
        </Focusable>
      </DialogFooter>
    </ModalRoot>
  );
};
