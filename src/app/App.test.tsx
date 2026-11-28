import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { App } from "./App";

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe("App routes", () => {
  it.each([
    ["/", "Platform Home"],
    ["/mission", "LifeMission"],
    ["/market", "AgentMarket"],
    ["/pass", "AgentPass"],
    ["/agentify", "Agentify"],
    ["/business", "Business Console"],
    ["/activity", "Agent Activity"],
    ["/login", "Sign in"],
  ])("renders %s", (path, title) => {
    renderAt(path);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
  });
});

describe("mission authorization flow", () => {
  it("opens the AgentPass modal, authorizes, and commits the sandbox amount", async () => {
    const user = userEvent.setup();
    renderAt("/mission");
    await user.click(screen.getByRole("button", { name: "Review $487" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Authorize once" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("$2,504.60")).toBeInTheDocument();
  });

  it("closes the modal on Escape without deciding", async () => {
    const user = userEvent.setup();
    renderAt("/mission");
    await user.click(screen.getByRole("button", { name: "Review $487" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review $487" })).toBeInTheDocument();
  });
});

describe("agentify → market", () => {
  it("publishes an analyzed business into the market", async () => {
    const user = userEvent.setup();
    renderAt("/agentify");
    await user.click(screen.getByRole("button", { name: "Analyze website →" }));
    await user.click(screen.getByRole("button", { name: "Publish (demo)" }));
    await user.click(screen.getByRole("link", { name: /AgentMarket/ }));
    expect(screen.getByRole("heading", { name: "Bluegrass Bakery" })).toBeInTheDocument();
  });
});
