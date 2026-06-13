import { CssBaseline, ThemeProvider, createTheme } from "@mui/material";

import { AgentPanel } from "./AgentPanel";

const theme = createTheme({
  palette: {
    mode: "light",
    primary: { main: "#1f6feb" },
  },
  typography: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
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
