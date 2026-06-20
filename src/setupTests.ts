import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

HTMLCanvasElement.prototype.getContext = vi.fn();

class ResizeObserverStub {
  observe() {
    // jsdom には ResizeObserver がないため、レイアウト監視はテストでは no-op にする。
  }

  unobserve() {
    // no-op
  }

  disconnect() {
    // no-op
  }
}

globalThis.ResizeObserver = ResizeObserverStub;
