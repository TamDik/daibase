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
});
