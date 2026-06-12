import { CloseRounded } from "@mui/icons-material";
import { Box, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";

const defaultPanelWidth = 360;
const minPanelWidth = 280;
const maxPanelWidth = 720;
const keyboardResizeStep = 16;

export function RightPanel({
  children,
  title,
  onClose,
}: {
  children: ReactNode;
  title: string;
  onClose: () => void;
}) {
  const [panelWidth, setPanelWidth] = useState(defaultPanelWidth);
  const dragState = useRef<{ startX: number; startWidth: number } | null>(null);
  const clampPanelWidth = useCallback(
    (width: number) => Math.min(maxPanelWidth, Math.max(minPanelWidth, Math.round(width))),
    [],
  );

  useEffect(() => {
    const handleResizeMove = (event: PointerEvent) => {
      if (!dragState.current) return;
      const nextWidth = dragState.current.startWidth + dragState.current.startX - event.clientX;
      setPanelWidth(clampPanelWidth(nextWidth));
    };
    const handleResizeEnd = () => {
      if (!dragState.current) return;
      dragState.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("pointermove", handleResizeMove);
    window.addEventListener("pointerup", handleResizeEnd);
    window.addEventListener("pointercancel", handleResizeEnd);
    return () => {
      window.removeEventListener("pointermove", handleResizeMove);
      window.removeEventListener("pointerup", handleResizeEnd);
      window.removeEventListener("pointercancel", handleResizeEnd);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [clampPanelWidth]);

  return (
    <Box
      aria-label={title}
      component="aside"
      sx={{
        bgcolor: "#ffffff",
        borderLeft: "1px solid #d0d7de",
        display: "flex",
        flex: `0 0 ${panelWidth}px`,
        flexDirection: "column",
        minWidth: 0,
        overflow: "hidden",
        position: "relative",
      }}
    >
      <Box
        aria-label={`${title} の幅`}
        aria-orientation="vertical"
        aria-valuemax={maxPanelWidth}
        aria-valuemin={minPanelWidth}
        aria-valuenow={panelWidth}
        role="separator"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            setPanelWidth((width) => clampPanelWidth(width + keyboardResizeStep));
          }
          if (event.key === "ArrowRight") {
            event.preventDefault();
            setPanelWidth((width) => clampPanelWidth(width - keyboardResizeStep));
          }
        }}
        onPointerDown={(event) => {
          event.preventDefault();
          dragState.current = { startX: event.clientX, startWidth: panelWidth };
          document.body.style.cursor = "col-resize";
          document.body.style.userSelect = "none";
        }}
        sx={{
          bottom: 0,
          cursor: "col-resize",
          left: -4,
          position: "absolute",
          top: 0,
          width: 8,
          zIndex: 1,
          "&:focus-visible": { outline: "2px solid #0969da", outlineOffset: -2 },
          "&:hover": { bgcolor: "rgba(9, 105, 218, 0.12)" },
        }}
      />
      <Stack
        direction="row"
        spacing={1}
        sx={{
          alignItems: "center",
          borderBottom: "1px solid #d0d7de",
          flex: "0 0 auto",
          minHeight: 44,
          px: 1.5,
        }}
      >
        <Typography variant="subtitle2" sx={{ flex: 1, fontWeight: 700 }}>
          {title}
        </Typography>
        <Tooltip title="閉じる">
          <IconButton aria-label={`${title} を閉じる`} size="small" onClick={onClose}>
            <CloseRounded fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      <Box sx={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>{children}</Box>
    </Box>
  );
}
