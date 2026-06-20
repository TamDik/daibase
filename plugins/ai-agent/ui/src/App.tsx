import { CssBaseline, ThemeProvider, createTheme } from "@mui/material";

import { AgentPanel } from "./AgentPanel";

const theme = createTheme({
  palette: {
    mode: "light",
    background: { default: "#ffffff", paper: "#ffffff" },
    divider: "#e6e6e6",
    primary: { main: "#111111" },
    success: { main: "#2e7d32" },
    text: { primary: "#171717", secondary: "#6b6b6b" },
  },
  typography: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    body2: { fontSize: 13.5 },
    caption: { fontSize: 11.5 },
  },
  shape: { borderRadius: 10 },
  components: {
    MuiButtonBase: { defaultProps: { disableRipple: true } },
    MuiCssBaseline: {
      styleOverrides: {
        "html, body, #root": { height: "100%" },
        body: { overflow: "hidden" },
      },
    },
  },
});

export function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AgentPanel api={window.daibase} />
    </ThemeProvider>
  );
}
