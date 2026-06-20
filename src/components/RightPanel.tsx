import { CloseRounded } from "@mui/icons-material";
import { Box, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import type { ReactNode } from "react";

export function RightPanel({
  children,
  title,
  onClose,
}: {
  children: ReactNode;
  title: string;
  onClose: () => void;
}) {
  return (
    <Box
      aria-label={title}
      component="aside"
      sx={{
        bgcolor: "#ffffff",
        borderLeft: "1px solid #d0d7de",
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minWidth: 0,
        overflow: "hidden",
      }}
    >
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
