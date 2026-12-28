import { render, screen } from "@testing-library/react";
import StreamDetailLoading from "../loading";

describe("StreamDetailLoading", () => {
  it("marks the route region busy for assistive technology", () => {
    render(<StreamDetailLoading />);

    const region = screen.getByLabelText("Loading stream details");
    expect(region).toHaveAttribute("aria-busy", "true");
  });

  it("renders the shared skeleton primitive", () => {
    const { container } = render(<StreamDetailLoading />);

    expect(container.querySelectorAll(".bg-skeleton-base").length).toBeGreaterThan(0);
  });

  it("mirrors the detail page's major regions", () => {
    render(<StreamDetailLoading />);

    expect(screen.getByTestId("stream-vesting-cards")).toBeInTheDocument();
    expect(screen.getByTestId("stream-vesting-progress")).toBeInTheDocument();
  });

  it("renders a placeholder card for each of the four vesting metrics", () => {
    render(<StreamDetailLoading />);

    const cards = screen.getByTestId("stream-vesting-cards");
    expect(cards.children).toHaveLength(4);
  });
});
