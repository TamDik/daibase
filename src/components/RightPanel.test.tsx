import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RightPanel } from "./RightPanel";

afterEach(cleanup);

describe("RightPanel", () => {
  it("タイトルと任意の内容を表示して閉じられる", () => {
    const onClose = vi.fn();

    render(
      <RightPanel title="Agent" onClose={onClose}>
        <div>Panel content</div>
      </RightPanel>,
    );

    expect(screen.getByRole("complementary", { name: "Agent" })).toBeInTheDocument();
    expect(screen.getByText("Panel content")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Agent を閉じる" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("キーボードで幅を変更できる", () => {
    render(
      <RightPanel title="Agent" onClose={() => undefined}>
        content
      </RightPanel>,
    );

    const separator = screen.getByRole("separator", { name: "Agent の幅" });
    expect(separator).toHaveAttribute("aria-valuenow", "360");

    fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(separator).toHaveAttribute("aria-valuenow", "376");

    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(separator).toHaveAttribute("aria-valuenow", "360");
  });
});
